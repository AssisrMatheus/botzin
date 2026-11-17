// The fog band rebuild allocates nothing (T-244 oracle item 1). A spy on `Array.prototype.push` or the `Float32Array`
// constructor cannot see a closure or a context object, which V8 allocates per call, so this measures the allocation
// itself: `world-fog-alloc-probe.ts` runs 2,000,000 rebuilds in a Node subprocess under `--trace-gc` and the test counts
// the `Scavenge` lines (one young-generation collection per semi-space of allocation, about 1 MB here) between its
// markers. Four loops: the bare one (the baseline), the same algorithm written with no closure (the control), the
// attempt-1 shape with its `put` closure (which must be seen), and the real `buildFogBandsInto`.
import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const PROBE = fileURLToPath(
  new URL('./world-fog-alloc-probe.ts', import.meta.url)
);

/** The scavenges V8 logged between the probe's markers for one loop. */
const scavengesOf = (mode: string) => {
  const run = Bun.spawnSync(['node', '--trace-gc', PROBE, mode], {
    stderr: 'pipe',
    stdout: 'pipe'
  });
  const lines = run.stdout.toString().split('\n');
  const start = lines.indexOf('MARK-START');
  const end = lines.findIndex((line) => line.startsWith('MARK-END'));

  expect(run.exitCode).toBe(0);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);

  return lines.slice(start, end).filter((line) => line.includes('Scavenge'))
    .length;
};

test('buildFogBandsInto allocates no more than a closure-free control, where a per-call closure allocates 7 times more', () => {
  const baseline = scavengesOf('baseline');
  const control = scavengesOf('control');
  const closure = scavengesOf('closure');
  const rebuild = scavengesOf('rebuild');

  // Measured: baseline 15, control 31, closure 214, rebuild 30 (about 8, 16, 112 and 16 B per call).
  process.stdout.write(
    `scavenges over 2e6 rebuilds: baseline ${String(baseline)}, control ${String(control)}, closure ${String(closure)}, rebuild ${String(rebuild)}\n`
  );

  // The test can see a closure: the attempt-1 shape is far above the control.
  expect(closure).toBeGreaterThan(control * 3);
  // The control stays near the baseline (the loop's own boxed heights), so the margin is meaningful.
  expect(control).toBeLessThan(baseline * 4);
  // The real function allocates what the control does, within a small margin, and nothing near the closure's cost.
  expect(rebuild).toBeLessThanOrEqual(control + 10);
  expect(rebuild).toBeLessThan(closure / 3);
});
