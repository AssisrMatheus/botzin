// `watersBefore` allocates nothing per call (T-249 oracle). It runs once per drawn emitter per frame, and its `count`
// helper was a closure made on every call. A spy cannot see a closure, so this measures the allocation itself with the
// GC-trace pattern of `world-fog-alloc.test.ts` (T-244): `translucent-order-alloc-probe.ts` runs 2,000,000 calls in a Node
// subprocess under `--trace-gc` and the test counts the `Scavenge` lines between its markers, for the bare loop (baseline),
// the same walk with the helper at module scope (control), the pre-T-249 shape with the closure (must be seen) and the
// real function.
import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';

const PROBE = fileURLToPath(
  new URL('./translucent-order-alloc-probe.ts', import.meta.url)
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

test('watersBefore allocates no more than a module-scope control, where a per-call closure allocates far more', () => {
  const baseline = scavengesOf('baseline');
  const control = scavengesOf('control');
  const closure = scavengesOf('closure');
  const real = scavengesOf('real');

  process.stdout.write(
    `scavenges over 2e6 calls: baseline ${String(baseline)}, control ${String(control)}, closure ${String(closure)}, real ${String(real)}\n`
  );

  // The test can see a closure: the pre-T-249 shape is far above the control.
  expect(closure).toBeGreaterThan(control * 3 + 10);
  // The real function allocates what the control does, within a small margin, and nothing near the closure's cost.
  expect(real).toBeLessThanOrEqual(control + 10);
  expect(real).toBeLessThan(closure / 3);
});
