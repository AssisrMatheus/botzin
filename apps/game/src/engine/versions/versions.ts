// The sim, client and assets versions as one value type, and the error a scene's `resolve` returns when its input names
// another client or assets version than this page's. T-366 adds parsing, compatibility and release files beside it.

/** The three versions a scene runs; built once at boot and frozen. `dev` in a development build. */
// spec: docs/specs/release/versions.md#carrying-the-versions
export type Versions = {
  /** The assets this build pins; never changes without a reload. */
  readonly assets: string;
  /** This page's build; never changes without a reload. */
  readonly client: string;
  /** The sim the scene runs, or null for a scene with no sim. */
  readonly sim: null | string;
};

/**
 * Returned by a scene's `resolve` when the input's `client` or `assets` differ from the engine's. The scene manager
 * answers it with a reload into the required client, never with an error screen.
 */
// spec: docs/specs/game/engine/scene-management.md#versions-on-every-transition
export class VersionMismatchError extends Error {
  override name = 'VersionMismatchError';

  /** The versions the input requires. */
  readonly required: Versions;

  /** Builds the error from the versions the input requires and the engine's own. */
  constructor(required: Versions, engine: Pick<Versions, 'assets' | 'client'>) {
    super(
      `input needs client ${required.client} and assets ${required.assets}; this page runs client ${engine.client} and assets ${engine.assets}`
    );
    this.required = required;
  }
}
