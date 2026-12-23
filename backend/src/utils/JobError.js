// An error raised while processing a job. The message is safe to show to the user.
// Set retryable to false for problems that trying again cannot fix.
export class JobError extends Error {
  constructor(message, { retryable = true } = {}) {
    super(message);
    this.name = 'JobError';
    this.retryable = retryable;
  }
}
