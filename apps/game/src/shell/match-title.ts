import type { GameBus, MatchHud } from './game-bus.ts';

import { m } from '../../__generated__/paraglide/messages.js';

/** Tracks the current match in the browser tab until its owner unmounts. */
// spec: docs/specs/game/i18n.md#routes
export const bindMatchTitle = (bus: GameBus) => {
  const playing = `${m.menu_buddy_playing()} · Botzin`;
  const finished = `${m.menu_results()} · Botzin`;
  const initial = document.title;
  let roster: MatchHud['clients'] | undefined;
  let redScore: number | undefined;
  let whiteScore: number | undefined;
  let previousStatus = '';
  let title = '';
  /** Reflects the match in the tab while keeping the page's metadata fixed. */
  const update = () => {
    const match = bus.getState().match;
    if (!match) return;
    const status = match.phase === 'over' ? finished : playing;
    const [red, white] = match.teamScores;
    if (
      roster === match.clients &&
      red === redScore &&
      white === whiteScore &&
      status === previousStatus
    )
      return;
    roster = match.clients;
    redScore = red;
    whiteScore = white;
    previousStatus = status;
    const redNames: string[] = [];
    const whiteNames: string[] = [];
    for (const client of roster) {
      if (!client.connected || !client.name) continue;
      if (client.team === 1) redNames.push(client.name);
      if (client.team === 2) whiteNames.push(client.name);
    }
    const left = redNames.join(', ') || m.hud_red_team();
    const right = whiteNames.join(', ') || m.hud_white_team();
    title = `${left} ${String(red)}–${String(white)} ${right} · ${status}`;
    if (document.title !== title) document.title = title;
  };
  update();
  const unsubscribe = bus.subscribe(update);
  return () => {
    unsubscribe();
    if (title && document.title === title) document.title = initial;
  };
};
