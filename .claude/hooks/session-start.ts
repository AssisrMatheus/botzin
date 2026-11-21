// SessionStart: tells the agent, in a few lines added to its context, what the hooks already do for it (so it does not
// repeat their work or wrap commands by hand) and what is left over on the host: orphaned dev servers, running jobs
// and the slice's memory use. Linux reads only; other platforms get the first lines.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const lines = [
  'For T3 Code delegation, use live provider eligibility, the picker and task-based model selection in AGENTS.md "T3 Code delegation".',
  'Hooks in this repository (.claude/hooks/, AGENTS.md "Jobs"):',
  '- Every edit is formatted at once (Prettier, rustfmt). Linting, typecheck and tests of what you edited run when you mark a task completed and when you stop; a failure comes back to you. Do not run those checks yourself at the end.',
  '- Heavy commands (cargo, e2e harnesses, pnpm and turbo suites, bun test, servers, Proton) are moved into botzin.slice with a time limit; any failure exits 2 with a one-line reason. Run them plainly: no systemd-run, no flock for memory, no waiting loops.',
  '- Commands are rewritten to rtk\'s compact output and searches get pointers to the code graph (`graphify query "<question>"`, or the graphify MCP tools) when those tools are installed; run commands plainly (AGENTS.md "Token tools").'
];

if (process.platform === 'linux') {
  const table = spawnSync('ps', ['-eo', 'pid=,ppid=,comm=,args='], {
    encoding: 'utf8'
  }).stdout;
  const rows = table
    .split('\n')
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line))
    .filter((match) => match !== null);
  const byPid = new Map(rows.map((match) => [match[1], match]));
  /** The command name of a pid's parent. */
  const parentCommand = (pid: string | undefined) =>
    byPid.get(byPid.get(pid ?? '')?.[2] ?? '')?.[3];
  // An orphan: its parent (`bun run dev`, or the server itself) now hangs off `systemd --user`.
  const orphans = rows.filter(
    (match) =>
      match[4]?.includes('astro.mjs dev') === true &&
      (parentCommand(match[1]) === 'systemd' ||
        parentCommand(match[2]) === 'systemd')
  );
  const uid = String(process.getuid?.() ?? 0);
  const slice = `/sys/fs/cgroup/user.slice/user-${uid}.slice/user@${uid}.service/botzin.slice`;
  const jobs = spawnSync(
    'systemctl',
    ['--user', 'list-units', '--no-legend', '--plain', 'bz-*'],
    { encoding: 'utf8' }
  ).stdout.trim();

  if (orphans.length > 0) {
    lines.push(
      `- ${String(orphans.length)} orphaned \`astro dev\` server(s), left by killed runs: pids ${orphans.map((match) => match[1]).join(' ')}. Stop them unless one is yours.`
    );
  }
  if (existsSync(`${slice}/memory.current`)) {
    const gigabytes =
      Number(readFileSync(`${slice}/memory.current`, 'utf8')) / 2 ** 30;
    lines.push(
      `- botzin.slice now uses ${gigabytes.toFixed(1)} GB of 22 GB; running jobs: ${jobs === '' ? 'none' : String(jobs.split('\n').length)}.`
    );
  }
}

process.stdout.write(`${lines.join('\n')}\n`);
