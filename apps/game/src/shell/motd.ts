// spec: docs/specs/ui/hud.md#motdarea
import { createContext, createSignal } from 'solid-js';

import { pushBroadcast } from './match-hud/hud-rules.ts';

/** One page's bulletin, starting from optional initial lines until broadcasts arrive. */
export function createMotd(
  override?: () => string | undefined,
  initial: readonly string[] = []
) {
  const [lines, setLines] = createSignal<readonly string[]>(initial);
  return {
    /** Retains the latest server lines in arrival order. */
    append: (text: string) =>
      setLines((previous) => pushBroadcast(previous, text)),
    /** Shows connection status while the bulletin is interrupted. */
    lines: () => {
      const message = override?.();
      return message ? [message] : lines();
    }
  };
}

/** Carries the bulletin across menu and match mounts on a classic game page. */
export const MotdContext = createContext<null | ReturnType<typeof createMotd>>(
  null
);
