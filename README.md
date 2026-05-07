_From the series "Stellar Guide"_

# Hubble 🔭

> _The eye that watches the sky — so you don't have to._

A lightweight data aggregation service for weather and air quality, built on [Elysia](https://elysiajs.com/) and Bun. Hubble orbits the atmosphere in silence, fetching, caching, and publishing environmental data from OpenWeather and IQAir.

## 🌌 Philosophy

> _Hubble: A space telescope named after Edwin Hubble, pointed at the universe, quietly observing._

Most services demand you reach out to the world yourself. Hubble handles the looking. It watches the sky, remembers what it saw, and tells you — with Redis caching so the same coordinates don't need asking twice, and Kafka publishing so the data flows onward wherever it needs to go.

It degrades gracefully. No Redis? It runs cache-free. No Kafka? It stays a clean REST API. No API key? That module goes dark — the rest keeps orbiting.

**Built on [Bun](https://bun.sh/) and [Elysia](https://elysiajs.com/), pointed at the sky.**

## ✨ Features

- 🌤 **Weather** — current conditions via OpenWeather (`/api/v1/openweather/data`)
- 🌫 **Air quality** — AQI and pollution data via IQAir (`/api/v1/aqi/data`)
- 📬 **Email ingress** — job-based IMAP→storage adapter (`/api/v1/email/jobs`)
- ⚡ **Redis caching** — coordinate-bucketed, TTL-based, cache-free fallback if unavailable
- 📡 **Kafka publishing** — push data downstream to `hubble-openweather` / `hubble-aqi`
- 🪣 **MinIO durable storage** — raw email bodies, 30-day bucket lifecycle
- 🧹 **Cache invalidation** — `DELETE /cache` per module manually, or let it expire
- 📖 **Swagger docs** — auto-generated at `/swagger`
- 🔇 **Silent degradation** — missing config disables the module, not the service

## 🚀 Getting Started

```bash
bun install
cp .env.example .env   # fill in your keys
bun run dev
```

Service starts at `http://localhost:3000`.

## 🛰 Environment

See [`.env.example`](.env.example) for the full reference. No variable is strictly required — Hubble is designed to operate with whatever it's given.

| Variable                        | Purpose                                  |
| ------------------------------- | ---------------------------------------- |
| `OPENWEATHER_API_KEY`           | OpenWeather module                       |
| `AQAIR_API_KEY`                 | Air quality module                       |
| `REDIS_ENDPOINT` / `REDIS_PORT` | Caching layer / job & metadata storage   |
| `KAFKA_ENDPOINT` / `KAFKA_PORT` | Event publishing                         |
| `EMAIL_IMAP_*`                  | Email ingress (Gmail app password)       |
| `EMAIL_MINIO_*`                 | Durable email-body storage               |
| `PORT`                          | HTTP port (default: 3000)                |

## 🌍 API

Geo modules accept `?lat=&lon=` query parameters.

```
GET  /api/v1/openweather/data
GET  /api/v1/aqi/data

POST   /api/v1/openweather/publish
POST   /api/v1/aqi/publish

DELETE /api/v1/openweather/cache
DELETE /api/v1/aqi/cache
```

### Email ingress

Job-based IMAP→storage adapter. Hubble fetches messages matching a filter,
stores raw RFC822 bytes in Redis (hot, 5-day TTL with refresh on access)
and MinIO (durable, 30-day bucket lifecycle), and optionally trashes or
marks them read in the source mailbox. Hubble is content-agnostic —
parsing and interpretation are the consumer's job.

```
POST /api/v1/email/jobs              # create a fetch job
GET  /api/v1/email/jobs/:id          # query state
GET  /api/v1/email/jobs/:id/results  # retrieve metadata (and ?include_body=true)
POST /api/v1/email/jobs/:id/resume   # re-attempt a failed or stuck job
```

Async by default — caller polls `GET /jobs/:id` until `status === "done"`.
Pass `wait_ms` (≤ 60000) on creation to wait inline; if the job finishes
in time, results come back in the same response.

```bash
curl -X POST localhost:3000/api/v1/email/jobs -H 'content-type: application/json' \
  -d '{
    "filter": { "from": "github.com", "since": "2026-05-01T00:00:00Z" },
    "action": "mark_read",
    "wait_ms": 30000
  }'
```

Filters combine `from` / `to` / `subject` / `unread_only` / `since` /
`before` (AND'd). `from` / `to` are sender / recipient address substrings
(e.g. `from: "linkedin.com"` matches any LinkedIn sender). `since` /
`before` are ISO datetime strings. Pass `gmail_query` to use Gmail's web
search syntax (`label:`, `has:attachment`, `newer_than:Nd`, `OR`, …) via
`X-GM-RAW`.

An empty filter is allowed and means **"everything in the last 30 days"**
— Hubble auto-fills `since = now − 30d`, matching the retention window.

Expiration is handled automatically by Redis TTL and MinIO bucket
lifecycle. Hubble itself is stateless.
