import { describe, it, expect, vi, afterEach } from 'vitest';
import pino from 'pino';
import {
  createIngestionWorker,
  retryDelaySeconds,
  databaseBackoffMs,
} from '../src/worker/ingestionWorker.js';
import { AppError } from '../src/utils/AppError.js';
import { JobError } from '../src/utils/JobError.js';

const job = (attempts = 1, maxAttempts = 3, id = 'job-1') => ({
  id,
  itemId: `item-of-${id}`,
  attempts,
  maxAttempts,
});

function setup({ processItem } = {}) {
  const jobs = {
    claimNextJob: vi.fn(),
    completeJob: vi.fn().mockResolvedValue(undefined),
    rescheduleJob: vi.fn().mockResolvedValue(undefined),
    failJob: vi.fn().mockResolvedValue(undefined),
    recoverStaleJobs: vi.fn().mockResolvedValue(0),
  };
  const process = processItem ?? vi.fn().mockResolvedValue(undefined);
  const worker = createIngestionWorker({
    jobs,
    processItem: process,
    logger: pino({ level: 'silent' }),
    settings: { pollIntervalMs: 20, retryBaseSeconds: 5, lockTimeoutSeconds: 600 },
  });
  return { jobs, process, worker };
}

// claimNextJob returns each given job once, then null.
function queue(jobs, ...list) {
  list.forEach((j) => jobs.claimNextJob.mockResolvedValueOnce(j));
  jobs.claimNextJob.mockResolvedValue(null);
}

describe('retryDelaySeconds', () => {
  it('doubles the wait after every attempt', () => {
    expect([1, 2, 3, 4].map((n) => retryDelaySeconds(n, 5))).toEqual([5, 10, 20, 40]);
  });
});

describe('worker: successful jobs', () => {
  it('processes a job and marks it completed', async () => {
    const { jobs, process, worker } = setup();
    queue(jobs, job());

    const handled = await worker.runOnce();

    expect(handled).toBe(1);
    expect(process).toHaveBeenCalledWith('item-of-job-1');
    expect(jobs.completeJob).toHaveBeenCalledTimes(1);
    expect(jobs.rescheduleJob).not.toHaveBeenCalled();
    expect(jobs.failJob).not.toHaveBeenCalled();
  });

  it('does nothing when there are no jobs', async () => {
    const { jobs, process, worker } = setup();
    queue(jobs);

    expect(await worker.runOnce()).toBe(0);
    expect(process).not.toHaveBeenCalled();
  });

  it('runs jobs one at a time, in order', async () => {
    let active = 0;
    let maxActive = 0;
    const order = [];
    const processItem = vi.fn(async (itemId) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      order.push(itemId);
      active -= 1;
    });
    const { jobs, worker } = setup({ processItem });
    queue(jobs, job(1, 3, 'a'), job(1, 3, 'b'), job(1, 3, 'c'));

    expect(await worker.runOnce()).toBe(3);
    expect(maxActive).toBe(1);
    expect(order).toEqual(['item-of-a', 'item-of-b', 'item-of-c']);
  });
});

describe('worker: failures and retries', () => {
  it('reschedules a failed job with a growing delay', async () => {
    const { jobs, worker } = setup({ processItem: vi.fn().mockRejectedValue(new Error('temporary')) });

    queue(jobs, job(1));
    await worker.runOnce();
    expect(jobs.rescheduleJob).toHaveBeenLastCalledWith(
      expect.objectContaining({ attempts: 1 }),
      expect.objectContaining({ delaySeconds: 5 })
    );

    queue(jobs, job(2));
    await worker.runOnce();
    expect(jobs.rescheduleJob).toHaveBeenLastCalledWith(
      expect.objectContaining({ attempts: 2 }),
      expect.objectContaining({ delaySeconds: 10 })
    );
    expect(jobs.failJob).not.toHaveBeenCalled();
  });

  it('fails the job for good once the last attempt has failed', async () => {
    const { jobs, worker } = setup({ processItem: vi.fn().mockRejectedValue(new Error('still broken')) });
    queue(jobs, job(3, 3));

    await worker.runOnce();

    expect(jobs.failJob).toHaveBeenCalledTimes(1);
    expect(jobs.rescheduleJob).not.toHaveBeenCalled();
  });

  it('does not retry a JobError marked as not retryable', async () => {
    const error = new JobError('The item has no content to process', { retryable: false });
    const { jobs, worker } = setup({ processItem: vi.fn().mockRejectedValue(error) });
    queue(jobs, job(1, 3));

    await worker.runOnce();

    expect(jobs.rescheduleJob).not.toHaveBeenCalled();
    expect(jobs.failJob).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ userMessage: 'The item has no content to process' })
    );
  });

  it('retries a JobError that is retryable by default', async () => {
    const { jobs, worker } = setup({ processItem: vi.fn().mockRejectedValue(new JobError('Model is busy')) });
    queue(jobs, job(1, 3));

    await worker.runOnce();

    expect(jobs.rescheduleJob).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ userMessage: 'Model is busy' })
    );
  });

  it('shows messages from AppError but hides unexpected error details from the user', async () => {
    const secret = new Error('password authentication failed for user "knowledge" at 10.0.0.9');
    const { jobs, worker } = setup({ processItem: vi.fn().mockRejectedValue(secret) });
    queue(jobs, job(3, 3));

    await worker.runOnce();

    const details = jobs.failJob.mock.calls[0][1];
    expect(details.userMessage).toBe('Processing failed. Please try again later.');
    expect(details.userMessage).not.toContain('10.0.0.9');
    expect(details.internalError).toContain('10.0.0.9'); // kept for the logs, never returned by the API

    const appError = new AppError(502, 'FETCH_FAILED', 'The website responded with HTTP 500');
    const second = setup({ processItem: vi.fn().mockRejectedValue(appError) });
    queue(second.jobs, job(3, 3));
    await second.worker.runOnce();
    expect(second.jobs.failJob.mock.calls[0][1].userMessage).toBe('The website responded with HTTP 500');
  });
});

describe('worker: database trouble', () => {
  it('keeps going when recording a result fails', async () => {
    const { jobs, worker } = setup();
    jobs.completeJob.mockRejectedValueOnce(new Error('connection lost')).mockResolvedValue(undefined);
    queue(jobs, job(1, 3, 'a'), job(1, 3, 'b'));

    await expect(worker.runOnce()).resolves.toBe(2);
    expect(jobs.completeJob).toHaveBeenCalledTimes(2);
  });

  it('does not treat a failure to record success as a processing failure', async () => {
    const { jobs, worker } = setup();
    jobs.completeJob.mockRejectedValue(new Error('connection lost'));
    queue(jobs, job(1));

    await worker.runOnce();

    expect(jobs.rescheduleJob).not.toHaveBeenCalled();
    expect(jobs.failJob).not.toHaveBeenCalled();
  });

  it('returns quietly when the next job cannot be claimed', async () => {
    const { jobs, worker } = setup();
    jobs.claimNextJob.mockRejectedValue(new Error('database is down'));

    await expect(worker.runOnce()).resolves.toBe(0);
  });
});

describe('databaseBackoffMs', () => {
  it('is zero when nothing has failed', () => {
    expect(databaseBackoffMs(0, 1000)).toBe(0);
  });

  it('doubles with every consecutive failure', () => {
    expect([1, 2, 3, 4].map((n) => databaseBackoffMs(n, 1000))).toEqual([2000, 4000, 8000, 16000]);
  });

  it('never waits longer than 30 seconds', () => {
    expect(databaseBackoffMs(5, 1000)).toBe(30000);
    expect(databaseBackoffMs(50, 1000)).toBe(30000);
  });
});

describe('worker: backing off while the database is down', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('polls less often while claiming fails, then resumes once it works again', async () => {
    vi.useFakeTimers();
    const { jobs, worker } = setup(); // polls every 20 ms
    jobs.claimNextJob.mockRejectedValue(new Error('database is down'));

    await worker.start();
    await vi.advanceTimersByTimeAsync(120);

    // Without backing off this would be about 7 attempts. Waits are 40 ms, then 80 ms.
    expect(jobs.claimNextJob).toHaveBeenCalledTimes(3);

    jobs.claimNextJob.mockReset();
    jobs.claimNextJob.mockResolvedValueOnce(job(1)).mockResolvedValue(null);
    await vi.advanceTimersByTimeAsync(400);

    expect(jobs.completeJob).toHaveBeenCalledTimes(1);

    // Back to normal speed: polling every 20 ms again.
    const callsBefore = jobs.claimNextJob.mock.calls.length;
    await vi.advanceTimersByTimeAsync(200);
    expect(jobs.claimNextJob.mock.calls.length - callsBefore).toBeGreaterThanOrEqual(8);

    await worker.stop();
  });

  it('does not pause polling when the queue is simply empty', async () => {
    vi.useFakeTimers();
    const { jobs, worker } = setup();
    jobs.claimNextJob.mockResolvedValue(null);

    await worker.start();
    await vi.advanceTimersByTimeAsync(200);

    expect(jobs.claimNextJob.mock.calls.length).toBeGreaterThanOrEqual(9);
    await worker.stop();
  });
});

describe('worker: start and stop', () => {
  it('recovers jobs left over from a previous run as soon as it starts', async () => {
    const { jobs, worker } = setup();
    queue(jobs);

    await worker.start();
    await worker.stop();

    expect(jobs.recoverStaleJobs).toHaveBeenCalledWith({ olderThanSeconds: 0 });
  });

  it('waits for the job in progress before stopping, then claims nothing more', async () => {
    let release;
    const processItem = vi.fn(() => new Promise((resolve) => (release = resolve)));
    const { jobs, worker } = setup({ processItem });
    queue(jobs, job(1, 3, 'slow'), job(1, 3, 'next'));

    await worker.start();
    await vi.waitFor(() => expect(processItem).toHaveBeenCalled());

    let stopped = false;
    const stopping = worker.stop().then(() => {
      stopped = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(stopped).toBe(false); // still waiting for the slow job
    expect(jobs.completeJob).not.toHaveBeenCalled();

    release();
    await stopping;

    expect(jobs.completeJob).toHaveBeenCalledTimes(1);
    expect(processItem).toHaveBeenCalledTimes(1); // the second job was never started
  });
});
