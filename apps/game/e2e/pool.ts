// T-162: runs independent e2e jobs (each its own browser session) a few at a time. A job marked `exclusive` measures
// something real-time (a frame budget, a relay, a memory counter), so it runs alone after the shared ones finish.
import { phase } from './timing.ts';

/** One unit of e2e work. */
export type Job<T> = {
  /** Runs alone, after every shared job, with nothing else on the host. */
  readonly exclusive?: boolean;
  readonly name: string;
  readonly run: () => Promise<T>;
  /** Expected seconds; the longest shared jobs start first so none is left to run alone at the end. */
  readonly weight?: number;
};

/** Default number of sessions at once (`--jobs N` or `BOTZIN_E2E_JOBS` change it). */
export const DEFAULT_JOBS = 3;

/** Reads the concurrency from `--jobs` or the environment. */
export const jobsFromArguments = (argv: string[], fallback = DEFAULT_JOBS) => {
  const index = argv.indexOf('--jobs');
  const value = Number(
    (index > 0 ? argv[index + 1] : undefined) ??
      process.env.BOTZIN_E2E_JOBS ??
      fallback
  );

  return Number.isInteger(value) && value >= 1 ? value : fallback;
};

/**
 * Runs the jobs with at most `concurrency` at once, in the order given, then the exclusive ones one by one. The
 * results come back in the order of `jobs`, whatever order they finished in.
 */
export const runJobs = async <T>(
  jobs: readonly Job<T>[],
  concurrency: number
) => {
  const results: T[] = [];
  /** Runs one job and stores its result at its place. */
  const timed = (job: Job<T>, index: number) =>
    phase(job.name, async () => {
      results[index] = await job.run();
    });
  const shared = jobs
    .flatMap((job, index) => (job.exclusive ? [] : [{ index, job }]))
    .toSorted((a, b) => (b.job.weight ?? 0) - (a.job.weight ?? 0));
  const queue = [...shared];
  /** One lane: takes the next job until the queue is empty. */
  const lane = async () => {
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      await timed(next.job, next.index);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, shared.length) }, lane)
  );

  for (const [index, job] of jobs.entries()) {
    if (job.exclusive) {
      await timed(job, index);
    }
  }

  return results;
};
