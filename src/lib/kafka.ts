import { Kafka, Producer, Admin } from "kafkajs";
import { config } from "../config";
import { systemLogger } from "../logger";

// KafkaJS computes negative timeouts on Bun's timer implementation — non-fatal, suppress the noise.
process.on("warning", (w) => {
  if (w.name === "TimeoutNegativeWarning") return;
  systemLogger.warn({ name: w.name, message: w.message }, "process warning");
});

export const KAFKA_TOPICS = ["hubble-aqi", "hubble-openweather"] as const;

let producer: Producer | null = null;
let topicsEnsured = false;

export function buildKafkaClient(): Kafka | null {
  const broker = config.kafka.endpoint;
  const port = config.kafka.port;

  if (!broker || !port) {
    systemLogger.warn("KAFKA_ENDPOINT or KAFKA_PORT not set — push features disabled");
    return null;
  }

  return new Kafka({
    clientId: "hubble",
    brokers: [`${broker}:${port}`],
    logLevel: 0, // silence KafkaJS internal logger — errors are handled via try/catch
  });
}

async function ensureTopics(kafka: Kafka): Promise<void> {
  if (topicsEnsured) return;
  const admin: Admin = kafka.admin();
  try {
    await admin.connect();
    await admin.createTopics({
      waitForLeaders: false,
      topics: KAFKA_TOPICS.map((topic) => ({
        topic,
        numPartitions: 1,
        replicationFactor: 1,
      })),
    });
    systemLogger.info({ topics: KAFKA_TOPICS.join(", ") }, "topics ensured");
  } catch (err) {
    // Topics may already exist — non-fatal
    systemLogger.warn({ error: (err as Error).message }, "ensureTopics error");
  } finally {
    topicsEnsured = true;
    await admin.disconnect().catch(() => {});
  }
}

async function getProducer(): Promise<Producer | null> {
  if (producer) return producer;

  const kafka = buildKafkaClient();
  if (!kafka) return null;

  try {
    await ensureTopics(kafka);
    const p = kafka.producer();
    await p.connect();
    producer = p;
    return producer;
  } catch (err) {
    systemLogger.error({ error: (err as Error).message }, "failed to connect producer");
    return null;
  }
}

export async function publishToKafka(
  topic: string,
  message: object
): Promise<boolean> {
  const p = await getProducer();
  if (!p) return false;
  try {
    await p.send({
      topic,
      messages: [{ value: JSON.stringify(message) }],
    });
    return true;
  } catch (err) {
    systemLogger.error({ topic, error: (err as Error).message }, "publishToKafka error");
    producer = null; // reset so next call retries connection
    return false;
  }
}

export async function pingKafka(): Promise<boolean> {
  const kafka = buildKafkaClient();
  if (!kafka) return false;
  const admin = kafka.admin();
  try {
    await admin.connect();
    await admin.listTopics();
    await admin.disconnect();
    return true;
  } catch {
    return false;
  }
}
