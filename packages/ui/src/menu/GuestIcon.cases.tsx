// spec: docs/specs/ui/testing.md#server-rendering
import { GuestIcon } from './GuestIcon.tsx';

export default {
  /** The glyph with an accessible name. */
  initial: () => <GuestIcon label="Guest" class="size-18" />
};
