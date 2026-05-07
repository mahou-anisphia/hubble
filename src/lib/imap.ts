import { ImapFlow } from "imapflow";
import { config } from "../config";
import { systemLogger } from "../logger";
import { MissingConfigError, InvalidFilterError } from "./errors";

export type Action = "trash" | "mark_read" | "keep";

export interface Filter {
  from?: string;
  to?: string;
  subject?: string;
  unread_only?: boolean;
  since?: string;
  before?: string;
  gmail_query?: string;
}

export interface FetchedEmail {
  uid: number;
  source: Buffer;
  envelope: {
    messageId?: string;
    from?: { name?: string; address?: string }[];
    to?: { name?: string; address?: string }[];
    subject?: string;
    date?: Date;
  };
  flags: Set<string>;
  size: number;
  internalDate?: Date;
}

let trashFolderCache: string | null = null;

export async function connectImap(): Promise<ImapFlow> {
  const c = config.email.imap;
  if (!c.host || !c.port || !c.user || !c.pass) {
    throw new MissingConfigError(
      "Email IMAP (EMAIL_IMAP_HOST / EMAIL_IMAP_PORT / EMAIL_IMAP_USER / EMAIL_IMAP_PASS)",
    );
  }
  const client = new ImapFlow({
    host: c.host,
    port: Number.parseInt(c.port, 10),
    secure: true,
    auth: { user: c.user, pass: c.pass },
    logger: false,
  });
  await client.connect();
  return client;
}

async function discoverTrashFolder(client: ImapFlow): Promise<string> {
  if (trashFolderCache) return trashFolderCache;
  try {
    const folders = await client.list();
    const TRASH_FLAG = String.raw`\Trash`;
    const trash = folders.find((f) =>
      Array.isArray(f.specialUse)
        ? f.specialUse.includes(TRASH_FLAG)
        : f.specialUse === TRASH_FLAG,
    );
    trashFolderCache = trash?.path ?? "[Gmail]/Trash";
  } catch {
    trashFolderCache = "[Gmail]/Trash";
  }
  return trashFolderCache;
}

export async function searchUids(
  client: ImapFlow,
  filter: Filter,
): Promise<number[]> {
  const criteria: Record<string, unknown> = {};
  if (filter.from) criteria.from = filter.from;
  if (filter.to) criteria.to = filter.to;
  if (filter.subject) criteria.subject = filter.subject;
  if (filter.unread_only) criteria.seen = false;
  if (filter.since) criteria.since = new Date(filter.since);
  if (filter.before) criteria.before = new Date(filter.before);
  if (filter.gmail_query) {
    if (!client.capabilities?.has("X-GM-EXT-1")) {
      throw new InvalidFilterError(
        "gmail_query supplied but server does not advertise X-GM-EXT-1",
      );
    }
    criteria.gmailRaw = filter.gmail_query;
  }
  const uids = await client.search(criteria, { uid: true });
  return Array.isArray(uids) ? uids : [];
}

export async function fetchOne(
  client: ImapFlow,
  uid: number,
): Promise<FetchedEmail> {
  const msg = await client.fetchOne(
    uid.toString(),
    { source: true, envelope: true, flags: true, size: true, internalDate: true },
    { uid: true },
  );
  if (!msg) {
    throw new Error(`UID ${uid} not found in mailbox`);
  }
  if (!msg.source) {
    throw new Error(`UID ${uid} returned no source body`);
  }
  const source = Buffer.isBuffer(msg.source)
    ? msg.source
    : Buffer.from(msg.source as Uint8Array);
  let internalDate: Date | undefined;
  if (msg.internalDate instanceof Date) {
    internalDate = msg.internalDate;
  } else if (msg.internalDate) {
    internalDate = new Date(msg.internalDate as string | number);
  }
  return {
    uid,
    source,
    envelope: (msg.envelope ?? {}) as FetchedEmail["envelope"],
    flags: msg.flags ? new Set(msg.flags) : new Set<string>(),
    size: msg.size ?? source.length,
    internalDate,
  };
}

export async function applyAction(
  client: ImapFlow,
  uid: number,
  action: Action,
): Promise<void> {
  if (action === "keep") return;
  if (action === "mark_read") {
    await client.messageFlagsAdd(uid.toString(), [String.raw`\Seen`], {
      uid: true,
    });
    return;
  }
  if (action === "trash") {
    const trash = await discoverTrashFolder(client);
    await client.messageMove(uid.toString(), trash, { uid: true });
  }
}

export async function pingImap(): Promise<boolean> {
  try {
    const client = await connectImap();
    try {
      return client.authenticated === true;
    } finally {
      await client.logout().catch(() => {});
    }
  } catch (err) {
    if (err instanceof MissingConfigError) return false;
    systemLogger.error({ error: (err as Error).message }, "pingImap failed");
    return false;
  }
}
