// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `GameRoot` (`GameRoot.test.tsx`).
import { GameRoot } from './GameRoot.tsx';

export default {
  /** The default root. */
  default: () => <GameRoot>child</GameRoot>,
  /** The modern preset with a class and an id. */
  modern: () => (
    <GameRoot class="absolute" id="hud" preset="modern" theme="original">
      child
    </GameRoot>
  )
};
