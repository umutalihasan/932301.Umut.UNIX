function requireEnv(name, value) {
  if (!value) {
    throw new Error(`Missing env: ${name}`);
  }
  return value;
}

module.exports = {
  KAFKA_BROKERS: requireEnv("KAFKA_BROKERS", process.env.KAFKA_BROKERS),
  KAFKA_CLIENT_ID: process.env.KAFKA_CLIENT_ID || "page-worker",
  TOPIC_REQUESTS: process.env.TOPIC_REQUESTS || "page_tasks",
  TOPIC_RESULTS: process.env.TOPIC_RESULTS || "page_reports",
  WORKER_GROUP_ID: process.env.WORKER_GROUP_ID || "page-workers",
  WORKER_CONCURRENCY: Number(process.env.WORKER_CONCURRENCY || 8),
  WORKER_DOMAIN_CONCURRENCY: Number(process.env.WORKER_DOMAIN_CONCURRENCY || 2),
  WORKER_MAX_ATTEMPTS: Number(process.env.WORKER_MAX_ATTEMPTS || 2),
  LOG_LEVEL: process.env.LOG_LEVEL || "info",
};
