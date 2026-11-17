// The readiness value a scene asset scope answers with. A value, never a rejection: a waiter may ask long after the
// load settled, or never ask, and a promise that resolves for every ending cannot become an unhandled rejection.

import type { LoadedBundle } from './bundle-cache.ts';

/** How one bundle's load ended, as the scope reports it. */
// spec: docs/specs/game/engine/asset-loading.md#readiness-outcomes
export type Readiness =
  | { readonly bundle: LoadedBundle; readonly status: 'ready' }
  | { readonly error: Error; readonly status: 'failed' }
  /** The scene is going away; not a fault. */
  | { readonly status: 'aborted' }
  /** The scope was never asked for this name. */
  | { readonly status: 'unplanned' };
