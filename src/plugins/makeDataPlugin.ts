import Elysia from "elysia";
import type { TObject, Static } from "@sinclair/typebox";
import { fetchWithCache } from "../lib/fetchWithCache";
import { deleteFromRedis } from "../lib/redis";
import { publishToKafka } from "../lib/kafka";
import { requestLoggerPlugin } from "./requestLogger";

interface DataPluginOptions<TIn extends TObject, TOut extends object> {
  name: string;
  prefix: string;
  topic: string;
  label: string;
  ttl?: number;
  inputSchema: TIn;
  cacheKeyFn: (input: Static<TIn>) => string;
  fetchFn: (input: Static<TIn>) => Promise<TOut>;
}

export function makeDataPlugin<TIn extends TObject, TOut extends object>(
  opts: DataPluginOptions<TIn, TOut>,
) {
  const {
    name,
    prefix,
    topic,
    label,
    fetchFn,
    cacheKeyFn,
    inputSchema,
    ttl = 600,
  } = opts;

  return new Elysia({ name, prefix })
    .use(requestLoggerPlugin)
    .delete(
      "/cache",
      async ({ query, logger }) => {
        const input = query as Static<TIn>;
        const cacheKey = cacheKeyFn(input);
        logger.info(`clearing ${label} cache`, { cacheKey });
        await deleteFromRedis(cacheKey);
        return { cleared: true };
      },
      { query: inputSchema },
    )
    .get(
      "/data",
      async ({ query, logger }) => {
        const input = query as Static<TIn>;
        const cacheKey = cacheKeyFn(input);
        logger.info(`fetching ${label} data`, { input, cacheKey });
        return fetchWithCache<TOut>(
          cacheKey,
          ttl,
          () => fetchFn(input),
          logger,
        );
      },
      { query: inputSchema },
    )
    .post(
      "/publish",
      async ({ query, logger }) => {
        const input = query as Static<TIn>;
        const cacheKey = cacheKeyFn(input);
        logger.info(`publishing ${label} data to Kafka`, { input, cacheKey });
        const data = await fetchWithCache<TOut>(
          cacheKey,
          ttl,
          () => fetchFn(input),
          logger,
        );
        const sent = await publishToKafka(topic, data);
        return { data, kafka: sent ? "published" : "skipped" };
      },
      { query: inputSchema },
    );
}
