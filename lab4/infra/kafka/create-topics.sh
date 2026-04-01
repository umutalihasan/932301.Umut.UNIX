#!/bin/bash
set -euo pipefail

BROKERS="${KAFKA_BROKERS:-kafka:9092}"
TOPIC_REQUESTS="${TOPIC_REQUESTS:-page_tasks}"
TOPIC_RESULTS="${TOPIC_RESULTS:-page_reports}"
REQUESTS_PARTITIONS="${REQUESTS_PARTITIONS:-8}"
RESULTS_PARTITIONS="${RESULTS_PARTITIONS:-2}"
REPLICATION_FACTOR="${REPLICATION_FACTOR:-1}"

echo "[kafka-init] checking broker ${BROKERS}"
/opt/kafka/bin/kafka-topics.sh --bootstrap-server "${BROKERS}" --list >/dev/null 2>&1 || true

create_topic() {
  local name="$1"
  local parts="$2"

  echo "[kafka-init] ensure topic ${name} (partitions=${parts})"
  /opt/kafka/bin/kafka-topics.sh \
    --bootstrap-server "${BROKERS}" \
    --create \
    --if-not-exists \
    --topic "${name}" \
    --partitions "${parts}" \
    --replication-factor "${REPLICATION_FACTOR}"
}

create_topic "${TOPIC_REQUESTS}" "${REQUESTS_PARTITIONS}"
create_topic "${TOPIC_RESULTS}" "${RESULTS_PARTITIONS}"

echo "[kafka-init] current topics"
/opt/kafka/bin/kafka-topics.sh --bootstrap-server "${BROKERS}" --describe
echo "[kafka-init] done"
