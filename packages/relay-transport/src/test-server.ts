import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The repository root, three levels above this file. */
const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const BOOT_TIMEOUT_MS = 30_000;
const EXECUTABLE =
  process.platform === 'win32' ? 'botzin-relay.exe' : 'botzin-relay';

/** `cargo` may live only in `$CARGO_HOME/bin`, which a shell started before rustup's install does not have on PATH. */
const environment = () => {
  const cargoBin = join(
    process.env.CARGO_HOME ?? join(homedir(), '.cargo'),
    'bin'
  );
  const key =
    Object.keys(process.env).find((name) => name.toUpperCase() === 'PATH') ??
    'PATH';
  const base = process.env[key] ?? '';

  return {
    ...process.env,
    [key]: existsSync(cargoBin) ? `${base}${delimiter}${cargoBin}` : base
  };
};

/** Builds the relay (a no-op when current) and returns the path of its binary. */
export const buildRelay = async () => {
  const build = Bun.spawn(
    ['cargo', 'build', '--locked', '-p', 'botzin-relay'],
    {
      cwd: ROOT,
      env: environment(),
      stderr: 'pipe',
      stdout: 'pipe'
    }
  );
  const [code, err] = await Promise.all([
    build.exited,
    new Response(build.stderr).text()
  ]);

  if (code !== 0) {
    throw new Error(`cargo build -p botzin-relay failed:\n${err.slice(-2000)}`);
  }

  return join(ROOT, 'target', 'debug', EXECUTABLE);
};

/** Starts the relay on a free loopback port and resolves with its `ws://` URL and a way to stop it. */
export const startRelay = async (args: readonly string[] = []) => {
  const binary = await buildRelay();
  const child = Bun.spawn([binary, '--port', '0', ...args], {
    stderr: 'inherit',
    stdout: 'pipe'
  });
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder();
  let text = '';
  const deadline = Date.now() + BOOT_TIMEOUT_MS;

  while (!text.includes('\n') && Date.now() < deadline) {
    const chunk = await reader.read();

    if (chunk.done) {
      break;
    }

    text += decoder.decode(chunk.value);
  }

  const url = /listening (ws:\/\/\S+)/u.exec(text)?.[1];

  if (url === undefined) {
    child.kill();
    throw new Error(`the relay did not report its address: ${text}`);
  }

  return {
    /** Stops the relay process. */
    stop: () => {
      void reader.cancel();
      child.kill();
    },
    url
  };
};
