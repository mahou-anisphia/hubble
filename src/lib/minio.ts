import { Client } from "minio";
import { config } from "../config";
import { systemLogger } from "../logger";

let minioClient: Client | null = null;
let bucketEnsured = false;

function buildClient(): Client | null {
  const m = config.email.minio;
  if (!m.endpoint || !m.port || !m.accessKey || !m.secretKey) {
    systemLogger.warn(
      "EMAIL_MINIO_* not fully set — email durable storage disabled",
    );
    return null;
  }
  return new Client({
    endPoint: m.endpoint,
    port: Number.parseInt(m.port, 10),
    useSSL: m.useSSL === "true",
    accessKey: m.accessKey,
    secretKey: m.secretKey,
  });
}

async function ensureBucket(client: Client): Promise<void> {
  if (bucketEnsured) return;
  const bucket = config.email.minio.bucket;
  try {
    const exists = await client.bucketExists(bucket);
    if (!exists) {
      await client.makeBucket(bucket, "");
      systemLogger.info({ bucket }, "minio bucket created");
    }
    await client.setBucketLifecycle(bucket, {
      Rule: [
        {
          ID: "expire-30d",
          Status: "Enabled",
          Expiration: { Days: 30 },
          Filter: { Prefix: "" },
        },
      ],
    });
    systemLogger.info({ bucket }, "minio lifecycle ensured (30d expiry)");
  } catch (err) {
    systemLogger.warn(
      { error: (err as Error).message },
      "ensureBucket — non-fatal, continuing",
    );
  } finally {
    bucketEnsured = true;
  }
}

export async function getMinioClient(): Promise<Client | null> {
  if (minioClient) return minioClient;
  const client = buildClient();
  if (!client) return null;
  minioClient = client;
  await ensureBucket(client);
  return minioClient;
}

function objectKey(jobId: string, msgIdHash: string): string {
  return `${jobId}/${msgIdHash}.eml`;
}

export async function putEmailObject(
  jobId: string,
  msgIdHash: string,
  raw: Buffer,
): Promise<boolean> {
  const client = await getMinioClient();
  if (!client) return false;
  const bucket = config.email.minio.bucket;
  try {
    await client.putObject(bucket, objectKey(jobId, msgIdHash), raw, raw.length, {
      "Content-Type": "message/rfc822",
    });
    return true;
  } catch (err) {
    systemLogger.error(
      { error: (err as Error).message, jobId, msgIdHash },
      "putEmailObject failed",
    );
    return false;
  }
}

export async function getEmailObject(
  jobId: string,
  msgIdHash: string,
): Promise<Buffer | null> {
  const client = await getMinioClient();
  if (!client) return null;
  const bucket = config.email.minio.bucket;
  try {
    const stream = await client.getObject(bucket, objectKey(jobId, msgIdHash));
    const chunks: Buffer[] = [];
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } catch (err) {
    const e = err as { code?: string; message?: string };
    if (e.code === "NoSuchKey" || e.code === "NotFound") return null;
    systemLogger.error(
      { error: e.message, jobId, msgIdHash },
      "getEmailObject failed",
    );
    return null;
  }
}

export async function pingMinio(): Promise<boolean> {
  try {
    const client = await getMinioClient();
    if (!client) return false;
    await client.bucketExists(config.email.minio.bucket);
    return true;
  } catch {
    return false;
  }
}
