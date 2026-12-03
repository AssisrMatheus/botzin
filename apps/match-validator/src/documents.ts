import { decode } from '@botzin/codec/msgpack';

import type { Documents } from './resimulator.ts';

/**
 * The derived documents a replay names, fetched by hash from the static assets (INV-NET-010: derived data only, never an
 * original or converted file). `sim-derive stage` writes the layout: `<kind>/<sourceSha256>.json` is the manifest entry
 * `{ sourceSha256, sha256 }` for the hash a replay names, and `blobs/<sha256>` the derived bytes. The validator checks
 * each document against its entry again (`CorruptDocument`).
 */
// spec: docs/specs/networking/match-validator.md#documents
// INV-NET-010

/** Transport for the hash-addressed validation documents on the content server. */
export type DocumentFetch = (request: Request) => Promise<Response>;

/** The hashes a replay names: its sim build and its three documents. */
export type ReplayBuild = {
  content: string;
  shapes: string;
  sim: string;
  terrain: string;
};

/** A document hash: 64 lower-case hex characters. */
const HASH = /^[0-9a-f]{64}$/u;

/** The `header.build` hashes of a replay, or `null` when it does not carry them. */
export const replayBuild = (replay: Uint8Array): null | ReplayBuild => {
  const decoded = decode(replay);
  if (decoded instanceof Error) return null;
  const build = (decoded.value as null | { header?: { build?: unknown } })
    ?.header?.build as null | Record<string, unknown> | undefined;
  if (!build) return null;
  const { content, shapes, sim, terrain } = build;
  return typeof sim === 'string' &&
    [content, terrain, shapes].every(
      (hash) => typeof hash === 'string' && HASH.test(hash)
    )
    ? {
        content: content as string,
        shapes: shapes as string,
        sim,
        terrain: terrain as string
      }
    : null;
};

/** A failure to reach the assets: transient, so the validator tries again later. */
export class DocumentsUnavailableError extends Error {
  readonly code = 'documents-unavailable' as const;
  readonly name = 'DocumentsUnavailableError';
}

/** Converts a failed transport operation into a retryable alarm error. */
const unavailable = (cause: unknown): never => {
  throw new DocumentsUnavailableError('Asset transport interrupted', { cause });
};

/** Fetches one asset path, or throws `DocumentsUnavailableError`. */
const get = async (root: URL, request: DocumentFetch, path: string) => {
  const response = await request(new Request(new URL(path, root))).catch(
    unavailable
  );
  if (!response.ok)
    throw new DocumentsUnavailableError(`${path}: ${String(response.status)}`);
  return new Uint8Array(await response.arrayBuffer().catch(unavailable));
};

/**
 * The manifest and documents for `build`. A document the assets do not hold (404) leaves that kind empty with an entry
 * the replay cannot match, so the validator answers `UnknownDocument`; any other failure throws
 * `DocumentsUnavailableError`.
 */
export const fetchDocuments = async (
  root: URL,
  build: ReplayBuild,
  request: DocumentFetch = fetch
): Promise<Documents> => {
  const kinds = ['content', 'terrain', 'shapes'] as const;
  const entries: Record<string, { sha256: string; sourceSha256: string }> = {};
  const bytes: Record<string, Uint8Array> = {};
  for (const kind of kinds) {
    const response = await request(
      new Request(new URL(`${kind}/${build[kind]}.json`, root))
    ).catch(unavailable);
    if (response.status === 404) {
      entries[kind] = { sha256: '0'.repeat(64), sourceSha256: '0'.repeat(64) };
      bytes[kind] = new Uint8Array(0);
      continue;
    }
    if (!response.ok)
      throw new DocumentsUnavailableError(
        `${kind}: ${String(response.status)}`
      );
    const entry = JSON.parse(await response.text().catch(unavailable)) as {
      sha256?: unknown;
      sourceSha256?: unknown;
    };
    if (
      typeof entry.sha256 !== 'string' ||
      !HASH.test(entry.sha256) ||
      entry.sourceSha256 !== build[kind]
    )
      throw new DocumentsUnavailableError(`${kind}: bad manifest entry`);
    entries[kind] = { sha256: entry.sha256, sourceSha256: build[kind] };
    bytes[kind] = await get(root, request, `blobs/${entry.sha256}`);
  }
  return {
    content: bytes.content ?? new Uint8Array(0),
    manifest: new TextEncoder().encode(
      JSON.stringify({
        content: entries.content,
        format: 'botzin-sim-docs',
        shapes: entries.shapes,
        terrain: entries.terrain,
        version: 1
      })
    ),
    shapes: bytes.shapes ?? new Uint8Array(0),
    terrain: bytes.terrain ?? new Uint8Array(0)
  };
};
