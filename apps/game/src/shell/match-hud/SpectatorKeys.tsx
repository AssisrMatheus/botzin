import { Show, untrack } from 'solid-js';

import type { GameBus } from '../game-bus.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
// spec: docs/specs/networking/classic-directory.md#live-spectators
// The keys a live spectator has and whether each is on, from the bus (`spectator/view`), in the page's language. The
// list is the spectator's only controls: the free camera (`C`), the trajectory preview (`T`) and the public chat (`U`);
// the movement line shows while the free camera is on.
import { createBusSignal } from '../bus-signals.ts';

/**
 * Lists the spectator's active keys.
 * @param props the bus
 * @param props.bus the shell's bus
 * @returns the key list, or nothing for a player
 */
export const SpectatorKeys = (props: { readonly bus: GameBus }) => {
  const bus = untrack(() => props.bus);
  const view = createBusSignal(bus, (state) => state.spectator);
  /** One key row: the key, its action and its state. */
  const row = (key: string, action: string, on?: boolean) => (
    <li>
      <kbd>{key}</kbd> {action}
      {on === undefined
        ? ''
        : ': ' + (on ? m.spectator_state_on() : m.spectator_state_off())}
    </li>
  );

  return (
    <Show when={view()}>
      {(state) => (
        <ul
          aria-label={m.spectator_keys_title()}
          data-testid="hud-spectator-keys"
          style={{
            background: 'rgb(0 0 0 / 55%)',
            color: 'white',
            'font-size': '12px',
            'list-style': 'none',
            margin: 0,
            padding: '4px 8px',
            position: 'absolute',
            right: '8px',
            top: '8px'
          }}
        >
          {row('C', m.spectator_key_free_camera(), state().freeCamera)}
          {row('T', m.spectator_key_trajectory(), state().trajectory)}
          {row('U', m.spectator_key_chat())}
          <Show when={state().freeCamera}>
            <li>{m.spectator_key_move()}</li>
          </Show>
        </ul>
      )}
    </Show>
  );
};
