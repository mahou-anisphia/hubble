import type Redis from "ioredis";
import { createHash } from "node:crypto";
import { getRedisClient } from "./redis";
import { systemLogger } from "../logger";

export const JOB_TTL_S = 30 * 24 * 3600;
export const BODY_TTL_S = 5 * 24 * 3600;
const STREAM_MAXLEN = 10_000;
const KEY_PREFIX = "hubble:email";

export const keys = {
  job: (jobId: string) => `${KEY_PREFIX}:job:${jobId}`,
  emailStream: (jobId: string) => `${KEY_PREFIX}:job:${jobId}:emails`,
  seenSet: (jobId: string) => `${KEY_PREFIX}:job:${jobId}:seen`,
  actedSet: (jobId: string) => `${KEY_PREFIX}:job:${jobId}:acted`,
  body: (jobId: string, msgIdHash: string) =>
    `${KEY_PREFIX}:body:${jobId}:${msgIdHash}`,
};

export function hashMessageId(messageId: string): string {
  const canonical = messageId.replaceAll(/^<|>$/g, "").trim().toLowerCase();
  return createHash("sha256").update(canonical).digest("hex");
}

export async function withRedis<T>(
  fn: (client: Redis) => Promise<T>,
): Promise<T | null> {
  const client = await getRedisClient();
  if (!client) return null;
  try {
    return await fn(client);
  } catch (err) {
    systemLogger.error(
      { error: (err as Error).message },
      "redis operation failed",
    );
    return null;
  }
}

async function ensureTtl(
  client: Redis,
  key: string,
  ttlSeconds: number,
): Promise<void> {
  // EXPIRE NX only sets TTL if the key has no TTL yet (Redis 7.0+).
  await client.expire(key, ttlSeconds, "NX");
}

export async function hsetJob(
  jobId: string,
  fields: Record<string, string | number>,
): Promise<void> {
  await withRedis(async (client) => {
    const key = keys.job(jobId);
    const flat: (string | number)[] = [];
    for (const [k, v] of Object.entries(fields)) {
      flat.push(k, typeof v === "number" ? v.toString() : v);
    }
    await client.hset(key, ...flat);
    await ensureTtl(client, key, JOB_TTL_S);
  });
}

export async function hgetallJob(
  jobId: string,
): Promise<Record<string, string> | null> {
  return withRedis(async (client) => {
    const data = await client.hgetall(keys.job(jobId));
    return Object.keys(data).length === 0 ? null : data;
  });
}

export async function hgetJobField(
  jobId: string,
  field: string,
): Promise<string | null> {
  return withRedis((client) => client.hget(keys.job(jobId), field));
}

export async function hincrJobField(
  jobId: string,
  field: string,
  by: number = 1,
): Promise<number | null> {
  return withRedis((client) => client.hincrby(keys.job(jobId), field, by));
}

export async function xaddEmailMeta(
  jobId: string,
  fields: Record<string, string>,
): Promise<string | null> {
  return withRedis(async (client) => {
    const key = keys.emailStream(jobId);
    const flat: string[] = [];
    for (const [k, v] of Object.entries(fields)) {
      flat.push(k, v);
    }
    const id = await client.xadd(
      key,
      "MAXLEN",
      "~",
      STREAM_MAXLEN.toString(),
      "*",
      ...flat,
    );
    await ensureTtl(client, key, JOB_TTL_S);
    return id;
  });
}

export async function xrangeEmailMeta(
  jobId: string,
): Promise<Array<[string, Record<string, string>]> | null> {
  return withRedis(async (client) => {
    const raw = await client.xrange(keys.emailStream(jobId), "-", "+");
    return raw.map(([id, flat]) => {
      const obj: Record<string, string> = {};
      for (let i = 0; i < flat.length; i += 2) {
        obj[flat[i]] = flat[i + 1];
      }
      return [id, obj] as [string, Record<string, string>];
    });
  });
}

export async function setEmailBody(
  jobId: string,
  msgIdHash: string,
  raw: Buffer,
  ttlSeconds: number = BODY_TTL_S,
): Promise<void> {
  await withRedis(async (client) => {
    await client.set(keys.body(jobId, msgIdHash), raw, "EX", ttlSeconds);
  });
}

export async function getEmailBody(
  jobId: string,
  msgIdHash: string,
  refreshTtlSeconds: number = BODY_TTL_S,
): Promise<Buffer | null> {
  return withRedis(async (client) => {
    const key = keys.body(jobId, msgIdHash);
    const raw = await client.getBuffer(key);
    if (raw === null) return null;
    await client.expire(key, refreshTtlSeconds);
    return raw;
  });
}

export async function sAddSeen(
  jobId: string,
  msgIdHash: string,
): Promise<number | null> {
  return withRedis(async (client) => {
    const key = keys.seenSet(jobId);
    const added = await client.sadd(key, msgIdHash);
    await ensureTtl(client, key, JOB_TTL_S);
    return added;
  });
}

export async function sIsMemberSeen(
  jobId: string,
  msgIdHash: string,
): Promise<boolean> {
  const result = await withRedis((client) =>
    client.sismember(keys.seenSet(jobId), msgIdHash),
  );
  return result === 1;
}

export async function sAddActed(
  jobId: string,
  uid: number,
): Promise<number | null> {
  return withRedis(async (client) => {
    const key = keys.actedSet(jobId);
    const added = await client.sadd(key, uid.toString());
    await ensureTtl(client, key, JOB_TTL_S);
    return added;
  });
}

export async function sIsMemberActed(
  jobId: string,
  uid: number,
): Promise<boolean> {
  const result = await withRedis((client) =>
    client.sismember(keys.actedSet(jobId), uid.toString()),
  );
  return result === 1;
}

const CAS_STATUS_LUA = `
local cur = redis.call('HGET', KEYS[1], 'status')
for i = 1, #ARGV - 1 do
  if cur == ARGV[i] then
    redis.call('HSET', KEYS[1], 'status', ARGV[#ARGV])
    return 1
  end
end
return 0
`;

export async function evalCasStatus(
  jobId: string,
  expected: string[],
  next: string,
): Promise<boolean> {
  const result = await withRedis((client) =>
    client.eval(
      CAS_STATUS_LUA,
      1,
      keys.job(jobId),
      ...expected,
      next,
    ) as Promise<number>,
  );
  return result === 1;
}

const CLAIM_RUNNER_LUA = `
local key = KEYS[1]
local runner = ARGV[1]
local now = tonumber(ARGV[2])
local graceMs = tonumber(ARGV[3])
local cur = redis.call('HGET', key, 'runner_id')
local heartbeat = tonumber(redis.call('HGET', key, 'runner_heartbeat') or '0')
local status = redis.call('HGET', key, 'status')
-- Terminal-but-resumable states have no live runner; let the next runner claim freely.
if status == 'failed' or status == 'pending' or cur == false or cur == '' or cur == runner or (now - heartbeat > graceMs) then
  redis.call('HSET', key, 'runner_id', runner, 'runner_heartbeat', tostring(now))
  return 1
end
return 0
`;

export async function evalClaimRunner(
  jobId: string,
  runnerId: string,
  graceMs: number,
): Promise<boolean> {
  const result = await withRedis((client) =>
    client.eval(
      CLAIM_RUNNER_LUA,
      1,
      keys.job(jobId),
      runnerId,
      Date.now().toString(),
      graceMs.toString(),
    ) as Promise<number>,
  );
  return result === 1;
}

export async function heartbeatRunner(
  jobId: string,
  runnerId: string,
): Promise<void> {
  await withRedis(async (client) => {
    const cur = await client.hget(keys.job(jobId), "runner_id");
    if (cur === runnerId) {
      await client.hset(
        keys.job(jobId),
        "runner_heartbeat",
        Date.now().toString(),
      );
    }
  });
}
