// Browser page for the T-050 oracle: the Rust writer runs as WebAssembly in the browser, and the TypeScript reader
// decodes its bytes. The page publishes what it read; the runner compares it with the fixture.
import { loadSnapshotWasm } from '../src/snapshot-wasm.ts';
import {
  contentKeys,
  createSnapshotReader,
  SnapshotError
} from '../src/snapshot.ts';

declare global {
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- augmenting the DOM's Window needs declaration merging
  interface Window {
    botzin?: {
      error?: string;
      length?: number;
      skipped?: unknown;
      snapshot?: unknown;
      state: 'done' | 'error' | 'running';
    };
  }
}

window.botzin = { state: 'running' };

/** Fetches a served text file. */
const text = async (path: string) => (await fetch(path)).text();

/** Encodes the fixture in WebAssembly, reads it back in TypeScript and publishes the results for the runner. */
const run = async () => {
  const api = await loadSnapshotWasm(
    await (await fetch('/botzin_snapshot.wasm')).arrayBuffer()
  );

  if (!('ok' in api)) {
    throw api;
  }

  const content = await text('/content.json');
  const snapshot = await text('/snapshot.json');
  const keys = contentKeys(JSON.parse(content) as never);
  const bytes = api.encodeJson(content, snapshot);
  const skippedBytes = api.encodeJson(content, snapshot, { skipTail: true });

  if (!(bytes instanceof Uint8Array)) {
    throw bytes;
  }

  if (!(skippedBytes instanceof Uint8Array)) {
    throw skippedBytes;
  }

  const reader = createSnapshotReader(keys);
  const read = reader.read(bytes);
  const skipped = reader.read(skippedBytes);

  if (read instanceof SnapshotError) {
    throw read;
  }

  if (skipped instanceof SnapshotError) {
    throw skipped;
  }

  window.botzin = {
    length: bytes.length,
    skipped,
    snapshot: read,
    state: 'done'
  };
};

run().catch((error: unknown) => {
  window.botzin = {
    error: error instanceof Error ? error.message : String(error),
    state: 'error'
  };
});
