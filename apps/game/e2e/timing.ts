// T-162: wall-time accounting for the e2e harness. `phase` times a named step, `record` adds one measured span, and
// `timingReport` prints the phases and the browser commands by total time. Output goes to stdout after the verdict
// lines, so the first line of a suite stays PASS or FAIL.

type Span = { count: number; ms: number };

const phases = new Map<string, Span>();
const commands = new Map<string, Span>();
const SLOW_MS = 1500;
const slow: { detail: string; ms: number; name: string }[] = [];
const startedAt = Date.now();

/** Adds one measured span to a table. */
const add = (table: Map<string, Span>, name: string, ms: number) => {
  const span = table.get(name) ?? { count: 0, ms: 0 };

  span.count += 1;
  span.ms += ms;
  table.set(name, span);
};

/** Times an async step under `name` (a phase: a server start, a build, one group of checks). */
export const phase = async <T>(name: string, step: () => Promise<T>) => {
  const begin = performance.now();

  try {
    return await step();
  } finally {
    add(phases, name, performance.now() - begin);
  }
};

/** Records one browser CLI command (`open`, `eval`, `launch` for a session's first call). */
export const recordCommand = (name: string, ms: number, detail = '') => {
  add(commands, name, ms);

  if (ms >= SLOW_MS) {
    slow.push({
      detail: detail.replaceAll(/\s+/g, ' ').slice(0, 140),
      ms,
      name
    });
  }
};

/** Formats a table, longest first. */
const table = (title: string, spans: Map<string, Span>, limit: number) => {
  const rows = [...spans]
    .toSorted((a, b) => b[1].ms - a[1].ms)
    .slice(0, limit)
    .map(
      ([name, span]) =>
        `  ${(span.ms / 1000).toFixed(1).padStart(8)} s  x${String(span.count).padEnd(5)} ${name}`
    );

  return [title, ...rows].join('\n');
};

/** The timing report: total wall time, phases, browser commands. */
export const timingReport = () =>
  [
    `timing: total ${((Date.now() - startedAt) / 1000).toFixed(1)} s`,
    table('timing: phases (seconds, count)', phases, 40),
    table('timing: browser commands (seconds, count)', commands, 12),
    [
      `timing: slowest commands (>= ${String(SLOW_MS)} ms)`,
      ...slow
        .toSorted((a, b) => b.ms - a.ms)
        .slice(0, 25)
        .map(
          (entry) =>
            `  ${(entry.ms / 1000).toFixed(1).padStart(8)} s  ${entry.name} ${entry.detail}`
        )
    ].join('\n')
  ].join('\n');
