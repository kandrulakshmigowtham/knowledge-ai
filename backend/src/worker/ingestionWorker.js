import { AppError } from '../utils/AppError.js';
import { JobError } from '../utils/JobError.js';

const GENERIC_FAILURE_MESSAGE = 'Processing failed. Please try again later.';
const RECOVERY_CHECK_INTERVAL_MS = 30000;
const MAX_DATABASE_BACKOFF_MS = 30000;

// Wait before retry number `attempt` (1, 2, 3...): base, 2x base, 4x base...
export function retryDelaySeconds(attempt, baseSeconds) {
  return baseSeconds * 2 ** (attempt - 1);
}

// How long to pause polling after `failures` database errors in a row: the poll interval,
// doubled for every further failure, up to 30 seconds. Stops a database outage (or a missing
// table) from filling the log with one error per second.
export function databaseBackoffMs(failures, pollIntervalMs) {
  if (failures <= 0) return 0;
  return Math.min(pollIntervalMs * 2 ** failures, MAX_DATABASE_BACKOFF_MS);
}

// What the user sees. Only messages we wrote on purpose are shown; anything else
// (database errors, bugs) becomes a generic sentence and stays in the logs.
function toUserMessage(err) {
  if (err instanceof JobError || err instanceof AppError) return err.message;
  return GENERIC_FAILURE_MESSAGE;
}

function toInternalError(err) {
  return String(err?.stack ?? err?.message ?? err).slice(0, 1000);
}

// Background worker: polls the job table, runs one job at a time, retries failures with a
// growing delay, and recovers jobs left 'processing' by a worker that stopped.
// Everything it needs is passed in, so tests can run it with fakes and no timers.
export function createIngestionWorker({ jobs, processItem, logger, settings }) {
  const { pollIntervalMs, retryBaseSeconds, lockTimeoutSeconds } = settings;

  let timer = null;
  let started = false;
  let stopRequested = false;
  let running = false;
  let currentRun = Promise.resolve();
  let lastRecoveryAt = 0;
  let claimFailures = 0;
  let pausedUntil = 0;

  async function runJob(job) {
    const log = logger.child({ jobId: job.id, itemId: job.itemId, attempt: job.attempts });
    log.info('Processing started');

    let failure = null;
    try {
      await processItem(job.itemId);
    } catch (err) {
      failure = err;
    }

    if (!failure) {
      await jobs.completeJob(job);
      log.info('Processing completed');
      return;
    }

    const retryable = !(failure instanceof JobError) || failure.retryable;
    const hasAttemptsLeft = job.attempts < job.maxAttempts;
    const userMessage = toUserMessage(failure);
    const internalError = toInternalError(failure);

    if (retryable && hasAttemptsLeft) {
      const delaySeconds = retryDelaySeconds(job.attempts, retryBaseSeconds);
      log.warn({ err: failure, delaySeconds }, 'Processing failed, will retry');
      await jobs.rescheduleJob(job, { delaySeconds, userMessage, internalError });
    } else {
      log.error({ err: failure }, 'Processing failed permanently');
      await jobs.failJob(job, { userMessage, internalError });
    }
  }

  // Processes every job that is due, one after another. Returns how many were handled.
  async function runOnce() {
    let handled = 0;

    while (!stopRequested) {
      let job;
      try {
        job = await jobs.claimNextJob();
      } catch (err) {
        claimFailures += 1;
        const pauseMs = databaseBackoffMs(claimFailures, pollIntervalMs);
        pausedUntil = Date.now() + pauseMs;
        logger.error({ err, consecutiveFailures: claimFailures, retryInMs: pauseMs }, 'Could not claim the next job');
        break;
      }
      if (claimFailures > 0) {
        logger.info({ failedAttempts: claimFailures }, 'Database reachable again, job polling resumed');
        claimFailures = 0;
        pausedUntil = 0;
      }
      if (!job) break;

      try {
        await runJob(job);
      } catch (err) {
        // The database failed while recording the outcome. The job stays 'processing' and
        // will be picked up again by stale-job recovery.
        logger.error({ err, jobId: job.id }, 'Could not record the result of a job');
      }
      handled += 1;
    }
    return handled;
  }

  async function recover(olderThanSeconds) {
    lastRecoveryAt = Date.now();
    try {
      const count = await jobs.recoverStaleJobs({ olderThanSeconds });
      if (count > 0) logger.warn({ count }, 'Recovered jobs left over from a stopped worker');
    } catch (err) {
      logger.error({ err }, 'Could not recover stale jobs');
    }
  }

  function tick() {
    // One run at a time: skip this tick if the previous one (a long job) is still going.
    if (running || stopRequested) return;
    if (Date.now() < pausedUntil) return; // backing off after database errors
    running = true;

    currentRun = (async () => {
      try {
        if (Date.now() - lastRecoveryAt >= RECOVERY_CHECK_INTERVAL_MS) {
          await recover(lockTimeoutSeconds);
        }
        await runOnce();
      } catch (err) {
        logger.error({ err }, 'Worker run failed');
      } finally {
        running = false;
      }
    })();
  }

  return {
    runOnce,

    async start() {
      if (started) return;
      started = true;
      stopRequested = false;
      claimFailures = 0;
      pausedUntil = 0;
      // This process is the only worker, so anything still 'processing' at startup is left
      // over from the previous run and can be recovered straight away.
      await recover(0);
      timer = setInterval(tick, pollIntervalMs);
      tick();
      logger.info({ pollIntervalMs }, 'Ingestion worker started');
    },

    // Stops polling and waits for the job in progress to finish.
    async stop() {
      stopRequested = true;
      started = false;
      if (timer) clearInterval(timer);
      timer = null;
      await currentRun;
      logger.info('Ingestion worker stopped');
    },
  };
}
