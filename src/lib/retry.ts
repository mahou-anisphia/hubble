import {
  InvalidFilterError,
  JobNotFoundError,
  JobExpiredError,
  MissingConfigError,
} from "./errors";
import type { Logger } from "../logger";

export interface RetryOptions {
  attempts?: number;
  backoffMs?: number[];
  isRetryable?: (err: unknown) => boolean;
  logger?: Pick<Logger, "warn">;
  label?: string;
}

const DEFAULT_BACKOFF_MS = [100, 500, 2000];

function defaultIsRetryable(err: unknown): boolean {
  if (
    err instanceof InvalidFilterError ||
    err instanceof JobNotFoundError ||
    err instanceof JobExpiredError ||
    err instanceof MissingConfigError
  ) {
    return false;
  }
  return true;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: RetryOptions = {},
): Promise<T> {
  const attempts = opts.attempts ?? 3;
  const backoffMs = opts.backoffMs ?? DEFAULT_BACKOFF_MS;
  const isRetryable = opts.isRetryable ?? defaultIsRetryable;

  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (i === attempts - 1 || !isRetryable(err)) throw err;
      const wait = backoffMs[Math.min(i, backoffMs.length - 1)] ?? 1000;
      opts.logger?.warn("retry attempt failed", {
        label: opts.label,
        attempt: i + 1,
        nextWaitMs: wait,
        error: (err as Error).message,
      });
      await sleep(wait);
    }
  }
  throw lastErr;
}
