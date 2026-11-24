import type { Browser } from './browser.ts';

import { waitFor } from './audio.ts';

/** Exercises the sandbox through its public console and verifies a fresh ordinary match has no operator controls. */
// spec: docs/specs/game/scenes/match.md#sandbox-controls
export const sandboxChecks = async (browser: Browser, url: string) => {
  const match = url + '?match&debug&inspector&clock=manual';
  const ready = 'window.botzin?.match?.snapshot() !== undefined';
  await browser.run(['open', match + '&type=sandbox']);
  await waitFor(browser, ready, 'the sandbox match');
  const roster = await browser.evaluate<boolean>(`(() => {
    const {match, sandbox} = window.botzin;
    if (!sandbox || document.querySelectorAll('[data-sandbox="botzin-sandbox-controls"]').length !== 3) return false;
    sandbox.addBot(2, 'BotG201Shape');
    match.advance(64);
    const bot = sandbox.state().bots.find(bot => bot.team === 2 && bot.defId === 'BotG201Shape');
    if (!bot || sandbox.state().status !== 'Applied') return false;
    sandbox.killBot(1, bot.id);
    match.advance(64);
    return sandbox.state().status.includes('team') && sandbox.state().bots.some(row => row.id === bot.id);
  })()`);
  await browser.run(['open', match]);
  await waitFor(browser, ready, 'the ordinary match');
  const locked = await browser.evaluate<boolean>(`(() => {
    const {match, sandbox, sim} = window.botzin;
    return !sandbox && !sim && !match.simDebug && !document.querySelector('[data-sandbox]');
  })()`);
  return [
    {
      detail: String(roster),
      name: 'sandbox draws three groups, adds the selected shape and refuses a wrong-team kill',
      ok: roster === true
    },
    {
      detail: String(locked),
      name: 'ordinary match has no operator panel or mutation command',
      ok: locked === true
    }
  ];
};
