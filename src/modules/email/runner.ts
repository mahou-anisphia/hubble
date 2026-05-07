import { randomUUID } from "node:crypto";
import { systemLogger, createLogger } from "../../logger";
import { withRetry } from "../../lib/retry";
import { evalClaimRunner, heartbeatRunner } from "../../lib/redisExtras";
import {
  connectImap,
  searchUids,
  fetchOne,
  applyAction,
  type Filter,
} from "../../lib/imap";
import {
  appendEmailMeta,
  cacheBodyToRedis,
  hashMessageId,
  incrActionErrorCount,
  incrEmailCount,
  incrErrorCount,
  isActed,
  isSeenUid,
  listEmailMeta,
  loadBodyFromCache,
  loadJob,
  markActed,
  persistBodyToMinio,
  setJobFields,
  updateJobStatus,
} from "./storage";
import {
  emitJobDone,
  emitJobFailed,
  registerRunner,
} from "./runnerRegistry";
import type { Action } from "./types";

const RUNNER_GRACE_MS = 60 * 60 * 1000;
const FAILURE_THRESHOLD = 0.10;
const FAILURE_THRESHOLD_MIN_PROCESSED = 10;

function fmtAddr(
  list?: { name?: string; address?: string }[],
): string | undefined {
  if (!list || list.length === 0) return undefined;
  const first = list[0];
  return first.address ?? first.name;
}

async function runJobInternal(jobId: string): Promise<void> {
  const log = createLogger({ requestId: `runner:${jobId}` });
  const runnerId = randomUUID();

  const claimed = await evalClaimRunner(jobId, runnerId, RUNNER_GRACE_MS);
  if (!claimed) {
    log.warn("runner claim refused — another runner active", { jobId });
    return;
  }

  const job = await loadJob(jobId);
  if (!job) {
    log.warn("job vanished before runner could claim", { jobId });
    return;
  }
  if (job.status === "done" || job.status === "expired") {
    log.info("runner skipping terminal job", { jobId, status: job.status });
    return;
  }

  await updateJobStatus(jobId, ["pending", "running", "failed"], "running");
  await setJobFields(jobId, { started_at: Date.now(), last_error: "" });

  const failJob = async (reason: string) => {
    log.error("job failed", { jobId, reason });
    await setJobFields(jobId, { last_error: reason, finished_at: Date.now() });
    await updateJobStatus(jobId, ["running"], "failed");
    emitJobFailed(jobId, reason);
  };

  let client: Awaited<ReturnType<typeof connectImap>> | null = null;
  try {
    client = await withRetry(connectImap, {
      label: "imap-connect",
      logger: log,
    });
    await client.mailboxOpen(job.mailbox);

    const uids = await withRetry(() => searchUids(client!, job.filter as Filter), {
      label: "imap-search",
      logger: log,
    });

    log.info("imap search complete", { jobId, matched: uids.length });

    const cap = job.max_emails;
    const targetUids = cap ? uids.slice(0, cap) : uids;

    let processed = 0;
    let failed = 0;

    for (const uid of targetUids) {
      await heartbeatRunner(jobId, runnerId);

      if (await isSeenUid(jobId, uid)) {
        const existing = await listEmailMeta(jobId);
        const prior = existing.find((m) => m.uid === uid);
        if (prior) {
          processed++;
          if (prior.fetch_status === "failed") failed++;
        }
        continue;
      }

      try {
        const email = await withRetry(() => fetchOne(client!, uid), {
          label: `imap-fetch-${uid}`,
          logger: log,
        });
        const messageId =
          email.envelope.messageId && email.envelope.messageId !== ""
            ? email.envelope.messageId
            : `uid-${uid}@hubble.local`;
        const msgIdHash = hashMessageId(messageId);

        await withRetry(
          () => cacheBodyToRedis(jobId, msgIdHash, email.source),
          { label: `redis-body-${uid}`, logger: log },
        );

        await appendEmailMeta(jobId, {
          message_id: messageId,
          msg_id_hash: msgIdHash,
          uid,
          internal_date:
            email.internalDate?.toISOString() ??
            email.envelope.date?.toISOString(),
          from_addr: fmtAddr(email.envelope.from),
          to_addr: fmtAddr(email.envelope.to),
          subject: email.envelope.subject,
          size: email.size,
          fetch_status: "ok",
          action_committed: false,
        });
        await incrEmailCount(jobId);
        processed++;
      } catch (err) {
        const msg = (err as Error).message;
        log.warn("per-email fetch failed", { jobId, uid, error: msg });
        await appendEmailMeta(jobId, {
          message_id: "",
          msg_id_hash: "",
          uid,
          size: 0,
          fetch_status: "failed",
          fetch_error: msg,
          action_committed: false,
        });
        await incrErrorCount(jobId);
        processed++;
        failed++;
      }

      if (
        processed >= FAILURE_THRESHOLD_MIN_PROCESSED &&
        failed / processed > FAILURE_THRESHOLD
      ) {
        await failJob(
          `failure threshold exceeded: ${failed}/${processed} per-email failures`,
        );
        return;
      }
    }

    const metas = await listEmailMeta(jobId);
    for (const meta of metas) {
      if (meta.fetch_status !== "ok" || !meta.msg_id_hash) continue;
      const body = await loadBodyFromCache(jobId, meta.msg_id_hash);
      if (!body) {
        await failJob(
          `wrapup: body cache missing for uid ${meta.uid} — Redis TTL likely fired before resume`,
        );
        return;
      }
      const ok = await withRetry(
        async () => {
          const r = await persistBodyToMinio(jobId, meta.msg_id_hash, body);
          if (!r) throw new Error("MinIO put returned false");
          return r;
        },
        { label: `minio-put-${meta.uid}`, logger: log },
      ).catch((err) => {
        log.error("wrapup MinIO write failed after retries", {
          jobId,
          uid: meta.uid,
          error: (err as Error).message,
        });
        return false;
      });
      if (!ok) {
        await failJob(`wrapup: MinIO write failed for uid ${meta.uid}`);
        return;
      }
    }

    const action: Action = job.action;
    if (action !== "keep") {
      for (const meta of metas) {
        if (meta.fetch_status !== "ok") continue;
        if (await isActed(jobId, meta.uid)) continue;
        try {
          await withRetry(() => applyAction(client!, meta.uid, action), {
            label: `imap-action-${meta.uid}`,
            logger: log,
          });
          await markActed(jobId, meta.uid);
        } catch (err) {
          log.warn("post-fetch action failed", {
            jobId,
            uid: meta.uid,
            error: (err as Error).message,
          });
          await incrActionErrorCount(jobId);
        }
      }
    }

    await setJobFields(jobId, { finished_at: Date.now() });
    await updateJobStatus(jobId, ["running"], "done");
    log.info("job done", { jobId, processed, failed });
    emitJobDone(jobId);
  } catch (err) {
    await failJob(`runner exception: ${(err as Error).message}`);
  } finally {
    if (client) {
      await client.logout().catch(() => {});
    }
  }
}

export function startRunner(jobId: string): Promise<void> {
  const p = runJobInternal(jobId).catch((err) => {
    systemLogger.error(
      { jobId, error: (err as Error).message },
      "runner crashed unexpectedly",
    );
  });
  registerRunner(p);
  return p;
}
