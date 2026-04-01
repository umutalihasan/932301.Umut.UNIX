function requireEnv(name, value) {
  if (!value) {
    throw new Error(`Missing env: ${name}`);
  }
  return value;
}

module.exports = {
  PORT: Number(process.env.PORT || 3000),
  DATABASE_URL: requireEnv("DATABASE_URL", process.env.DATABASE_URL),
  KAFKA_BROKERS: requireEnv("KAFKA_BROKERS", process.env.KAFKA_BROKERS),
  KAFKA_CLIENT_ID: process.env.KAFKA_CLIENT_ID || "page-api",
  TOPIC_REQUESTS: process.env.TOPIC_REQUESTS || "page_tasks",
  TOPIC_RESULTS: process.env.TOPIC_RESULTS || "page_reports",
  RESULTS_GROUP_ID: process.env.RESULTS_GROUP_ID || "api-results",
  LOG_LEVEL: process.env.LOG_LEVEL || "info",
};
