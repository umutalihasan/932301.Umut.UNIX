function toNullableInt(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

async function commitHandledMessage(consumer, topic, partition, offset) {
  await consumer.commitOffsets([
    {
      topic,
      partition,
      offset: (BigInt(offset) + 1n).toString(),
    },
  ]);
}

async function startResultsSink({ kafka, db, env, logger }) {
  const consumer = kafka.consumer({ groupId: env.RESULTS_GROUP_ID });

  await consumer.connect();
  await consumer.subscribe({ topic: env.TOPIC_RESULTS, fromBeginning: false });

  logger.info(
    { topic: env.TOPIC_RESULTS, groupId: env.RESULTS_GROUP_ID },
    "result reader started"
  );

  await consumer.run({
    autoCommit: false,
    eachMessage: async ({ topic, partition, message }) => {
      const raw = message.value ? message.value.toString("utf8") : "";
      let payload;

      try {
        payload = JSON.parse(raw);
      } catch {
        logger.error({ raw }, "invalid json in results topic");
        await commitHandledMessage(consumer, topic, partition, message.offset);
        return;
      }

      const jobId = payload.job_id;
      const url = payload.url;
      const fetchedAt = payload.fetched_at ? new Date(payload.fetched_at) : new Date();
      const httpStatus = toNullableInt(payload.http_status);

      const client = await db.connect();

      try {
        await client.query("BEGIN");

        const jobCheck = await client.query(
          "SELECT job_id FROM jobs WHERE job_id = $1 FOR UPDATE",
          [jobId]
        );

        if (jobCheck.rowCount === 0) {
          await client.query("ROLLBACK");
          await commitHandledMessage(consumer, topic, partition, message.offset);
          return;
        }

        let addedDone = 0;
        let addedFailed = 0;

        if (payload.status === "ok") {
          const saveArticle = await client.query(
            `
            INSERT INTO articles(
              job_id, url, canonical_url, title, published_at, author,
              language, text, tags, fetched_at, http_status
            )
            VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
            ON CONFLICT (job_id, url) DO NOTHING
            RETURNING id
            `,
            [
              jobId,
              url,
              payload.canonical_url || null,
              payload.title || null,
              payload.published_at ? new Date(payload.published_at) : null,
              payload.author || null,
              payload.language || null,
              payload.text || null,
              payload.tags ? JSON.stringify(payload.tags) : null,
              fetchedAt,
              httpStatus,
            ]
          );

          if (saveArticle.rowCount > 0) {
            addedDone = 1;
          }
        } else {
          const saveError = await client.query(
            `
            INSERT INTO errors(job_id, url, fetched_at, http_status, error)
            VALUES($1, $2, $3, $4, $5)
            ON CONFLICT (job_id, url) DO NOTHING
            RETURNING id
            `,
            [jobId, url, fetchedAt, httpStatus, payload.error || "unknown_error"]
          );

          if (saveError.rowCount > 0) {
            addedFailed = 1;
          }
        }

        if (addedDone + addedFailed > 0) {
          await client.query(
            `
            UPDATE jobs
            SET
              done = done + $2,
              failed = failed + $3,
              state = CASE
                WHEN (done + $2 + failed + $3) >= total THEN 'done'
                WHEN state = 'queued' AND ($2 + $3) > 0 THEN 'running'
                ELSE state
              END,
              updated_at = now()
            WHERE job_id = $1
            `,
            [jobId, addedDone, addedFailed]
          );
        }

        await client.query("COMMIT");
        await commitHandledMessage(consumer, topic, partition, message.offset);
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        logger.error({ error, jobId, url }, "result reader failed");
      } finally {
        client.release();
      }
    },
  });

  return consumer;
}

module.exports = { startResultsSink };
