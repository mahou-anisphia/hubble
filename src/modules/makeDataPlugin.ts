import Elysia, { t } from "elysia";
import { fetchWithCache } from "../lib/fetchWithCache";
import { deleteFromRedis } from "../lib/redis";
import { publishToKafka } from "../lib/kafka";
import { makeCacheKey } from "../utils/geo";
import { requestLoggerPlugin } from "../plugins/requestLogger";

interface DataPluginOptions<T> {
  name: string;
  prefix: string;
  cachePrefix: string;
  precision: number;
  topic: string;
  label: string;
  ttl?: number;
  fetchFn: (lat: number, lon: number) => Promise<T>;
}

const latLon = t.Object({ lat: t.Numeric(), lon: t.Numeric() });

export function makeDataPlugin<T extends object>(opts: DataPluginOptions<T>) {
  const { name, prefix, cachePrefix, precision, topic, label, fetchFn, ttl = 600 } = opts;

  return new Elysia({ name, prefix })
    .use(requestLoggerPlugin)
    .delete(
      "/cache",
      async ({ query, logger }) => {
        const cacheKey = makeCacheKey(cachePrefix, query.lat, query.lon, precision);
        logger.info(`clearing ${label} cache`, { cacheKey });
        await deleteFromRedis(cacheKey);
        return { cleared: true };
      },
      { query: latLon }
    )
    .get(
      "/data",
      async ({ query, logger }) => {
        const { lat, lon } = query;
        const cacheKey = makeCacheKey(cachePrefix, lat, lon, precision);
        logger.info(`fetching ${label} data`, { lat, lon, cacheKey });
        return fetchWithCache<T>(cacheKey, ttl, () => fetchFn(lat, lon), logger);
      },
      { query: latLon }
    )
    .post(
      "/publish",
      async ({ query, logger }) => {
        const { lat, lon } = query;
        const cacheKey = makeCacheKey(cachePrefix, lat, lon, precision);
        logger.info(`publishing ${label} data to Kafka`, { lat, lon, cacheKey });
        const data = await fetchWithCache<T>(cacheKey, ttl, () => fetchFn(lat, lon), logger);
        const sent = await publishToKafka(topic, data);
        return { data, kafka: sent ? "published" : "skipped" };
      },
      { query: latLon }
    );
}
