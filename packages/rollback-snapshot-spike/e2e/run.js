import { randomUUID } from 'node:crypto';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const session = `t027-${randomUUID()}`;
/** Executes one command without blocking the local server. */
const browser = async (args) => {
  const launch = process.env.BOTZIN_CHROMIUM
    ? ['--executable-path', process.env.BOTZIN_CHROMIUM]
    : [];
  const child = Bun.spawn(
    ['agent-browser', '--session', session, ...launch, ...args],
    { stdout: 'pipe', stderr: 'pipe' }
  );
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text()
  ]);
  if (code !== 0)
    throw new Error(`agent-browser ${args[0]}: ${stderr} ${stdout}`);
  return stdout;
};
/** Reads a JSON-serializable page expression. */
const evaluate = async (expression) =>
  JSON.parse(await browser(['eval', '--json', expression])).data.result;
// Serve a private copy of dist/ so a concurrent rebuild cannot swap the module mid-measurement.
const served = mkdtempSync(join(tmpdir(), 'botzin-t027-'));
cpSync(fileURLToPath(new URL('../dist/', import.meta.url)), served, {
  recursive: true
});
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(req) {
    const p = new URL(req.url).pathname;
    // Cross-origin isolation gives performance.now() a 5 us resolution instead of 100 us.
    const isolation = {
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-embedder-policy': 'require-corp'
    };
    if (p === '/favicon.ico') return new Response(null, { status: 204 });
    if (p === '/')
      return new Response('<script type="module" src="/page.js"></script>', {
        headers: { 'content-type': 'text/html', ...isolation }
      });
    const file =
      p === '/page.js'
        ? new URL('page.js', import.meta.url)
        : Bun.pathToFileURL(join(served, p.slice(1)));
    return new Response(Bun.file(file), {
      headers: {
        'content-type': p.endsWith('.wasm')
          ? 'application/wasm'
          : 'text/javascript',
        ...isolation
      }
    });
  }
});
try {
  const mib = 1048576;
  const runs = Number(process.env.BOTZIN_RUNS ?? 7);
  const sweepRuns = Number(process.env.BOTZIN_SWEEP_RUNS ?? 3);
  const main = [
    'full-copy-js',
    'used-heap-js-ring',
    'in-wasm-ring',
    'dirty-block-undo'
  ].map((name) => ({ name, mb: 8, stride: 1, runs }));
  const sweep = [
    ...[1, 2, 4, 16, 32].map((mb) => ({ name: 'in-wasm-ring', mb, stride: 1 })),
    ...[1, 4].map((mb) => ({ name: 'used-heap-js-ring', mb, stride: 1 })),
    ...[8, 64].map((stride) => ({ name: 'dirty-block-undo', mb: 8, stride })),
    { name: 'in-wasm-ring', mb: 8, stride: 8 }
  ].map((e) => ({ ...e, runs: sweepRuns }));
  const plan = encodeURIComponent(JSON.stringify([...main, ...sweep]));
  await browser(['open', `http://127.0.0.1:${server.port}/?plan=${plan}`]);
  await browser([
    'wait',
    '--fn',
    "window.result !== 'running' && window.result !== undefined",
    '--timeout',
    '1800000'
  ]);
  const result = await evaluate('window.result');
  if (typeof result !== 'string' || result.startsWith('ERROR'))
    throw Error(String(result));
  const out = JSON.parse(result);
  const rank = (values, q) => {
    const a = [...values].sort((x, y) => x - y);
    return a[Math.max(0, Math.ceil(a.length * q) - 1)];
  };
  const fmt = (n) => (n < 10 ? n.toFixed(3) : n.toFixed(2));
  const stats = (values) =>
    [rank(values, 0.5), rank(values, 0.95), Math.max(...values)]
      .map(fmt)
      .join('/');
  const summarise = (e) => {
    const all = (key) => e.results.flatMap((r) => r[key]);
    const save = all('saves');
    const rollback = all('rollbacks');
    const perRun = (key) => e.results.map((r) => rank(r[key], 0.95));
    return {
      e,
      save,
      rollback,
      p95Save: rank(save, 0.95),
      p95Rollback: rank(rollback, 0.95),
      line: `${e.name} state=${e.mb}MiB stride=${e.stride}: snapshot bytes=${e.results[0].bytes}, save ms p50/p95/max=${stats(save)}, tick ms p50/p95/max=${stats(all('ticks'))}, full-depth rollback ms p50/p95/max=${stats(rollback)}; per-run p95 save ${fmt(Math.min(...perRun('saves')))}-${fmt(Math.max(...perRun('saves')))}, rollback ${fmt(Math.min(...perRun('rollbacks')))}-${fmt(Math.max(...perRun('rollbacks')))}; ${e.results.length} runs x ${1000} matching replays (${save.length} saves, ${rollback.length} full-depth rollbacks)`
    };
  };
  console.log(
    `Chromium ${await evaluate('navigator.userAgent')}; crossOriginIsolated=${out.isolated}; timer resolution=${(out.resolutionMs * 1000).toFixed(1)} us; logical cores=${out.cores}`
  );
  const summaries = out.experiments.map(summarise);
  const mainSummaries = summaries.slice(0, 4);
  const verdictPass = [];
  for (const m of mainSummaries) {
    const pass = m.p95Save <= 1 && m.p95Rollback <= 16;
    if (pass && m.e.complete) verdictPass.push(m.e.name);
    console.log(
      `${pass ? 'PASS' : 'FAIL'} T-027 ${m.e.complete ? 'complete' : 'barrier-dependent'} ${m.line}`
    );
  }
  for (const m of summaries.slice(4))
    console.log(
      `INFO T-027 sweep ${m.e.complete ? 'complete' : 'barrier-dependent'} ${m.line}`
    );
  const ok = verdictPass.length > 0;
  console.log(
    `${ok ? 'PASS' : 'FAIL'} T-027 verdict: gate B (save p95 <= 1 ms, full-depth rollback p95 <= 16 ms) ${ok ? `met by complete strategies: ${verdictPass.join(', ')}` : 'met by no complete strategy'}; 8 MiB synthetic state; ${mainSummaries.length} strategies; barrier-dependent strategies do not count toward the verdict`
  );
  if (!ok) process.exitCode = 1;
} catch (error) {
  console.error(`FAIL T-027: browser oracle failed: ${String(error)}`);
  process.exitCode = 1;
} finally {
  await browser(['close']);
  server.stop();
  rmSync(served, { recursive: true, force: true });
}
