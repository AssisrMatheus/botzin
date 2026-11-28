// Whether the derived map packs a release stages were derived from the content this build ships. The browser inputs
// archive (`originals/release/browser-inputs.tar.zst`) is built by hand from `work/sim/dev`, so it can lag the importer:
// on 2026-11-28 it still held packs from before the drone import (no `droneMounts`, repair drones healing 0), and the
// published matches drew no drone and healed nothing while the dev server, which reads the fresh `work/`, looked right.
// Every pack's manifest records the hash of the content file it was derived from (`content.sourceSha256`, `sim-derive`),
// so a pack is current exactly when that hash is the committed content fixture's.

/** Whether `value` is a non-null object. */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/**
 * The derived maps whose pack was not derived from the content this build ships.
 * @param contentSha256 the sha-256 (hex) of `packages/game-schema/fixtures/content.mvp.json`
 * @param manifests each derived map's parsed `manifest.json`, by map name
 * @returns one sentence per stale map, empty when every pack is current
 */
// spec: docs/specs/release/versions.md#static-release-staging
export const staleContentMaps = (
  contentSha256: string,
  manifests: Readonly<Record<string, unknown>>
): string[] =>
  Object.entries(manifests).flatMap(([map, manifest]) => {
    const content = isRecord(manifest) ? manifest.content : undefined;
    const source = isRecord(content) ? content.sourceSha256 : undefined;

    return source === contentSha256
      ? []
      : [
          `${map} was derived from content ${typeof source === 'string' ? source.slice(0, 12) : 'of unknown origin'}, not ${contentSha256.slice(0, 12)}`
        ];
  });
