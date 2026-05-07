export type JobStatus =
  | "pending"
  | "running"
  | "done"
  | "failed"
  | "expired";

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

export interface CreateJobInput {
  filter: Filter;
  action: Action;
  mailbox?: string;
  max_emails?: number;
  consumer_id?: string;
  wait_ms?: number;
}

export interface JobRecord {
  id: string;
  consumer_id?: string;
  status: JobStatus;
  action: Action;
  filter: Filter;
  mailbox: string;
  max_emails?: number;
  created_at: number;
  started_at?: number;
  finished_at?: number;
  email_count: number;
  error_count: number;
  action_error_count: number;
  last_error?: string;
  runner_id?: string;
  runner_heartbeat?: number;
}

export interface EmailMetadata {
  message_id: string;
  msg_id_hash: string;
  uid: number;
  internal_date?: string;
  from_addr?: string;
  to_addr?: string;
  subject?: string;
  size: number;
  fetch_status: "ok" | "failed";
  fetch_error?: string;
  action_committed: boolean;
  action_error?: string;
}
