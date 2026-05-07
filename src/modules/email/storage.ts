import {
  hsetJob,
  hgetallJob,
  hincrJobField,
  evalCasStatus,
  xaddEmailMeta,
  xrangeEmailMeta,
  setEmailBody,
  getEmailBody,
  sAddSeen,
  sIsMemberSeen,
  sAddActed,
  sIsMemberActed,
  hashMessageId,
} from "../../lib/redisExtras";
import { putEmailObject, getEmailObject } from "../../lib/minio";
import type {
  CreateJobInput,
  EmailMetadata,
  JobRecord,
  JobStatus,
} from "./types";

const REDIS_BODY_CACHE_MAX_BYTES = 5 * 1024 * 1024;

export async function createJobRecord(
  jobId: string,
  input: CreateJobInput,
): Promise<JobRecord> {
  const now = Date.now();
  const record: JobRecord = {
    id: jobId,
    consumer_id: input.consumer_id,
    status: "pending",
    action: input.action,
    filter: input.filter,
    mailbox: input.mailbox ?? "INBOX",
    max_emails: input.max_emails,
    created_at: now,
    email_count: 0,
    error_count: 0,
    action_error_count: 0,
  };
  await hsetJob(jobId, {
    id: jobId,
    consumer_id: input.consumer_id ?? "",
    status: "pending",
    action: input.action,
    filter: JSON.stringify(input.filter),
    mailbox: record.mailbox,
    max_emails: input.max_emails?.toString() ?? "",
    created_at: now,
    email_count: 0,
    error_count: 0,
    action_error_count: 0,
  });
  return record;
}

function parseJobRecord(raw: Record<string, string>): JobRecord {
  const num = (k: string) =>
    raw[k] != null && raw[k] !== "" ? Number(raw[k]) : undefined;
  return {
    id: raw.id,
    consumer_id: raw.consumer_id || undefined,
    status: raw.status as JobStatus,
    action: raw.action as JobRecord["action"],
    filter: raw.filter ? JSON.parse(raw.filter) : {},
    mailbox: raw.mailbox || "INBOX",
    max_emails: num("max_emails"),
    created_at: num("created_at") ?? 0,
    started_at: num("started_at"),
    finished_at: num("finished_at"),
    email_count: num("email_count") ?? 0,
    error_count: num("error_count") ?? 0,
    action_error_count: num("action_error_count") ?? 0,
    last_error: raw.last_error || undefined,
    runner_id: raw.runner_id || undefined,
    runner_heartbeat: num("runner_heartbeat"),
  };
}

export async function loadJob(jobId: string): Promise<JobRecord | null> {
  const raw = await hgetallJob(jobId);
  if (!raw) return null;
  return parseJobRecord(raw);
}

export async function setJobFields(
  jobId: string,
  fields: Record<string, string | number>,
): Promise<void> {
  await hsetJob(jobId, fields);
}

export async function updateJobStatus(
  jobId: string,
  expected: JobStatus[],
  next: JobStatus,
): Promise<boolean> {
  return evalCasStatus(jobId, expected, next);
}

export async function incrEmailCount(jobId: string): Promise<void> {
  await hincrJobField(jobId, "email_count", 1);
}

export async function incrErrorCount(jobId: string): Promise<void> {
  await hincrJobField(jobId, "error_count", 1);
}

export async function incrActionErrorCount(jobId: string): Promise<void> {
  await hincrJobField(jobId, "action_error_count", 1);
}

export async function isSeenUid(jobId: string, uid: number): Promise<boolean> {
  return sIsMemberSeen(jobId, `uid-${uid}`);
}

async function markSeenUid(jobId: string, uid: number): Promise<boolean> {
  const r = await sAddSeen(jobId, `uid-${uid}`);
  return r === 1;
}

export async function appendEmailMeta(
  jobId: string,
  meta: EmailMetadata,
): Promise<void> {
  if (!(await markSeenUid(jobId, meta.uid))) return;
  await xaddEmailMeta(jobId, {
    message_id: meta.message_id,
    msg_id_hash: meta.msg_id_hash,
    uid: meta.uid.toString(),
    internal_date: meta.internal_date ?? "",
    from_addr: meta.from_addr ?? "",
    to_addr: meta.to_addr ?? "",
    subject: meta.subject ?? "",
    size: meta.size.toString(),
    fetch_status: meta.fetch_status,
    fetch_error: meta.fetch_error ?? "",
    action_committed: meta.action_committed ? "1" : "0",
    action_error: meta.action_error ?? "",
  });
}

export async function listEmailMeta(jobId: string): Promise<EmailMetadata[]> {
  const raw = await xrangeEmailMeta(jobId);
  if (!raw) return [];
  return raw.map(([, fields]) => ({
    message_id: fields.message_id ?? "",
    msg_id_hash: fields.msg_id_hash ?? "",
    uid: Number(fields.uid ?? 0),
    internal_date: fields.internal_date || undefined,
    from_addr: fields.from_addr || undefined,
    to_addr: fields.to_addr || undefined,
    subject: fields.subject || undefined,
    size: Number(fields.size ?? 0),
    fetch_status: (fields.fetch_status as "ok" | "failed") ?? "ok",
    fetch_error: fields.fetch_error || undefined,
    action_committed: fields.action_committed === "1",
    action_error: fields.action_error || undefined,
  }));
}

export async function cacheBodyToRedis(
  jobId: string,
  msgIdHash: string,
  raw: Buffer,
): Promise<void> {
  if (raw.length <= REDIS_BODY_CACHE_MAX_BYTES) {
    await setEmailBody(jobId, msgIdHash, raw);
  }
}

export async function persistBodyToMinio(
  jobId: string,
  msgIdHash: string,
  raw: Buffer,
): Promise<boolean> {
  return putEmailObject(jobId, msgIdHash, raw);
}

export async function loadBody(
  jobId: string,
  msgIdHash: string,
): Promise<{ body: Buffer; source: "cache" | "object" } | null> {
  const cached = await getEmailBody(jobId, msgIdHash);
  if (cached) return { body: cached, source: "cache" };
  const obj = await getEmailObject(jobId, msgIdHash);
  if (!obj) return null;
  if (obj.length <= REDIS_BODY_CACHE_MAX_BYTES) {
    await setEmailBody(jobId, msgIdHash, obj);
  }
  return { body: obj, source: "object" };
}

export async function loadBodyFromCache(
  jobId: string,
  msgIdHash: string,
): Promise<Buffer | null> {
  return getEmailBody(jobId, msgIdHash);
}

export async function markActed(jobId: string, uid: number): Promise<boolean> {
  const added = await sAddActed(jobId, uid);
  return added === 1;
}

export async function isActed(jobId: string, uid: number): Promise<boolean> {
  return sIsMemberActed(jobId, uid);
}

export { hashMessageId };
