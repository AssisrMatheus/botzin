// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `ScaleControlExample` (`ScaleControlExample.test.tsx`), framed as the game frames it:
// the messages of a locale, then `GameRoot`.
import { localeMessages } from '@botzin/ui-testing/messages';

import { MessagesContext, type UiMessages } from '../lib/messages.ts';
import { GameRoot } from '../root/GameRoot.tsx';
import { ScaleControlExample } from './ScaleControlExample.tsx';

export default {
  /** In English, inside the game frame. */
  en: () => (
    <MessagesContext value={localeMessages('en') as unknown as UiMessages}>
      <GameRoot>
        <ScaleControlExample />
      </GameRoot>
    </MessagesContext>
  ),
  /** In Brazilian Portuguese at the top of its range, with a tween duration. */
  'pt-BR': () => (
    <MessagesContext value={localeMessages('pt-BR') as unknown as UiMessages}>
      <GameRoot>
        <ScaleControlExample defaultValue={2} duration={200} />
      </GameRoot>
    </MessagesContext>
  ),
  /** Without messages: each string shows its key. */
  unprovided: () => (
    <GameRoot>
      <ScaleControlExample defaultValue={0.5} />
    </GameRoot>
  )
};
