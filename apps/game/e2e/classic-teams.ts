// spec: docs/specs/networking/classic-directory.md#match-handoff-and-return
import assert from 'node:assert/strict';

import { type Browser, createBrowser } from './browser.ts';
import { enterHarness } from './harness-lifecycle.ts';

/** Waits for visible state on an ordinary game page. */
const until = (page: Browser, predicate: string, timeout = 120000) =>
  page.run(['wait', '--fn', predicate, '--timeout', String(timeout)]);
/** Selects a localized menu button by its accessible name. */
const click = async (page: Browser, name: string) => {
  const label = JSON.stringify(name.toLowerCase());
  await until(
    page,
    `[...document.querySelectorAll('button')].some(b => !b.disabled && b.getClientRects().length &&
    [b.getAttribute('aria-label'),b.textContent,b.querySelector('.classic-channel-name > span,.classic-server-heading')?.textContent]
      .some(label => label?.trim().toLowerCase() === ${label}))`
  );
  await page.run([
    'find',
    'role',
    'button',
    'click',
    '--name',
    name,
    '--exact'
  ]);
};
/** True when the room browser lists the named room. */
const listed = (name: string) =>
  "[...document.querySelectorAll('.classic-server-heading')].some(x => x.textContent === " +
  JSON.stringify(name) +
  ')';
const unavailable =
  "document.body?.innerText.includes('The room directory is currently unavailable. Try again shortly.')";
/** Enters the room, acknowledging a transient directory failure just as a player can. */
async function joinRoom(page: Browser, name: string) {
  const joined = "!!document.querySelector('.classic-room-name')";
  for (let attempt = 0; attempt < 3; attempt++) {
    await until(page, [listed(name), unavailable, joined].join(' || '));
    if (await page.evaluate<boolean>(unavailable)) await click(page, 'OK');
    if (await page.evaluate<boolean>(joined)) return;
    await click(page, name);
    await click(page, 'Play');
    await until(page, joined + ' || ' + unavailable);
    if (await page.evaluate<boolean>(joined)) return;
  }
  throw new Error('Could not join the listed room after three attempts');
}
const confirmed =
  "Number(document.querySelector('[data-testid=hud-net-confirmed]')?.textContent)";
/** Retries a fresh document if a transient asset request fails during its first menu boot. */
async function enterChannel(page: Browser, address: string) {
  const available = "!!document.querySelector('.classic-channel-name')";
  const failed =
    "document.body?.innerText.includes('Game content unavailable')";
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.run(attempt ? ['reload'] : ['open', address]);
    const login = "!!document.querySelector('[data-login-mode]')";
    await until(page, [available, failed, login].join(' || '));
    if (await page.evaluate<boolean>(login)) await click(page, 'GUEST');
    await until(page, available + ' || ' + failed);
    if (await page.evaluate<boolean>(available)) {
      await page.run(['set', 'viewport', '640', '480']);
      await click(page, 'NOVICE');
      return;
    }
    console.warn(
      'Menu boot failed',
      await page.evaluate<string>('document.body.innerText.slice(-300)')
    );
  }
  throw new Error('The hosted game did not load after three attempts');
}
/** Plays through the menus using independent browser profiles with a shared directory. */
async function teams(root: string, count: number) {
  const pages = Array.from({ length: count }, () =>
    createBrowser({ realDisplay: true })
  );
  const host = pages[0];
  const guest = pages[count - 1];
  if (!host || !guest || count < 4 || count > 10 || count % 2)
    throw new Error('Expected 4, 6, 8 or 10 browsers');
  const name = 'Teams ' + crypto.randomUUID().slice(0, 8);
  const url = new URL('en/game/', root);
  const sandbox = process.argv.includes('--sandbox');
  if (['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname))
    url.searchParams.set('sim', 'dev');
  const takeover = process.argv.includes('--takeover');
  const opened: Browser[] = [];
  const perPlayer = process.argv.includes('--two-bots') ? 2 : 1;
  const healthRows =
    "document.querySelectorAll('[data-testid^=hud-hp-]').length";
  if (process.argv.includes('--relay'))
    url.searchParams.set('relay', '/classic-relay');
  try {
    for (const page of pages) {
      opened.push(page);
      await enterChannel(page, url.href);
    }
    await click(host, 'Create');
    await host.run([
      'find',
      'role',
      'textbox',
      'fill',
      name,
      '--name',
      'Name',
      '--exact'
    ]);
    if (sandbox)
      await host.run(['click', '.classic-sandbox-toggle [role=checkbox]']);
    await host.run(['click', '.classic-dialog button[aria-label="Create"]']);
    for (const [guestIndex, page] of pages.slice(1).entries()) {
      await joinRoom(page, name);
      if (guestIndex === 1) {
        const firstThree = pages.slice(0, 3);
        await Promise.all(firstThree.map((player) => click(player, 'Ready')));
        await until(
          host,
          "document.querySelectorAll('[data-ready=true]').length === 3"
        );
        assert.equal(
          await host.evaluate<boolean>(
            "document.querySelector('button[aria-label=Start]')?.disabled"
          ),
          true
        );
        await Promise.all(firstThree.map((player) => click(player, 'Ready')));
        await until(
          host,
          "document.querySelectorAll('[data-ready=true]').length === 0"
        );
        console.log('PASS three ready players waited for equal teams');
      }
    }
    await until(
      host,
      "document.querySelectorAll('.classic-room-name').length===" +
        String(count)
    );
    console.log('PASS lobby admitted ' + String(count) + ' players');
    if (takeover) {
      await guest.run(['tab', 'new', '--label', 'waiting', url.href]);
      await until(
        guest,
        "document.querySelectorAll('.classic-room-name').length === " +
          String(count)
      );
      await guest.run(['tab', 't1']);
      await until(
        guest,
        "!!document.querySelector('[data-duplicate-session]')"
      );
      await guest.run(['tab', 'waiting']);
      console.log(
        'PASS a new tab reclaimed its room and closed the previous session'
      );
    }
    if (perPlayer === 2) {
      await host.run(['click', '[data-control="gameLobbyGui.gui:347"] button']);
      await Promise.all(
        pages.map((player) =>
          until(
            player,
            "document.querySelector('[data-control=\"gameLobbyGui.gui:364\"]')?.textContent.trim()==='X2'"
          )
        )
      );
    }
    await Promise.all(pages.map((page) => click(page, 'Ready')));
    console.log('Submitted Ready on ' + String(count) + ' seats');
    await click(host, 'Start');
    await Promise.all(
      pages.map((page) =>
        until(page, "new URLSearchParams(location.search).has('match')")
      )
    );
    const round = "new URLSearchParams(location.search).get('match')";
    const launches = await Promise.all(
      pages.map((page) =>
        page.evaluate<{ id: string; slot: number; teams: number[] }>(
          `(() => {
            const id = ${round};
            const seat = Object.keys(localStorage).filter(key => key.startsWith('botzin.player.v1.') && key.endsWith('.room'))
              .map(key => JSON.parse(localStorage[key] || 'null')).find(member => member?.launch === id)?.cached;
            return {id, slot: seat?.slot, teams: seat?.players.map(player => player.team)};
          })()`
        )
      )
    );
    assert.match(launches[0]?.id ?? '', /^[a-f0-9]{32}$/u);
    for (const [index, launch] of launches.entries()) {
      assert.equal(launch?.id, launches[0]?.id);
      assert.equal(launch?.slot, index);
      assert.equal(launch.teams.filter((team) => team === 1).length, count / 2);
      assert.equal(launch.teams.filter((team) => team === 2).length, count / 2);
    }
    console.log('PASS every seat launched the same round with equal teams');
    /** Waits for agreement on a simulation tick. */
    const advances = (page: Browser, tick: number) =>
      until(page, confirmed + '>' + String(tick));
    await Promise.all(pages.map((page) => advances(page, 20)));
    const seats = await Promise.all(
      pages.map((page) =>
        page.evaluate<string>(
          "document.querySelector('[data-testid=hud-net-client]').textContent"
        )
      )
    );
    assert.equal(new Set(seats).size, count);
    console.log('PASS distinct seats advanced together', seats);
    await Promise.all(
      pages.map((page) =>
        until(page, healthRows + '===' + String(count * perPlayer))
      )
    );
    console.log(
      'PASS both teams spawned ' +
        String(count * perPlayer) +
        ' controlled bots'
    );
    const id = await guest.evaluate<string>(round);
    assert.ok(id);
    const before = await host.evaluate<number>(confirmed);
    await guest.run(['reload']);
    await Promise.all(pages.map((page) => advances(page, (before ?? 0) + 30)));
    assert.equal(await guest.evaluate<string>(round), id);
    console.log('PASS refreshed peer resumed the same match');
    if (takeover) {
      const checkpoint = await host.evaluate<number>(confirmed);
      await guest.run(['tab', 'new', '--label', 'playing', url.href]);
      await until(guest, round + ' === ' + JSON.stringify(id));
      await guest.run(['tab', 'waiting']);
      await until(
        guest,
        "!!document.querySelector('[data-duplicate-session]')"
      );
      await guest.run(['tab', 'playing']);
      await Promise.all(
        pages.map((page) => advances(page, (checkpoint ?? 0) + 30))
      );
      assert.equal(
        await guest.evaluate<string>(
          "document.querySelector('[data-testid=hud-net-client]').textContent"
        ),
        seats.at(-1)
      );
      console.log(
        'PASS a new tab reclaimed the match seat and all peers continued'
      );
    }
    await guest.run(['set', 'offline', 'on']);
    try {
      await until(
        guest,
        "document.body.innerText.includes('Connection lost. Rejoining your game')"
      );
      const during = await host.evaluate<number>(confirmed);
      console.log('Disconnected guest; survivor confirmed tick', during);
      await Promise.all(
        pages.slice(0, -1).map((page) => advances(page, (during ?? 0) + 45))
      );
      assert.equal(await host.evaluate<number>(healthRows), count * perPlayer);
    } finally {
      await guest.run(['set', 'offline', 'off']);
    }
    const resumed = await host.evaluate<number>(confirmed);
    await Promise.all(pages.map((page) => advances(page, (resumed ?? 0) + 30)));
    assert.equal(await guest.evaluate<string>(round), id);
    console.log('PASS a temporary disconnect resumed in the same round');
    await guest.run(['press', 'u']);
    await guest.run(['fill', 'input[aria-label="Chat message"]', name]);
    await guest.run(['press', 'Enter']);
    await Promise.all(
      pages
        .slice(0, -1)
        .map((page) =>
          until(
            page,
            "[...document.querySelectorAll('[role=log]')].some(x=>x.textContent.includes(" +
              JSON.stringify(name) +
              '))'
          )
        )
    );
    console.log('PASS chat reached every remaining seat');
    // The original host closes its tab. The survivors must advance while the directory elects a successor.
    const membership =
      "Object.keys(localStorage).filter(k => k.startsWith('botzin.player.v1.') && k.endsWith('.room')).map(k => JSON.parse(localStorage[k])).find(m => m?.launch === " +
      JSON.stringify(id) +
      ')?.cached';
    const checkpoint = await guest.evaluate<number>(confirmed);
    await host.run(['open', 'about:blank']);
    await until(guest, membership + '?.hostSlot === 1');
    await Promise.all(
      pages.slice(1).map((page) => advances(page, (checkpoint ?? 0) + 60))
    );
    await host.run(['open', url.href]);
    await until(host, round + ' === ' + JSON.stringify(id));
    await until(host, membership + '?.hostSlot === 1');
    const migrated = await guest.evaluate<number>(confirmed);
    await Promise.all(
      pages.map((page) => advances(page, (migrated ?? 0) + 60))
    );
    console.log(
      'PASS host migrated while play continued; original host rejoined the same round'
    );

    await guest.run(['press', 'Escape']);
    await click(guest, 'Exit level');
    await guest.run(['click', '[role=alertdialog] [data-notice-primary]']);
    await until(guest, membership + '?.away === true');
    const away = await host.evaluate<number>(confirmed);
    await Promise.all(
      pages.slice(0, -1).map((page) => advances(page, (away ?? 0) + 90))
    );
    assert.equal(await host.evaluate<number>(healthRows), count * perPlayer);
    await click(guest, 'Start');
    await until(guest, round + ' === ' + JSON.stringify(id));
    const reclaimed = await host.evaluate<number>(confirmed);
    await Promise.all(
      pages.map((page) => advances(page, (reclaimed ?? 0) + 45))
    );
    console.log('PASS Exit Level reserved the seat and Start reclaimed it');
    await guest.run(['press', 'Escape']);
    await click(guest, 'Exit level');
    await guest.run(['click', '[role=alertdialog] [data-notice-primary]']);
    const after = await host.evaluate<number>(confirmed);
    await Promise.all(
      pages.slice(0, -1).map((page) => advances(page, (after ?? 0) + 90))
    );
    await Promise.all(
      pages
        .slice(0, -1)
        .map((page) =>
          until(
            page,
            healthRows +
              '===' +
              String((count - 1) * perPlayer) +
              " && document.querySelector('[data-testid=hud-net-desync]')?.textContent==='no'",
            180000
          )
        )
    );
    console.log(
      'PASS remaining players continued after the departing player and their bots left'
    );
  } catch (error) {
    console.error('Classic team run stopped', error);
    const states = await Promise.allSettled(
      opened.map((page) =>
        page.evaluate<string>(
          "JSON.stringify(Object.fromEntries([...document.querySelectorAll('[data-testid^=hud-net-]')].map(el => [el.dataset.testid, el.textContent]))) + ' ' + (document.body?.innerText.slice(-500) ?? 'Loading')"
        )
      )
    );
    for (const [seat, state] of states.entries())
      if (state.status === 'fulfilled')
        console.error('Seat ' + String(seat), state.value);
    throw error;
  } finally {
    await Promise.allSettled(pages.map((page) => page.run(['close'])));
  }
}

if (import.meta.main) {
  await enterHarness('classic-teams', 900);
  try {
    await teams(
      process.argv[2] ?? 'http://127.0.0.1:4321/',
      Number(process.argv[3] ?? 8)
    );
    console.log('PASS classic-teams');
  } catch (error) {
    console.error(
      'FAIL classic-teams',
      error instanceof Error ? error.message : error
    );
    process.exitCode = 1;
  }
}
