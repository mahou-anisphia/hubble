import { t } from "elysia";

export const FilterSchema = t.Object(
  {
    from: t.Optional(
      t.String({
        description:
          "Sender address substring — IMAP `FROM`. Example: \"linkedin.com\".",
        examples: ["linkedin.com"],
      }),
    ),
    to: t.Optional(
      t.String({
        description: "Recipient address substring — IMAP `TO`.",
      }),
    ),
    subject: t.Optional(
      t.String({
        description: "Subject substring — IMAP `SUBJECT`.",
      }),
    ),
    unread_only: t.Optional(
      t.Boolean({
        description: "If true, restrict to unread messages — IMAP `UNSEEN`.",
      }),
    ),
    since: t.Optional(
      t.String({
        format: "date-time",
        description:
          "ISO datetime lower bound — IMAP `SINCE`. If the entire filter is empty, this defaults to `now − 30d`.",
      }),
    ),
    before: t.Optional(
      t.String({
        format: "date-time",
        description: "ISO datetime upper bound — IMAP `BEFORE`.",
      }),
    ),
    gmail_query: t.Optional(
      t.String({
        description:
          "Gmail web-search syntax via `X-GM-RAW`. Supports labels, `has:attachment`, `newer_than:Nd`, `OR`, etc. AND-combined with the structured fields above.",
        examples: ["label:inbox is:unread newer_than:7d"],
      }),
    ),
  },
  {
    description:
      "Mail filter. All fields are optional and AND-combined. Empty filter ⇒ Hubble auto-fills `since = now − 30d` (the retention window).",
  },
);

export const ActionSchema = t.Union(
  [t.Literal("trash"), t.Literal("mark_read"), t.Literal("keep")],
  {
    description:
      "What Hubble does to matched messages in the source mailbox after fetching: `trash` moves to Trash, `mark_read` sets \\Seen, `keep` leaves them untouched.",
  },
);

export const CreateJobBody = t.Object({
  filter: FilterSchema,
  action: ActionSchema,
  mailbox: t.Optional(
    t.String({
      description: "IMAP mailbox to scan. Defaults to `INBOX`.",
      examples: ["INBOX"],
    }),
  ),
  max_emails: t.Optional(
    t.Integer({
      minimum: 1,
      maximum: 10_000,
      description: "Safety cap on number of messages processed.",
    }),
  ),
  consumer_id: t.Optional(
    t.String({
      description:
        "Free-form caller identifier (no auth in v1). Recorded with the job for observability.",
    }),
  ),
  wait_ms: t.Optional(
    t.Integer({
      minimum: 0,
      maximum: 60_000,
      description:
        "If set, the request waits up to this many milliseconds for the job to finish before returning. If the job completes in time, results come back inline; otherwise the same handle is returned and the job continues.",
    }),
  ),
});

export const JobIdParam = t.Object({ id: t.String() });

export const ResultsQuery = t.Object({
  include_body: t.Optional(t.Boolean()),
});

export const JobResponseSchema = t.Object({
  id: t.String(),
  consumer_id: t.Optional(t.String()),
  status: t.Union([
    t.Literal("pending"),
    t.Literal("running"),
    t.Literal("done"),
    t.Literal("failed"),
    t.Literal("expired"),
  ]),
  action: ActionSchema,
  mailbox: t.String(),
  filter: FilterSchema,
  created_at: t.Number(),
  started_at: t.Optional(t.Number()),
  finished_at: t.Optional(t.Number()),
  email_count: t.Number(),
  error_count: t.Number(),
  action_error_count: t.Number(),
  last_error: t.Optional(t.String()),
});
