// spec: docs/specs/ui/classic-menu.md#local-player-profiles
import type { ClassicMenuController } from '@botzin/classic-menu/classic-menu-wasm';

import {
  readPlayerValue,
  writePlayerValue
} from '../../classic-network/profile-storage.ts';

/** Restores the Rust-owned inventory and returns the commit used by successful menu actions. */
export function bindLocalAvatar(controller: ClassicMenuController) {
  let previous = readPlayerValue('avatar');
  let rejected = previous !== null && !controller.importProfile(previous);
  /** Keep an unrecognized save recoverable before replacing it with the current format. */
  const save = () => {
    if (rejected && previous !== null) {
      if (!writePlayerValue('avatar.recovery', previous)) return;
      rejected = false;
    }
    const current = controller.exportProfile();
    if (current !== previous && writePlayerValue('avatar', current))
      previous = current;
  };
  save();
  return save;
}
