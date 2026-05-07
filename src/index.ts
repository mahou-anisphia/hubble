import { Elysia } from "elysia";
import { swagger } from "@elysiajs/swagger";
import { cors } from "@elysiajs/cors";
import { requestLoggerPlugin } from "./plugins/requestLogger";
import { errorHandlerPlugin } from "./plugins/errorHandler";
import { aqiPlugin } from "./modules/aqi/index";
import { openWeatherPlugin } from "./modules/openweather/index";
import { emailPlugin } from "./modules/email/index";
import { checkConfig, config } from "./config";
import { systemLogger } from "./logger";
import { pingRedis } from "./lib/redis";
import { pingKafka } from "./lib/kafka";
import { pingMinio } from "./lib/minio";
import { pingImap } from "./lib/imap";

checkConfig();

const app = new Elysia()
  .use(cors())
  .use(requestLoggerPlugin)
  .use(errorHandlerPlugin)
  .use(
    swagger({
      documentation: {
        info: {
          title: "Hubble API",
          version: "1.0.0",
          description:
            "Hubble — environmental data + email ingress. Weather and AQI are coordinate-driven HTTP collectors; the email module is a job-based IMAP→storage adapter with 30-day retention.",
        },
        tags: [
          { name: "Health", description: "Service health and module status." },
          {
            name: "Email",
            description:
              "Job-based IMAP→storage adapter. Fetches messages matching a filter, stages raw RFC822 bodies in Redis (5d, refresh-on-access) and MinIO (30d via bucket lifecycle), and optionally trashes / marks-read in the source mailbox. Hubble is content-agnostic — parsing belongs to the consumer. Empty filter defaults to `since = now − 30d`.",
          },
        ],
      },
    })
  )
  .group("/api/v1", (app) =>
    app.use(aqiPlugin).use(openWeatherPlugin).use(emailPlugin),
  )
  .get("/", async ({ logger }) => {
    logger.info("handling health check");

    const configured = (vals: (string | undefined)[]) => vals.every(Boolean);
    const status = (ok: boolean): "online" | "down" => (ok ? "online" : "down");
    const pingIfConfigured = async (
      configValues: (string | undefined)[],
      ping: () => Promise<boolean>,
    ) => (configured(configValues) ? status(await ping()) : "down");

    const imap = config.email.imap;
    const minio = config.email.minio;

    const modules: Record<string, "online" | "down"> = {
      aqi: status(configured([config.aqi.apiKey, config.aqi.apiEndpoint])),
      openweather: status(
        configured([config.openWeather.apiKey, config.openWeather.apiEndpoint]),
      ),
      redis: await pingIfConfigured(
        [config.redis.endpoint, config.redis.port],
        pingRedis,
      ),
      kafka: await pingIfConfigured(
        [config.kafka.endpoint, config.kafka.port],
        pingKafka,
      ),
      email_imap: await pingIfConfigured(
        [imap.host, imap.port, imap.user, imap.pass],
        pingImap,
      ),
      email_minio: await pingIfConfigured(
        [minio.endpoint, minio.port, minio.accessKey, minio.secretKey],
        pingMinio,
      ),
    };

    const allOnline = Object.values(modules).every((s) => s === "online");
    return { status: allOnline ? "ok" : "degraded", modules };
  }, {
    detail: {
      tags: ["Health"],
      summary: "Service healthcheck",
      description:
        "Reports liveness for each configured module. Status is `ok` only if every module pings online; otherwise `degraded`.",
    },
  })
  .listen(Number(process.env.PORT) || 3000);

systemLogger.info(
  { hostname: app.server?.hostname, port: app.server?.port },
  "server started"
);
