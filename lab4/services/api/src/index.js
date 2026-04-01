const path = require("node:path");

const env = require("./env");
const { createPool } = require("./db");
const { runMigrations } = require("./migrate");
const { createKafka } = require("./kafka");
const buildLogger = require("./logger");
const { buildServer } = require("./server");
const { startResultsSink } = require("./consumers/resultsSink");

async function main() {
  const loggerOptions = buildLogger(env.LOG_LEVEL);
  const logger = console;

  const pool = createPool(env.DATABASE_URL);
  await pool.query("SELECT 1");

  // Перед запуском API применяем миграции базы данных.
  await runMigrations(pool, path.join(__dirname, "..", "migrations"));

  const kafka = createKafka({
    brokers: env.KAFKA_BROKERS,
    clientId: env.KAFKA_CLIENT_ID,
    logger,
  });

  const producer = kafka.producer();
  await producer.connect();

  // Отдельный consumer принимает результаты от worker-контейнеров
  // и записывает их в PostgreSQL.
  const sinkConsumer = await startResultsSink({
    kafka,
    db: pool,
    env,
    logger,
  });

  const app = buildServer({
    env,
    loggerOptions,
    db: pool,
    kafkaProducer: producer,
  });

  await app.listen({ host: "0.0.0.0", port: env.PORT });
  app.log.info({ port: env.PORT }, "api service is ready");

  async function shutdown(signal) {
    app.log.info({ signal }, "stopping api service");

    try {
      await sinkConsumer.disconnect();
    } catch {}

    try {
      await producer.disconnect();
    } catch {}

    try {
      await app.close();
    } catch {}

    try {
      await pool.end();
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
