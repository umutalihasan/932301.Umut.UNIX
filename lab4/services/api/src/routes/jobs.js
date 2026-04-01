const crypto = require("node:crypto");
const { URL } = require("node:url");
const { z } = require("zod");

function readHostName(urlString) {
  return new URL(urlString).hostname;
}

function readNumber(value, fallback, maxValue) {
  const number = Number(value);

  if (!Number.isFinite(number)) {
    return fallback;
  }

  if (number < 0) {
    return 0;
  }

  return Math.min(number, maxValue);
}

async function ensureJobExists(db, jobId) {
  const result = await db.query("SELECT 1 FROM jobs WHERE job_id = $1", [jobId]);
  return result.rowCount > 0;
}

async function sendInBatches(producer, topic, messages, batchSize) {
  for (let start = 0; start < messages.length; start += batchSize) {
    const part = messages.slice(start, start + batchSize);
    await producer.send({ topic, messages: part });
  }
}

const CreateJobSchema = z.object({
  urls: z.array(z.string().url()).min(1).max(5000),
  timeout_ms: z.number().int().min(1000).max(60000).default(8000),
  respect_robots: z.boolean().default(false),
  max_bytes: z.number().int().min(10000).max(10_000_000).default(2_000_000),
});

async function routes(fastify) {
  const { db, kafkaProducer, env } = fastify;

  fastify.get("/jobs", async (request) => {
    const limit = readNumber(request.query.limit, 30, 200) || 30;
    const offset = readNumber(request.query.offset, 0, Number.MAX_SAFE_INTEGER);

    const result = await db.query(
      `
      SELECT job_id, state, total, done, failed, created_at, updated_at
      FROM jobs
      ORDER BY created_at DESC
      LIMIT $1 OFFSET $2
      `,
      [limit, offset]
    );

    return result.rows;
  });

  fastify.get("/stats", async () => {
    const result = await db.query(
      `
      SELECT
        COUNT(*)::int AS jobs_total,
        COALESCE(SUM(done), 0)::int AS articles_total,
        COALESCE(SUM(failed), 0)::int AS errors_total
      FROM jobs
      `
    );

    return result.rows[0];
  });

  fastify.post("/jobs", async (request, reply) => {
    const parsed = CreateJobSchema.safeParse(request.body);

    if (!parsed.success) {
      return reply.code(400).send({
        error: "validation_error",
        details: parsed.error.issues,
      });
    }

    const jobId = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    const { urls, timeout_ms, respect_robots, max_bytes } = parsed.data;

    await db.query(
      `
      INSERT INTO jobs(job_id, total, done, failed, state)
      VALUES($1, $2, 0, 0, 'queued')
      `,
      [jobId, urls.length]
    );

    const messages = urls.map((url) => ({
      key: readHostName(url),
      value: JSON.stringify({
        job_id: jobId,
        url,
        attempt: 0,
        timeout_ms,
        max_bytes,
        respect_robots,
        requested_at: createdAt,
      }),
    }));

    await sendInBatches(kafkaProducer, env.TOPIC_REQUESTS, messages, 100);

    return reply.code(201).send({
      job_id: jobId,
      queued: urls.length,
      state: "queued",
    });
  });

  fastify.get("/jobs/:job_id", async (request, reply) => {
    const jobId = request.params.job_id;

    const result = await db.query(
      `
      SELECT job_id, state, total, done, failed, created_at, updated_at
      FROM jobs
      WHERE job_id = $1
      `,
      [jobId]
    );

    if (result.rowCount === 0) {
      return reply.code(404).send({ error: "not_found" });
    }

    return result.rows[0];
  });

  fastify.get("/jobs/:job_id/articles", async (request, reply) => {
    const jobId = request.params.job_id;
    const limit = readNumber(request.query.limit, 30, 200) || 30;
    const offset = readNumber(request.query.offset, 0, Number.MAX_SAFE_INTEGER);

    if (!(await ensureJobExists(db, jobId))) {
      return reply.code(404).send({ error: "not_found" });
    }

    const result = await db.query(
      `
      SELECT
        id,
        job_id,
        url,
        canonical_url,
        title,
        published_at,
        author,
        language,
        text,
        tags,
        fetched_at,
        http_status
      FROM articles
      WHERE job_id = $1
      ORDER BY id ASC
      LIMIT $2 OFFSET $3
      `,
      [jobId, limit, offset]
    );

    return result.rows;
  });

  fastify.get("/jobs/:job_id/errors", async (request, reply) => {
    const jobId = request.params.job_id;
    const limit = readNumber(request.query.limit, 30, 200) || 30;
    const offset = readNumber(request.query.offset, 0, Number.MAX_SAFE_INTEGER);

    if (!(await ensureJobExists(db, jobId))) {
      return reply.code(404).send({ error: "not_found" });
    }

    const result = await db.query(
      `
      SELECT id, job_id, url, fetched_at, http_status, error
      FROM errors
      WHERE job_id = $1
      ORDER BY id ASC
      LIMIT $2 OFFSET $3
      `,
      [jobId, limit, offset]
    );

    return result.rows;
  });
}

module.exports = routes;
