// T-281 test fixture: a harness that starts a tracked child, prints its pid and waits (or ends as the arguments say).
import { enterHarness, trackProcess } from './harness-lifecycle.ts';

await enterHarness('fixture', 600);
const child = trackProcess(
  Bun.spawn([process.execPath, '-e', 'setInterval(() => {}, 1000)'], {
    env: process.env,
    stdio: ['ignore', 'ignore', 'ignore']
  })
);

console.log(
  `READY ${String(child.pid)} ${process.env.BOTZIN_IN_SLICE ?? 'bare'} ${await Bun.file(
    '/proc/self/cgroup'
  )
    .text()
    .catch(() => '')
    .then((text) => text.trim().replaceAll('\n', ';'))}`
);

if (process.argv.includes('--throw')) throw new Error('fixture failure');

await Bun.sleep(600_000);
