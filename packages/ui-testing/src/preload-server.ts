// spec: docs/specs/ui/testing.md#the-shared-setup
// The Bun test preload for server-rendering tests (`bunfig.toml` `[test] preload`, and the child process of
// `checkServerRendering`): Solid compiled for its server build, which Bun's `node` export condition picks, and no DOM
// on the globals, so a component that reaches for `window` or `document` while rendering throws.
import { registerSolid } from './solid-plugin.ts';

registerSolid('ssr');
