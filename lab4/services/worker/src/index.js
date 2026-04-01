const { URL } = require("node:url");

const env = require("./env");
const createLogger = require("./logger");
const { createKafka } = require("./kafka");
const { Semaphore, DomainLimiter } = require("./limiter");
const { RobotsCache } = require("./robots");
const { fetchWithRetries } = require("./fetcher");
const { extractArticle } = require("./extractor");

function getDomain(urlString) {
  return new URL(urlString).hostname;
}

function buildErrorResult(jobId, url, errorCode, httpStatus = null) {
  return {
    job_id: jobId,
    url,
    status: "error",
    http_status: httpStatus,
    fetched_at: new Date().toISOString(),
    canonical_url: null,
    title: null,
    published_at: null,
    author: null,
    language: null,
    tags: [],
    text: "",
    error: errorCode,
  };
}

async function main() {
  const logger = createLogger(env.LOG_LEVEL);

  const kafka = createKafka({
    brokers: env.KAFKA_BROKERS,
    clientId: env.KAFKA_CLIENT_ID,
    logger,
  });

  const consumer = kafka.consumer({ groupId: env.WORKER_GROUP_ID });
  const producer = kafka.producer();

  await producer.connect();
  await consumer.connect();
  await consumer.subscribe({ topic: env.TOPIC_REQUESTS, fromBeginning: false });

  const globalLimiter = new Semaphore(env.WORKER_CONCURRENCY);
  const domainLimiter = new DomainLimiter(env.WORKER_DOMAIN_CONCURRENCY);
  const robotsCache = new RobotsCache({ userAgent: "*" });

  logger.info(
    {
      groupId: env.WORKER_GROUP_ID,
      topic: env.TOPIC_REQUESTS,
      concurrency: env.WORKER_CONCURRENCY,
      perDomain: env.WORKER_DOMAIN_CONCURRENCY,
      maxAttempts: env.WORKER_MAX_ATTEMPTS,
    },
    "worker service started"
  );

  await consumer.run({
    autoCommit: false,
    eachMessage: async ({ topic, partition, message }) => {
      const raw = message.value ? message.value.toString("utf8") : "";
      let requestData;

      try {
        requestData = JSON.parse(raw);
      } catch {
        logger.error({ raw }, "invalid json in crawl_requests");
        await consumer.commitOffsets([
          {
            topic,
            partition,
            offset: (BigInt(message.offset) + 1n).toString(),
          },
        ]);
        return;
      }

      const jobId = requestData.job_id;
      const url = requestData.url;
      const domain = getDomain(url);
      const requestedAt = requestData.requested_at || new Date().toISOString();
      const timeoutMs = Number(requestData.timeout_ms || 8000);
      const maxBytes = Number(requestData.max_bytes || 2_000_000);
      const respectRobots = Boolean(requestData.respect_robots);

      await globalLimiter.use(async () => {
        await domainLimiter.use(domain, async () => {
          const workerFetchedAt = new Date().toISOString();
          let result = null;

          try {
            if (respectRobots) {
              const allowed = await robotsCache.allowed(
                new URL(url),
                Math.min(timeoutMs, 4000)
              );

              if (!allowed) {
                result = buildErrorResult(jobId, url, "robots_disallowed");
              }
            }

            if (!result) {
              const fetchResult = await fetchWithRetries(
                url,
                {
                  timeoutMs,
                  maxBytes,
                  userAgent: "page-batch-worker/1.0",
                },
                env.WORKER_MAX_ATTEMPTS,
                logger
              );

              if (!fetchResult.ok) {
                result = buildErrorResult(
                  jobId,
                  url,
                  fetchResult.error || "download_failed"
                );
              } else if (
                fetchResult.statusCode < 200 ||
                fetchResult.statusCode >= 300
              ) {
                result = buildErrorResult(
                  jobId,
                  url,
                  `http_${fetchResult.statusCode}`,
                  fetchResult.statusCode
                );
              } else {
                try {
                  const article = await extractArticle(url, fetchResult.html);

                  result = {
                    job_id: jobId,
                    url,
                    status: "ok",
                    http_status: fetchResult.statusCode,
                    fetched_at: new Date().toISOString(),
                    canonical_url: article.canonical_url || null,
                    title: article.title || null,
                    published_at: article.published_at || null,
                    author: article.author || null,
                    language: article.language || null,
                    tags: article.tags || [],
                    text: article.text || "",
                    error: null,
                  };
                } catch (error) {
                  logger.warn({ jobId, url, error: String(error) }, "extraction failed");
                  result = buildErrorResult(
                    jobId,
                    url,
                    "extraction_failed",
                    fetchResult.statusCode
                  );
                }
              }
            }

            await producer.send({
              topic: env.TOPIC_RESULTS,
              messages: [
                {
                  key: domain,
                  value: JSON.stringify({
                    ...result,
                    requested_at: requestedAt,
                    worker_fetched_at: workerFetchedAt,
                  }),
                },
              ],
            });

            await consumer.commitOffsets([
              {
                topic,
                partition,
                offset: (BigInt(message.offset) + 1n).toString(),
              },
            ]);

            logger.info(
              {
                jobId,
                url,
                status: result.status,
                http_status: result.http_status,
                domain,
              },
              "page processed"
            );
          } catch (error) {
            logger.error(
              { jobId, url, error: String(error) },
              "processing failed, kafka will retry message"
            );
          }
        });
      });
    },
  });

  async function shutdown(signal) {
    logger.info({ signal }, "stopping worker");

    try {
      await consumer.disconnect();
    } catch {}

    try {
      await producer.disconnect();
    } catch {}

    process.exit(0);
  }

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
