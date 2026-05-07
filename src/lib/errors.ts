export class MissingConfigError extends Error {
  constructor(module: string) {
    super(`${module} is not configured — check environment variables`);
    this.name = "MissingConfigError";
  }
}

export class JobNotFoundError extends Error {
  constructor(id: string) {
    super(`job ${id} not found`);
    this.name = "JobNotFoundError";
  }
}

export class JobExpiredError extends Error {
  constructor(id: string) {
    super(`job ${id} expired`);
    this.name = "JobExpiredError";
  }
}

export class InvalidFilterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidFilterError";
  }
}
