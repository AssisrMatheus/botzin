// Container for the Classic HUD: reads the match and the stage size from the bus (T-141), and owns the chat's key
// handling and log (T-176).
import {
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onSettled,
  untrack
} from 'solid-js';

import type { GameBus } from '../game-bus.ts';

import { createBusSignal, createBusSignalWhere } from '../bus-signals.ts';
import { classicSame } from '../hud-same.ts';
import { chat } from './chat-store.ts';
import { clockSeconds } from './classic-text.ts';
import { PureClassicHud } from './PureClassicHud.tsx';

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

/**
 * The turn clock's text, following the per-tick live values on its own: the cached string is the same until the second
 * changes, so a tick changes nothing and a new second updates the clock's text alone (T-331).
 */
const createClockText = (bus: GameBus) => {
  const [text, setText] = createSignal(selectClockText(bus.live));

  onCleanup(
    bus.subscribeLive(() => {
      setText(selectClockText(bus.live));
    })
  );

  return text;
};

/** The chat store's state as a signal, for the life of the calling component. */
const createChatLog = () => {
  const [log, setLog] = createSignal(chat.getState());

  onCleanup(
    chat.subscribe(() => {
      setLog(chat.getState());
    })
  );

  return log;
};

/** Mounts the Classic HUD for one bus. */
export const ClassicHud = (props: { readonly bus: GameBus }) => {
  // The bus is created once per mount by `Game` and never replaced.
  const bus = untrack(() => props.bus);
  // The match changes every tick; the HUD's bindings update only when something it draws changes (T-158).
  const match = createBusSignalWhere(bus, (state) => state.match, classicSame);
  const height = createBusSignal(bus, (state) => state.viewport.cssHeight);
  const width = createBusSignal(bus, (state) => state.viewport.cssWidth);
  const client = createBusSignal(bus, (state) => state.net?.client ?? 0);
  const localClient = createBusSignal(
    bus,
    (state) => state.net?.client ?? null
  );
  const clockText = createClockText(bus);
  const log = createChatLog();
  const started = createMemo(() => match() !== null);
  const names = createMemo(() => match()?.clients ?? []);
  const localName = createMemo(
    () => names().find(({ id }) => id === client())?.name ?? 'Player'
  );

  // A match starts: `PlayGui::onWake` pushes the chat, and the server's first messages are its first lines. The names
  // are read when the match starts, not followed.
  createEffect(started, (isStarted) => {
    if (!isStarted) {
      chat.clear();

      return;
    }

    chat.seed(
      localName(),
      names()
        .filter(({ id }) => id !== client())
        .map(({ name }) => name)
    );
  });

  // `u` opens the line for everyone, `y` for the team; while it is open the line's input keeps the keys.
  onSettled(() => {
    /** The key handler: opens the line. */
    const onKey = (event: KeyboardEvent) => {
      const team = OPEN_KEYS[event.key];

      if (
        team === undefined ||
        event.repeat ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        !started()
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
  });

  return (
    <PureClassicHud
      chat={{
        lines: log().lines,
        onClose: chat.close,
        /** Sends the typed text under the local client's name. */
        onSend: (typed) => {
          chat.send(typed, localName());
        },
        open: log().open
      }}
      clockText={clockText()}
      localClient={localClient()}
      match={match()}
      stage={{ height: height(), width: width() }}
    />
  );
};
