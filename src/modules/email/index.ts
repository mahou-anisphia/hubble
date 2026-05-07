import Elysia from "elysia";
import { randomUUID } from "node:crypto";
import { requestLoggerPlugin } from "../../plugins/requestLogger";
import { JobNotFoundError } from "../../lib/errors";
import {
  CreateJobBody,
  JobIdParam,
  ResultsQuery,
} from "./schemas";
import {
  createJobRecord,
  listEmailMeta,
  loadBody,
  loadJob,
} from "./storage";
import { startRunner } from "./runner";
import { waitForJobTerminal } from "./runnerRegistry";
import type { Filter, JobRecord } from "./types";

const FILTER_FIELDS = [
  "from",
  "to",
  "subject",
  "unread_only",
  "since",
  "before",
  "gmail_query",
] as const;

const DEFAULT_SCAN_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

function applyFilterDefaults(filter: Filter): Filter {
  const hasAny = FILTER_FIELDS.some((f) => {
    const v = filter[f];
    return v !== undefined && v !== null && v !== "";
  });
  if (hasAny) return filter;
  // Empty filter ⇒ default to the retention window. Hubble keeps 30 days
  // of state regardless, so scanning further back has nothing to anchor to.
  return {
    ...filter,
    since: new Date(Date.now() - DEFAULT_SCAN_WINDOW_MS).toISOString(),
  };
}

// Strip empty-string and null fields from the request body before
// validation. Scalar's "Try It" panel auto-fills every optional field as
// "", which would otherwise trip format: date-time and friends.
function pruneEmpty(obj: Record<string, unknown>): void {
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (v === "" || v === null) delete obj[k];
  }
}

function jobToResponse(job: JobRecord) {
  return {
    id: job.id,
    consumer_id: job.consumer_id,
    status: job.status,
    action: job.action,
    mailbox: job.mailbox,
    filter: job.filter,
    created_at: job.created_at,
    started_at: job.started_at,
    finished_at: job.finished_at,
    email_count: job.email_count,
    error_count: job.error_count,
    action_error_count: job.action_error_count,
    last_error: job.last_error,
  };
}

export const emailPlugin = new Elysia({ name: "email", prefix: "/email" })
  .use(requestLoggerPlugin)
  .post(
    "/jobs",
    async ({ body, set, logger }) => {
      const filter = applyFilterDefaults(body.filter);
      const jobId = randomUUID();
      logger.info("creating email job", {
        jobId,
        action: body.action,
        wait_ms: body.wait_ms,
        defaulted_since: filter.since !== body.filter.since,
      });
      const record = await createJobRecord(jobId, { ...body, filter });
      const runnerPromise = startRunner(jobId);

      if (body.wait_ms && body.wait_ms > 0) {
        const result = await waitForJobTerminal(jobId, body.wait_ms);
        const updated = (await loadJob(jobId)) ?? record;
        if (result === "done") {
          const emails = await listEmailMeta(jobId);
          set.status = 200;
          return { job: jobToResponse(updated), emails };
        }
        set.status = 200;
        return { job: jobToResponse(updated) };
      }

      // fire-and-forget; suppress promise rejection to satisfy linters
      void runnerPromise;
      set.status = 202;
      return { job: jobToResponse(record) };
    },
    {
      body: CreateJobBody,
      transform({ body }) {
        if (!body || typeof body !== "object") return;
        const b = body as Record<string, unknown>;
        if (b.filter && typeof b.filter === "object") {
          pruneEmpty(b.filter as Record<string, unknown>);
        }
        pruneEmpty(b);
      },
      detail: {
        tags: ["Email"],
        summary: "Create a fetch job",
        description:
          "Submit an IMAP fetch request and receive a job handle. Async by default — returns 202 immediately and the runner executes in the background. Pass `wait_ms` (≤ 60000) to wait inline; if the job finishes within the deadline, the response includes `emails` alongside the job record. Empty `filter` is auto-filled with `since = now − 30d`. Empty-string fields in the body are treated as omitted.",
      },
    },
  )
  .get(
    "/jobs/:id",
    async ({ params }) => {
      const job = await loadJob(params.id);
      if (!job) throw new JobNotFoundError(params.id);
      return { job: jobToResponse(job) };
    },
    {
      params: JobIdParam,
      detail: {
        tags: ["Email"],
        summary: "Query job state",
        description:
          "Returns the current status, counters, and timing for a job. Returns 404 once the 30-day Redis TTL fires.",
      },
    },
  )
  .get(
    "/jobs/:id/results",
    async ({ params, query }) => {
      const job = await loadJob(params.id);
      if (!job) throw new JobNotFoundError(params.id);
      const emails = await listEmailMeta(params.id);
      if (query.include_body) {
        const enriched = await Promise.all(
          emails.map(async (m) => {
            if (m.fetch_status !== "ok" || !m.msg_id_hash) {
              return { ...m, body: null, body_source: null };
            }
            const loaded = await loadBody(params.id, m.msg_id_hash);
            if (!loaded) return { ...m, body: null, body_source: null };
            return {
              ...m,
              body: loaded.body.toString("base64"),
              body_source: loaded.source,
            };
          }),
        );
        return { job: jobToResponse(job), emails: enriched };
      }
      return { job: jobToResponse(job), emails };
    },
    {
      params: JobIdParam,
      query: ResultsQuery,
      detail: {
        tags: ["Email"],
        summary: "Retrieve job results",
        description:
          "Returns the per-email metadata stream for a job. With `?include_body=true`, each entry also carries the base64-encoded raw RFC822 body and a `body_source` (`cache` for Redis hits, `object` for MinIO fall-through). Idempotent — callable any number of times within retention.",
      },
    },
  )
  .post(
    "/jobs/:id/resume",
    async ({ params, set, logger }) => {
      const job = await loadJob(params.id);
      if (!job) throw new JobNotFoundError(params.id);
      if (job.status === "done") {
        return { job: jobToResponse(job), resumed: false };
      }
      if (job.status === "expired") {
        return { job: jobToResponse(job), resumed: false };
      }
      logger.info("resuming job", { jobId: params.id, prior: job.status });
      void startRunner(params.id);
      set.status = 202;
      return { job: jobToResponse(job), resumed: true };
    },
    {
      params: JobIdParam,
      detail: {
        tags: ["Email"],
        summary: "Resume a failed or stuck job",
        description:
          "Re-runs whatever is incomplete: missing fetches, MinIO wrapup, post-fetch actions. Idempotent — calling on a `done` or `expired` job is a no-op. This is the only outer-retry mechanism; Hubble does not auto-retry whole jobs.",
      },
    },
  );
