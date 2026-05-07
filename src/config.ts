import { systemLogger } from "./logger";

export const config = {
  redis: {
    endpoint: process.env.REDIS_ENDPOINT,
    port: process.env.REDIS_PORT,
  },
  kafka: {
    endpoint: process.env.KAFKA_ENDPOINT,
    port: process.env.KAFKA_PORT,
  },
  aqi: {
    apiKey: process.env.AQAIR_API_KEY,
    apiEndpoint: process.env.AQAIR_API_ENDPOINT,
  },
  openWeather: {
    apiKey: process.env.OPENWEATHER_API_KEY,
    apiEndpoint: process.env.OPENWEATHER_API_ENDPOINT,
  },
  email: {
    imap: {
      host: process.env.EMAIL_IMAP_HOST,
      port: process.env.EMAIL_IMAP_PORT,
      user: process.env.EMAIL_IMAP_USER,
      pass: process.env.EMAIL_IMAP_PASS,
    },
    minio: {
      endpoint: process.env.EMAIL_MINIO_ENDPOINT,
      port: process.env.EMAIL_MINIO_PORT,
      useSSL: process.env.EMAIL_MINIO_USE_SSL,
      accessKey: process.env.EMAIL_MINIO_ACCESS_KEY,
      secretKey: process.env.EMAIL_MINIO_SECRET_KEY,
      bucket: process.env.EMAIL_MINIO_BUCKET ?? "hubble-emails",
    },
  },
} as const;

export function checkConfig() {
  const checks: Array<[string, string | undefined]> = [
    ["AQAIR_API_KEY", config.aqi.apiKey],
    ["AQAIR_API_ENDPOINT", config.aqi.apiEndpoint],
    ["OPENWEATHER_API_KEY", config.openWeather.apiKey],
    ["OPENWEATHER_API_ENDPOINT", config.openWeather.apiEndpoint],
    ["REDIS_ENDPOINT", config.redis.endpoint],
    ["REDIS_PORT", config.redis.port],
    ["KAFKA_ENDPOINT", config.kafka.endpoint],
    ["KAFKA_PORT", config.kafka.port],
    ["EMAIL_IMAP_HOST", config.email.imap.host],
    ["EMAIL_IMAP_PORT", config.email.imap.port],
    ["EMAIL_IMAP_USER", config.email.imap.user],
    ["EMAIL_IMAP_PASS", config.email.imap.pass],
    ["EMAIL_MINIO_ENDPOINT", config.email.minio.endpoint],
    ["EMAIL_MINIO_PORT", config.email.minio.port],
    ["EMAIL_MINIO_ACCESS_KEY", config.email.minio.accessKey],
    ["EMAIL_MINIO_SECRET_KEY", config.email.minio.secretKey],
  ];
  for (const [name, value] of checks) {
    if (!value) {
      systemLogger.warn({ env: name }, `${name} is not set — related feature will be degraded`);
    }
  }
}
