// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `Trough` (`Trough.test.tsx`).
import { Trough } from './Trough.tsx';

export default {
  /** The trough with content. */
  default: () => <Trough>chat</Trough>,
  /** A caller class and every variant set. */
  variants: () => <Trough class="w-100" preset="classic" theme="original" />
};
