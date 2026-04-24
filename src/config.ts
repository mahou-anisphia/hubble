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
  ];
  for (const [name, value] of checks) {
    if (!value) {
      systemLogger.warn({ env: name }, `${name} is not set — related feature will be degraded`);
    }
  }
}
