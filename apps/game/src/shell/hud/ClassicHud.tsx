// Container for the Classic HUD: reads the match and the stage size from the bus (T-141), and owns the chat's key
// handling and log (T-176).
import { memo, useEffect, useSyncExternalStore } from 'react';

import type { GameBus } from '../game-bus.ts';

import { classicSame } from '../hud-same.ts';
import { useGameState, useGameStateWhere } from '../use-game-state.ts';
import { chat } from './chat-store.ts';
import { clockSeconds } from './classic-text.ts';
import { GuiText } from './gui-text.tsx';
import { CLOCK_STYLE, PureClassicHud } from './PureClassicHud.tsx';

/** `moveMap.bind(keyboard, u, toggleMessageHud)` and `y`, `teamMessageHud` (`script:base/client/default.bind.cs:605-606`). */
const OPEN_KEYS: Readonly<Record<string, boolean | undefined>> = {
  u: false,
  y: true
};

/** The text of the last clock value read, so a tick that leaves the second alone makes no string. */
const lastClock = { seconds: Number.NaN, text: '' };

/** The turn clock's text for the live values (whole seconds, `clockSeconds`), cached by the second. */
const selectClockText = (live: GameBus['live']) => {
  const seconds = live.clockRunning ? Math.ceil(live.clockMs / 1000) : 0;

  if (seconds !== lastClock.seconds) {
    lastClock.seconds = seconds;
    lastClock.text = clockSeconds(live.clockRunning ? live.clockMs : null);
  }

  return lastClock.text;
};

/** The turn clock: follows the live values on its own, so the clock changing re-renders this control and nothing else (T-331). */
const ClassicClock = memo(({ bus }: { readonly bus: GameBus }) => (
  <GuiText
    {...CLOCK_STYLE}
    text={useSyncExternalStore(bus.subscribeLive, () =>
      selectClockText(bus.live)
    )}
  />
));

/** Mounts the Classic HUD for one bus; skipped while its parent (the dev panel, 4 Hz) re-renders for other reasons. */
export const ClassicHud = memo(({ bus }: { readonly bus: GameBus }) => {
  // The match changes every tick; the HUD renders only when something it draws changes (T-158).
  const match = useGameStateWhere(bus, (state) => state.match, classicSame);
  const height = useGameState(bus, (state) => state.viewport.cssHeight);
  const width = useGameState(bus, (state) => state.viewport.cssWidth);
  const client = useGameState(bus, (state) => state.net?.client ?? 0);
  const localClient = useGameState(bus, (state) => state.net?.client ?? null);
  const log = useSyncExternalStore(chat.subscribe, chat.getState);
  const started = match !== null;
  const names = match?.clients ?? [];
  const localName = names.find(({ id }) => id === client)?.name ?? 'Player';

  // A match starts: `PlayGui::onWake` pushes the chat, and the server's first messages are its first lines.
  useEffect(() => {
    if (!started) {
      chat.clear();

      return;
    }

    chat.seed(
      localName,
      names.filter(({ id }) => id !== client).map(({ name }) => name)
    );
  }, [started]);

  // `u` opens the line for everyone, `y` for the team; while it is open the line's input keeps the keys.
  useEffect(() => {
    /** The key handler: opens the line. */
    const onKey = (event: KeyboardEvent) => {
      const team = OPEN_KEYS[event.key];

      if (
        team === undefined ||
        event.repeat ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        !started
      ) {
        return;
      }

      event.preventDefault();
      chat.open(team);
    };

    window.addEventListener('keydown', onKey);

    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [started]);

  return (
    <PureClassicHud
      chat={{
        lines: log.lines,
        onClose: chat.close,
        /** Sends the typed text under the local client's name. */
        onSend: (typed) => {
          chat.send(typed, localName);
        },
        open: log.open
      }}
      clock={<ClassicClock bus={bus} />}
      localClient={localClient}
      match={match}
      stage={{ height, width }}
    />
  );
});
