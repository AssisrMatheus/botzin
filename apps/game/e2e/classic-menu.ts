// spec: docs/specs/ui/classic-menu.md#match-return
// Two independent users enter through their locale's ordinary page. Pass the URL of the dev host as argv[2].
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { type Browser, createBrowser } from './browser.ts';
import { enterHarness } from './harness-lifecycle.ts';

/** Presses one visible, localized native button. */
const click = (browser: Browser, name: string) =>
  browser.run(['find', 'role', 'button', 'click', '--name', name, '--exact']);
/** Waits in the browser for an observable UI predicate. */
const until = (browser: Browser, predicate: string) =>
  browser.run(['wait', '--fn', predicate, '--timeout', '120000']);
/** Checks actual glyph slots and caption boxes after Chromium loads the original fonts. */
async function checkInventoryLayout(browser: Browser) {
  await until(
    browser,
    `(() => {
    if (document.fonts.status !== 'loaded') return false;
    const rows = [...document.querySelectorAll('.classic-inv-row,.classic-shop-tile')];
    if (!rows.length) return false;
    const fits = [...document.querySelectorAll('button [data-fit-label]')].every(slot => {
      const target = slot.getBoundingClientRect();
      if (!target.width) return true;
      const ink = slot.firstElementChild.getBoundingClientRect();
      return ink.width > 0 && ink.left >= target.left - 1 && ink.right <= target.right + 1
        && ink.top >= target.top - 1 && ink.bottom <= target.bottom + 1;
    });
    return fits && rows.every(row => {
      const shop = row.classList.contains('classic-shop-tile');
      const r = row.getBoundingClientRect();
      const room = row.classList.contains("classic-inv-row--lobby");
      const scale = r.width / (room ? 174 : 159);
      const cells = [...row.querySelectorAll('[data-stat]')];
      const xs = shop ? [147,147,147,147] : room ? [79,103,127,151] : [75,95,118,137];
      const ys = shop ? [10,31,53,74] : Array(4).fill(room ? 33 : 34);
      return cells.length === 4 && cells.every((cell,i) => {
        const c = cell.getBoundingClientRect();
        const n = cell.querySelector('[data-stat-value]').getBoundingClientRect();
        return Math.abs(((shop ? n.right : n.left) - r.left) / scale - xs[i]) < 1
          && Math.abs((c.top - r.top) / scale - ys[i]) < 1;
      });
    });
  })()`
  );
}
/** Checks the published results against endGameDlg.gui and the server text tab stops in both locales. */
async function checkResultsLayout(page: Browser) {
  verify(
    (await page.evaluate<boolean>(`(() => {
          const panel = document.querySelector('.classic-results');
          const frame = document.querySelector('.classic-menu-frame').getBoundingClientRect();
          const scale = frame.width / 800;
          const box = panel.getBoundingClientRect();
          const near = (actual, expected) => Math.abs(actual / scale - expected) <= 1;
          if (!near(box.left - frame.left, 175) || !near(box.top - frame.top, 165)
            || !near(box.width, 430) || !near(box.height, 270)) return false;
          const headers = [...panel.querySelectorAll('thead th')];
          return headers.length === 5 && headers.every((cell, index) => {
            const text = document.createRange();
            text.selectNodeContents(cell);
            const next = headers[index + 1];
            const ink = text.getBoundingClientRect();
            const x = [22, 131, 191, 251, 311][index];
            return near(ink.left - box.left, x) && (!next || ink.right + 2 < next.getBoundingClientRect().left);
          });
        })()`)) === true,
    'The results frame and five localized headings match the original layout'
  );
}
/** Checks delivery through the visible input and the other player's transcript. */
async function exchangeChat(
  sender: Browser,
  receiver: Browser,
  input: string,
  text: string,
  markdown = false
) {
  const source = markdown
    ? '**' + text + '** [Botzin](https://example.com/)'
    : text;
  await sender.run(['fill', input, source]);
  if (markdown) {
    const raw = await sender.evaluate<string>('document.activeElement.value');
    verify(raw === source, 'The editor preserved the typed Markdown');
  }
  await sender.run(['press', 'Enter']);
  await until(
    receiver,
    `[...document.querySelectorAll('[role=log]')].some(log => log.textContent.includes(${JSON.stringify(text)}))`
  );
  if (markdown) {
    await until(
      receiver,
      `[...document.querySelectorAll('[role=log] strong, [role=log] b')].some(node => node.textContent === ${JSON.stringify(text)} && node.closest('[role=log]').querySelector('a[href="https://example.com/"]'))`
    );
  }
}
/** Checks one assertion against the live participants and writes its run-record line. */
const verify = (truth: boolean, description: string) => {
  if (!truth) throw new Error(description);
  console.log('PASS ' + description);
};

/** Reports whether a target URL points to a loopback interface. */
const isLoopback = (target: string) => {
  try {
    const { hostname } = new URL(target);
    return (
      hostname === '127.0.0.1' ||
      hostname === 'localhost' ||
      hostname === '::1' ||
      hostname === '[::1]'
    );
  } catch {
    return false;
  }
};

/** Measures live localized options against the authored tab and field slots at both menu scales. */
async function checkOptions(
  page: Browser,
  portuguese: boolean,
  output: string
) {
  await click(page, portuguese ? 'Opções' : 'Options');
  for (const [width, height] of [
    ['640', '480'],
    ['800', '600']
  ] as const) {
    await page.run(['set', 'viewport', width, height]);
    await until(
      page,
      `!!document.querySelector('[data-menu-value="ScreenResolution"]')`
    );
    verify(
      (await page.evaluate<boolean>(
        `!document.querySelector('button[data-menu-art="options/b05"], [data-menu-value="ScreenShotType"]')`
      )) === true,
      'Options omits the recordings tab and screenshot format'
    );
  }
  await page.run(['click', '.classic-option-switch button']);
  await until(
    page,
    `(() => {
    const rows = [...document.querySelectorAll('.classic-option-field')];
    const fits = [...document.querySelectorAll('.classic-option-field [data-fit-label]')];
    return rows.length > 0 && fits.length > 0 && rows.every(row => {
      const label = row.firstElementChild.getBoundingClientRect();
      const control = row.querySelector('[role=combobox],[data-slot=slider],[role=checkbox],input');
      const field = control?.getBoundingClientRect();
      return field?.width > 0 && field.left >= label.right && field.right <= row.getBoundingClientRect().right + 1;
    }) && fits.every(slot => {
      const box = slot.getBoundingClientRect(), child = slot.firstElementChild.getBoundingClientRect();
      return child.width > 0 && child.left >= box.left - 1 && child.right <= box.right + 1;
    });
  })()`
  );
  await page.run([
    'screenshot',
    join(output, portuguese ? 'settings-br.png' : 'settings-en.png')
  ]);
  await click(page, portuguese ? 'Voltar' : 'Back');
}
/** Creates a named Classic room through the English guest menu. */
async function createRoom(
  host: Browser,
  root: string,
  roomName: string,
  locked: boolean
) {
  await host.run(['open', new URL('en/', root).href]);
  await host.run(['set', 'viewport', '800', '600']);
  await until(host, "!!document.querySelector('.classic-menu-frame')");
  await click(host, 'NOVICE');
  await click(host, 'Create');
  await host.run([
    'find',
    'role',
    'textbox',
    'fill',
    roomName,
    '--name',
    'Name',
    '--exact'
  ]);
  if (locked) {
    await host.run(['click', 'button[data-menu-art="common/popup/b03"]']);
    await host.run(['fill', 'input[type=password]', 'invite-test']);
  }
  await host.run(['click', '.classic-dialog button[aria-label="Create"]']);
  await until(host, '!!document.querySelector("[data-share-lobby]")');
}

/** Exercises the relay with a fresh spectator whose browser refuses WebRTC connections. */
const spectatorBrowser = (managedRelay: boolean) =>
  createBrowser({
    launchArgs: managedRelay
      ? [
          '--init-script',
          fileURLToPath(new URL('./restricted-webrtc.js', import.meta.url))
        ]
      : [],
    realDisplay: true
  });

/** Exercises discovery, room settings, readiness, encrypted simulation, Esc, results and replay. */
async function cycle(
  root: string,
  output: string,
  sandbox: boolean,
  relay: boolean
) {
  const host = createBrowser({ realDisplay: true });
  const guest = createBrowser({ realDisplay: true });
  const pages = [host, guest];
  const viewer = spectatorBrowser(relay);
  const roomName = 'Classic ' + crypto.randomUUID().slice(0, 8);
  /** Wait predicate for a localized and enabled control. */
  const button = (name: string) =>
    `[...document.querySelectorAll('button')].some(b=>(b.getAttribute('aria-label') ?? b.querySelector('.classic-channel-name > span,.classic-server-heading')?.textContent)===${JSON.stringify(name)} && !b.disabled)`;
  try {
    await Promise.all(
      pages.map(async (page, i) => {
        const address = new URL(i === 0 ? 'en/' : 'br/', root);
        if (relay && i === 0)
          address.searchParams.set('relay', '/classic-relay');
        await page.run(['open', address.href]);
        await page.run(['set', 'viewport', '800', '600']);
      })
    );
    await Promise.all([
      until(host, button('Novice')),
      until(guest, button('Iniciante'))
    ]);
    await Promise.all([
      checkOptions(host, false, output),
      checkOptions(guest, true, output)
    ]);
    verify(true, 'Options fields fit both localized layouts');
    await click(host, 'Avatar');
    const missile = 'button[data-item-id="3"]';
    await host.run(['click', missile]);
    await click(host, 'Buy');
    await until(
      host,
      'document.querySelectorAll(' + JSON.stringify(missile) + ').length===2'
    );
    await checkInventoryLayout(host);
    await host.run(['screenshot', join(output, 'shop-en.png')]);
    await host.run(['click', '.classic-inventory--avatar ' + missile]);
    await click(host, 'Delete');
    await until(
      host,
      'document.querySelectorAll(' + JSON.stringify(missile) + ').length===1'
    );
    await click(host, 'Back');
    verify(
      true,
      'A new guest bought and removed a guided missile with zero credits'
    );
    await click(guest, 'Avatar');
    await checkInventoryLayout(guest);
    await guest.run([
      'scrollintoview',
      '.classic-inventory--avatar button[data-item-id="18"]'
    ]);
    await guest.run([
      'click',
      '.classic-inventory--avatar button[data-item-id="18"]'
    ]);
    const selectedBot =
      "document.querySelector('.classic-room-bot-image')?.alt==='G1 SMARTY-M'";
    await until(guest, selectedBot);
    await click(guest, 'Voltar');
    await Promise.all([click(host, 'NOVICE'), click(guest, 'AVANÇADO')]);
    for (const page of pages) {
      verify(
        (await page.evaluate<boolean>(
          "!document.querySelector('[data-global-chat]')"
        )) === true,
        'No floating global chat overlay sits over the Classic lobby'
      );
    }
    if (isLoopback(root)) {
      await exchangeChat(
        host,
        guest,
        'input[aria-label=Chat]',
        'Global ' + roomName,
        true
      );
      verify(
        true,
        'Global lobby chat reached a different channel via the lobby transcript'
      );
      await click(guest, 'Voltar');
      await click(guest, 'INICIANTE');
      await until(
        guest,
        `[...document.querySelectorAll('[role=log]')].some(log => log.textContent.includes(${JSON.stringify('Global ' + roomName)}))`
      );
      verify(
        true,
        'Retained global lobby chat history stayed visible after switching channels'
      );
    } else {
      await click(guest, 'Voltar');
      await click(guest, 'INICIANTE');
      console.log(
        'SKIP Global lobby chat is not written to hosted directories'
      );
    }
    await click(host, 'Create');
    await host.run([
      'find',
      'role',
      'textbox',
      'click',
      '--name',
      'Name',
      '--exact'
    ]);
    await host.run([
      'find',
      'role',
      'textbox',
      'fill',
      roomName,
      '--name',
      'Name',
      '--exact'
    ]);
    if (sandbox)
      await host.run(['click', '.classic-sandbox-toggle [role=checkbox]']);
    await host.run(['click', '.classic-dialog button[aria-label="Create"]']);
    await until(guest, button(roomName));
    if (sandbox)
      await until(
        guest,
        "!!document.querySelector('.classic-server[data-room-mode=sandbox] [data-room-mode=sandbox]')"
      );
    await until(host, button('Ready'));
    await click(host, 'Team');
    await until(host, button('Team'));
    await until(
      host,
      "document.querySelector('.classic-room-bot-canvas')?.style.visibility==='visible'"
    );
    await host.run(['screenshot', join(output, 'room-host-en.png')]);
    await click(guest, roomName);
    await click(guest, 'Jogar');
    await until(guest, button('Pronto'));
    await until(guest, selectedBot);
    await guest.run([
      'tab',
      'new',
      '--label',
      'takeover',
      new URL('br/', root).href
    ]);
    await until(guest, button('Pronto'));
    await guest.run(['tab', 't1']);
    await until(guest, "!!document.querySelector('[data-duplicate-session]')");
    await guest.run(['tab', 'takeover']);
    await guest.run(['set', 'offline', 'on']);
    await until(
      guest,
      "document.body.innerText.includes('Reconectando ao jogo')"
    );
    await guest.run(['set', 'offline', 'off']);
    await until(
      guest,
      "!document.body.innerText.includes('Reconectando ao jogo')"
    );
    await guest.run(['reload']);
    await until(guest, button('Pronto'));
    verify(
      true,
      'Opening and refreshing a new tab reclaimed the same room and stopped the old tab'
    );
    await exchangeChat(
      host,
      guest,
      'input[aria-label=Chat]',
      'Room ' + roomName,
      true
    );
    verify(true, 'Room chat reached the other seat');
    await click(guest, 'Editar apelido');
    await guest.run(['fill', '[role=dialog] input', 'Joana']);
    await guest.run(['screenshot', join(output, 'nickname-br.png')]);
    await click(guest, 'Salvar');
    await Promise.all(
      pages.map((page) =>
        until(
          page,
          "[...document.querySelectorAll('.classic-room-name')].some(row=>row.textContent.trim()==='Joana')"
        )
      )
    );
    verify(
      true,
      'A guest renamed herself in the room and both rosters received the new name'
    );
    verify(
      true,
      'A fresh guest selected G1 SMARTY-M in Avatar and brought it into the room'
    );
    await until(
      host,
      "document.querySelector('[role=checkbox][aria-label=Wind]')?.getAttribute('aria-checked')==='true' && !document.querySelector('[role=checkbox][aria-label=Wind]').disabled"
    );
    await host.run(['click', '[role=checkbox][aria-label=Wind]']);
    await until(
      guest,
      "document.querySelector('[role=checkbox][aria-label=Vento]')?.getAttribute('aria-checked')==='false'"
    );
    /** Selects the original GUI control at its source line. */
    const control = (line: number) =>
      '[data-control="gameLobbyGui.gui:' + String(line) + '"]';
    const missionSelector = '.classic-room-mission';
    const initialMission = await guest.evaluate<string>(
      "document.querySelector('.classic-room-mission').src"
    );
    await host.run(['click', control(212) + ' button']);
    await until(
      guest,
      "document.querySelector('.classic-room-mission')?.src !== " +
        JSON.stringify(initialMission)
    );
    await host.run(['click', control(195) + ' button']);
    await until(
      guest,
      "document.querySelector('.classic-room-mission')?.src === " +
        JSON.stringify(initialMission)
    );
    for (const [arrow, value, expected] of [
      [283, 300, '18'],
      [347, 364, 'X2']
    ] as const) {
      await host.run(['click', control(arrow) + ' button']);
      await until(
        guest,
        'document.querySelector(' +
          JSON.stringify(control(value)) +
          ')?.textContent?.trim()===' +
          JSON.stringify(expected)
      );
    }
    verify(
      (await guest.evaluate<boolean>(
        'document.querySelector(' +
          JSON.stringify(missionSelector) +
          ').naturalWidth>0'
      )) === true,
      'Both browsers share wind, map, bot count and turn time with a loaded mission banner'
    );
    for (const [width, height] of [
      ['640', '480'],
      ['800', '600']
    ] as const) {
      await Promise.all(
        pages.map(async (page) => {
          await page.run(['set', 'viewport', width, height]);
          await checkInventoryLayout(page);
          await until(
            page,
            `(() => {
          const frame = document.querySelector('.classic-menu-frame').getBoundingClientRect();
          const box = (selector) => document.querySelector(selector)?.getBoundingClientRect();
          const first = box('[data-control="gameLobbyGui.gui:137"] button');
          const name = box('[data-menu-value="GameLobbyBotName"]');
          const last = box('[data-control="gameLobbyGui.gui:154"] button');
          const title = box('[data-menu-value="GameLobbyServerName"]');
          const badge = box('.classic-lobby-mode');
          const font = (selector, family) => {
            const style = getComputedStyle(document.querySelector(selector));
            return style.fontFamily.includes(family) && document.fonts.check(style.fontSize + ' "' + family + '"');
          };
          const well = location.pathname.includes('/br/') ? 108 : 59;
          return font('.classic-inv-name', 'Ozone') && font('.classic-inv-type', 'Ozone')
            && font('.classic-inv-stat', '04b03') && Math.abs(frame.width - innerWidth) < 1
            && first.left >= frame.left + frame.width * well / 800 - 0.5
            && document.querySelector('[data-menu-value="GameLobbyBotName"]').scrollWidth <= document.querySelector('[data-menu-value="GameLobbyBotName"]').clientWidth
            && first.right <= name.left + 0.5 && name.right <= last.left + 0.5
            && (!badge || title.right < badge.left);
        })()`
          );
        })
      );
    }
    verify(
      true,
      'Both locales keep the Avatar heading, bot name, arrows and room badge in separate slots at 640 and 800 pixels'
    );
    await Promise.all(
      pages.map((page, i) =>
        page.run([
          'screenshot',
          join(output, i === 0 ? 'room-en.png' : 'room-br.png')
        ])
      )
    );
    for (let round = 1; round <= 2; round++) {
      await Promise.all([click(host, 'Ready'), click(guest, 'Pronto')]);
      await until(host, button('Start'));
      await click(host, 'Start');
      const playing =
        "document.querySelector('[data-testid=hud-net-status]')?.textContent?.trim()==='playing'";
      await Promise.all(pages.map((page) => until(page, playing)));
      await Promise.all(
        pages.map((page) =>
          until(
            page,
            "Number(document.querySelector('[data-testid=hud-net-confirmed]')?.textContent)>30"
          )
        )
      );
      if (relay) {
        await Promise.all(
          pages.map((page) =>
            until(
              page,
              "Object.keys(localStorage).filter(k=>k.startsWith('botzin.player.v1.') && k.endsWith('.room')).some(k=>JSON.parse(localStorage[k] || 'null')?.cached?.managedRelay === true) && !new URLSearchParams(location.search).has('relay')"
            )
          )
        );
      }
      if (round === 1) {
        const confirmed =
          "Number(document.querySelector('[data-testid=hud-net-confirmed]')?.textContent)";
        const tick = await guest.evaluate<number>(confirmed);
        if (tick === undefined) throw new Error('Missing confirmed match tick');
        await watchRound(host, viewer);
        const roundId = await guest.evaluate<string>(
          "new URLSearchParams(location.search).get('match')"
        );
        await guest.run([
          'tab',
          'new',
          '--label',
          'match',
          (await guest.evaluate<string>('location.href')) ??
            new URL('br/', root).href
        ]);
        await until(guest, playing);
        await until(
          guest,
          "new URLSearchParams(location.search).get('match')===" +
            JSON.stringify(roundId)
        );
        verify(true, 'The new tab entered the existing match');
        await guest.run(['tab', 'takeover']);
        await until(
          guest,
          "!!document.querySelector('[data-duplicate-session]')"
        );
        await guest.run(['tab', 'match']);
        await Promise.all(
          pages.map((page) => until(page, confirmed + '>' + String(tick + 45)))
        );
        verify(true, 'Both peers advanced after match takeover');
        await guest.run(['set', 'offline', 'on']);
        await until(
          guest,
          "document.body.innerText.includes('Reconectando ao jogo')"
        );
        const pausedAt = await guest.evaluate<number>(confirmed);
        await guest.run(['set', 'offline', 'off']);
        await Promise.all(
          pages.map((page) =>
            until(page, confirmed + '>' + String((pausedAt ?? tick) + 30))
          )
        );
        verify(true, 'Both peers advanced after the connection returned');
        const beforeReload = await guest.evaluate<number>(confirmed);
        await guest.run(['reload']);
        await Promise.all(pages.map((page) => until(page, playing)));
        await Promise.all(
          pages.map((page) =>
            until(page, confirmed + '>' + String((beforeReload ?? tick) + 30))
          )
        );
        verify(
          true,
          'A new tab and a disconnected reload advanced the existing round on both peers'
        );
        const beforeBoth = await guest.evaluate<number>(confirmed);
        await Promise.all(pages.map((page) => page.run(['reload'])));
        await Promise.all(pages.map((page) => until(page, playing)));
        await Promise.all(
          pages.map((page) =>
            until(page, confirmed + '>' + String((beforeBoth ?? tick) + 30))
          )
        );
        verify(true, 'Both browsers refreshed and continued the same match');
        await host.run(['press', 'u']);
        await exchangeChat(
          host,
          guest,
          'input[aria-label="Chat message"]',
          'Match ' + roomName
        );
        verify(true, 'Match chat reached the other peer');
      }
      await Promise.all(
        pages.map((page) =>
          until(
            page,
            "Number.parseFloat(document.querySelector('[data-clock]')?.textContent)>0 && !document.querySelector('[data-testid=hud-debug-toggle]')"
          )
        )
      );
      await Promise.all(
        pages.map(async (page) => {
          await until(
            page,
            "['Guest-', 'Joana'].every(prefix => [...document.querySelectorAll('li[data-team]')].some(row => row.textContent.includes(prefix)))"
          );
          const counter =
            "Number(document.querySelector('[data-testid=hud-net-confirmed]')?.textContent)";
          const tick = await page.evaluate<number>(counter);
          if (tick === undefined) throw new Error('No confirmed tick');
          const clock =
            "Number.parseFloat(document.querySelector('[data-clock]')?.textContent)";
          const seconds = await page.evaluate<number>(clock);
          if (!seconds) throw new Error('Turn clock has not started');
          await until(page, clock + '>0 && ' + clock + '<' + String(seconds));
          await page.run(['press', 'Space']);
          await page.run(['keydown', 'w']);
          try {
            await until(page, counter + '>' + String(tick + 12));
          } finally {
            await page.run(['keyup', 'w']);
          }
        })
      );
      const views = await Promise.all(
        pages.map((page) =>
          page.evaluate<{ desync: string; slot: string }>(
            "({slot:document.querySelector('[data-testid=hud-net-client]').textContent,desync:document.querySelector('[data-testid=hud-net-desync]').textContent})"
          )
        )
      );
      verify(
        new Set(views.map((v) => v?.slot)).size === 2 &&
          views.every((v) => v?.desync === 'no'),
        `round ${String(round)} played by distinct clients with confirmed ticks and no desync`
      );
      await Promise.all([
        host.run(['screenshot', join(output, `match-${String(round)}.png`)]),
        guest.run(['screenshot', join(output, `match-br-${String(round)}.png`)])
      ]);
      await host.run(['press', 'Escape']);
      await until(host, button('Exit level'));
      verify(
        (await host.evaluate<boolean>(
          "!!document.querySelector('.classic-sandbox-panel')"
        )) === sandbox,
        'Escape offers operators only in a sandbox room'
      );
      if (sandbox && round === 1) await sandboxOperators(host, guest);
      await click(host, 'Exit level');
      await click(host, 'YES');
      /** Checks both participants have visible score rows and the original scroll area expanded. */
      const visibleResults = (label: string) => {
        const selector = '[role="dialog"][aria-label="' + label + '"]';
        return (
          '(() => {const d=document.querySelector(' +
          JSON.stringify(selector) +
          ");return d?.getBoundingClientRect().height>200 && d.querySelectorAll('tbody tr').length===2 && d.innerText.includes('Guest-') && d.innerText.includes('Joana');})()"
        );
      };
      await until(host, visibleResults('Results'));
      await host.run([
        'screenshot',
        join(output, `results-${String(round)}.png`)
      ]);
      await until(guest, visibleResults('Resultados'));
      for (const page of pages) {
        await checkResultsLayout(page);
      }
      await guest.run([
        'screenshot',
        join(output, `results-br-${String(round)}.png`)
      ]);
      await Promise.all([
        until(host, button('Ready')),
        until(guest, button('Pronto'))
      ]);
      verify(true, `round ${String(round)} returned both players to the room`);
    }
    await click(guest, 'Voltar');
    await until(guest, button('Criar'));
    await click(host, 'Back');
    await until(host, button('Create'));
    await until(
      guest,
      "![...document.querySelectorAll('.classic-server')].some(b=>b.querySelector('.classic-server-heading')?.textContent===" +
        JSON.stringify(roomName) +
        ')'
    );
    verify(true, 'Both clients left and the room disappeared from discovery');
  } catch (error) {
    for (const page of pages)
      console.error(
        await page.evaluate<string>('document.body.innerText.slice(-1800)')
      );
    throw error;
  } finally {
    await Promise.allSettled(
      [...pages, viewer].map((page) => page.run(['close']))
    );
  }
}

/** Exercises the player-visible commands without enabling the developer console on either peer. */
async function sandboxOperators(host: Browser, guest: Browser) {
  const panel = '.classic-sandbox-panel';
  /** Opens a named SDK combobox or selects one of its options. */
  const choose = (page: Browser, role: 'combobox' | 'option', name: string) =>
    page.run(['find', 'role', role, 'click', '--name', name, '--exact']);
  const bots =
    "document.querySelectorAll('[role=listbox] [role=option]').length";
  await guest.run(['press', 'Escape']);
  for (const [page, action, remove] of [
    [host, 'Action', 'Remove bot'],
    [guest, 'Ação', 'Eliminar robô']
  ] as const) {
    await page.run(['click', panel + ' button']);
    await choose(page, 'combobox', action);
    await choose(page, 'option', remove);
  }
  await choose(guest, 'combobox', 'Robô de destino');
  await until(guest, bots + '>0');
  const before = await guest.evaluate<number>(bots);
  if (!before) throw new Error('Sandbox has no living target bots');
  await choose(host, 'combobox', 'Action');
  await choose(host, 'option', 'Add bot');
  await host.run(['click', panel + ' button[type=submit]']);
  await choose(host, 'combobox', 'Action');
  await choose(host, 'option', 'Remove bot');
  await choose(host, 'combobox', 'Target bot');
  await Promise.all(
    [host, guest].map((page) => until(page, bots + '===' + String(before + 1)))
  );
  // Close both lists so the next Escape action reaches the in-game dialog.
  for (const page of [host, guest]) await page.run(['press', 'Escape']);
  verify(
    true,
    'A host sandbox command added the same bot to both peer rosters'
  );
  const confirmed =
    "Number(document.querySelector('[data-testid=hud-net-confirmed]')?.textContent)";
  const beforeReload = await host.evaluate<number>(confirmed);
  await guest.run(['reload']);
  await Promise.all(
    [guest, host].map((page) =>
      until(page, confirmed + '>' + String((beforeReload ?? 0) + 30))
    )
  );
  await guest.run(['press', 'Escape']);
  await guest.run(['click', panel + ' button']);
  await choose(guest, 'combobox', 'Ação');
  await choose(guest, 'option', 'Eliminar robô');
  await choose(guest, 'combobox', 'Robô de destino');
  await until(guest, bots + '===' + String(before + 1));
  await guest.run(['press', 'Escape']);
  verify(true, 'The sandbox bot and confirmed ticks survived a guest reload');
}

// spec: docs/specs/ui/classic-menu.md#lobby-invites
/** Checks a copied lobby URL from a browser profile that has never opened the game. */
async function shareLink(root: string, locked: boolean) {
  const host = createBrowser({ realDisplay: true });
  const visitor = createBrowser({ realDisplay: true });
  const pages = [host, visitor];
  const roomName = 'Share ' + crypto.randomUUID().slice(0, 8);
  try {
    await createRoom(host, root, roomName, locked);
    await host.evaluate(
      `Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { async writeText(text) { window.__shared = text; } }
      }); true`
    );
    await host.run(['click', '[data-share-lobby]']);
    await until(host, "String(window.__shared).startsWith('http')");
    const link = await host.evaluate<string>('window.__shared');
    if (!link) throw new Error('Missing lobby invite');
    verify(
      new URL(link).origin === new URL(root).origin,
      'Share copied an absolute link to this app'
    );
    verify(!link.includes('invite-test'), 'Invite omitted the room password');
    await visitor.run(['open', link]);
    await visitor.run(['set', 'viewport', '800', '600']);
    if (locked) {
      await until(visitor, "!!document.querySelector('input[type=password]')");
      verify(true, 'Locked invite requested its password');
      await visitor.run(['fill', 'input[type=password]', 'invite-test']);
      await visitor.run(['press', 'Enter']);
    }
    await until(
      visitor,
      "[...document.querySelectorAll('button')].some(b=>/^(Ready|Pronto)$/.test(b.getAttribute('aria-label') ?? '') && !b.disabled)"
    );
    await Promise.all(
      pages.map((page) =>
        until(
          page,
          "document.querySelectorAll('.classic-room-name').length===2"
        )
      )
    );
    verify(
      true,
      locked
        ? 'A fresh guest joined the shared room with its password'
        : 'A fresh guest joined the shared room directly'
    );
  } catch (error) {
    for (const page of pages)
      console.error(
        await page.evaluate<string>(
          'document.body?.innerText.slice(-1800) ?? location.href'
        )
      );
    throw error;
  } finally {
    await Promise.allSettled(pages.map((page) => page.run(['close'])));
  }
}

/** Starts a playable round with one human and returns to the same room. */
// spec: docs/specs/ui/classic-menu.md#match-return
async function soloRound(root: string, managedRelay: boolean) {
  const host = createBrowser({ realDisplay: true });
  const viewer = spectatorBrowser(managedRelay);
  const roomName = 'Solo ' + crypto.randomUUID().slice(0, 8);
  try {
    await createRoom(host, root, roomName, false);
    const wind = '[role=checkbox][aria-label=Wind]';
    await until(
      host,
      "document.querySelector('[data-share-lobby]')?.disabled===false"
    );
    await host.evaluate(`(() => {
      const share = document.querySelector('[data-share-lobby]');
      const observer = new MutationObserver(() => { share.dataset.blinked = 'true'; });
      observer.observe(share, {attributes: true, attributeFilter: ['disabled']});
      window.__finishRoomEdit = () => {
        observer.disconnect();
        return share.isConnected && !share.disabled && !share.dataset.blinked;
      };
    })()`);
    await host.run(['click', wind]);
    await until(
      host,
      "document.querySelector('[aria-label=Wind]')?.getAttribute('aria-checked')==='false'"
    );
    verify(
      (await host.evaluate<boolean>('window.__finishRoomEdit()')) === true,
      'Share stayed enabled and mounted during the wind change'
    );
    await click(host, 'Ready');
    await until(
      host,
      "document.querySelector('button[aria-label=Start]')?.disabled===false"
    );
    await click(host, 'Start');
    await until(
      host,
      "/^[0-9a-f]{32}$/.test(new URLSearchParams(location.search).get('match')) && /^#watch=[a-f0-9]{64}(?:&relay=%2Fclassic-relay)?$/.test(location.hash) && [...new URLSearchParams(location.search).keys()].every(k => k === 'version' || k === 'match')"
    );
    if (managedRelay)
      verify(
        (await host.evaluate<string>(
          "new URLSearchParams(location.hash.slice(1)).get('relay')"
        )) === '/classic-relay',
        'The hosted solo invitation selects the encrypted relay'
      );
    verify(true, 'The solo round address shares a watch-only fragment');
    const clock =
      "Number.parseFloat(document.querySelector('[data-clock]')?.textContent)";
    await until(host, clock + '>0');
    const seconds = await host.evaluate<number>(clock);
    await until(host, clock + '>0 && ' + clock + '<' + String(seconds));
    await watchRound(host, viewer);
    await host.run(['press', 'Escape']);
    await click(host, 'Exit level');
    await click(host, 'YES');
    await until(
      host,
      "document.querySelectorAll('.classic-results tbody tr').length===1"
    );
    await checkResultsLayout(host);
    await until(
      host,
      "document.querySelector('[data-menu-value=GameLobbyServerName]')?.textContent.trim()===" +
        JSON.stringify(roomName)
    );
    await until(
      viewer,
      "!document.querySelector('[data-spectator] canvas') && document.querySelector('[data-spectator] [role=status]')?.textContent.includes('unavailable')"
    );
    verify(true, 'The spectator disconnected when the player left the match');
    verify(true, 'One guest played a round and returned to the same room');
  } catch (error) {
    console.error(
      await host.evaluate<string>('document.body.innerText.slice(-1800)')
    );
    throw error;
  } finally {
    await Promise.all([host.run(['close']), viewer.run(['close'])]);
  }
}

/** Rows of the match scoreboard as team, then name and score text with digits removed (scores advance). */
const scoreboard =
  "[...document.querySelectorAll('li[data-team]')].map(row => row.dataset.team + '|' + row.textContent.replace(/[0-9]/g, '')).sort()";
/** The advancing turn clock, in seconds. */
const turnClock =
  "Number.parseFloat(document.querySelector('[data-clock]')?.textContent)";
/** Whether one chat log shows the text. */
const logHas = (text: string) =>
  "[...document.querySelectorAll('[role=log]')].some(log => log.textContent.includes(" +
  JSON.stringify(text) +
  '))';

/**
 * Opens a player's public URL in an independent browser and verifies the spectator runs the real match view: a
 * WebGPU game canvas whose scoreboard and clock advance with the player's, the same participants and no bots, no
 * player controls, public chat both ways, team chat never shown, and no effect on the player's progress or seat.
 */
// spec: docs/specs/networking/classic-directory.md#live-spectators
async function watchRound(player: Browser, viewer: Browser) {
  const address = await player.evaluate<string>('location.href');
  if (!address) throw new Error('Missing public match address');
  const before = await player.evaluate<string[]>(scoreboard);
  const seats = await player.evaluate<string[]>('Object.keys(localStorage)');
  await viewer.run(['open', address]);
  await until(
    viewer,
    "(() => { const c = document.querySelector('[data-spectator] canvas'); return !!c && c.width > 0 && c.getContext('webgpu') !== null; })()"
  );
  verify(
    (await viewer.evaluate<boolean>(
      "!document.querySelector('video') && !!document.querySelector('[data-spectator] canvas')"
    )) === true,
    'The visitor runs the WebGPU game canvas, not a video stream'
  );
  // Participants: the same rows (count, teams, names), which a bot or a seat for the visitor would change.
  await until(
    viewer,
    'JSON.stringify(' +
      scoreboard +
      ') === ' +
      JSON.stringify(JSON.stringify(before))
  );
  verify(
    (before?.length ?? 0) > 0,
    'The spectator scoreboard shows the same participants and count, with no bots or extra seat'
  );
  // Timing: both clocks advance and agree.
  const first = await viewer.evaluate<number>(turnClock);
  await until(viewer, turnClock + '>0 && ' + turnClock + '<' + String(first));
  const [seen, played] = await Promise.all([
    viewer.evaluate<number>(turnClock),
    player.evaluate<number>(turnClock)
  ]);
  verify(
    seen !== undefined && played !== undefined && Math.abs(seen - played) <= 3,
    'The spectator clock advances within 3 s of the player clock'
  );
  // No player controls: no debug tab and no weapon, power or aim elements; keys do nothing to the match.
  verify(
    (await viewer.evaluate<boolean>(
      "!document.querySelector('[data-testid=hud-debug-toggle]') && !['Inventory', 'PowerBar', 'AimDirection'].some(name => document.querySelector('[data-hud-element=' + name + ']'))"
    )) === true,
    'The spectator HUD has no weapon, power, aim or debug controls'
  );
  for (const key of ['Space', 'F9', 'w', 'y', 'Escape']) {
    await viewer.run(['press', key]);
  }
  verify(
    (await viewer.evaluate<boolean>(
      "!document.querySelector('input[aria-label=\"Chat message\"]') && !document.querySelector('[data-testid=hud-debug-toggle]')"
    )) === true,
    'Player keys, F9 and the team chat key do nothing for the spectator'
  );
  // Spectator-only keys: the trajectory preview starts on, `T` toggles it, `C` toggles the free camera.
  /** Page expression reading the on/off text of one spectator key row. */
  const keyState = (label: string) =>
    "[...document.querySelectorAll('[data-testid=hud-spectator-keys] li')].find(li => li.textContent.includes(" +
    JSON.stringify(label) +
    '))?.textContent.trim().split(": ")[1]';
  /** Waits until the key row's state reads `value`. */
  const keyIs = async (label: string, value: string) => {
    await until(viewer, keyState(label) + '===' + JSON.stringify(value));
  };
  await keyIs('Trajectory preview', 'on');
  await keyIs('Free camera', 'off');
  await viewer.run(['press', 't']);
  await keyIs('Trajectory preview', 'off');
  await viewer.run(['press', 't']);
  await keyIs('Trajectory preview', 'on');
  await viewer.run(['press', 'c']);
  await keyIs('Free camera', 'on');
  await viewer.run(['press', 'c']);
  await keyIs('Free camera', 'off');
  verify(true, 'C toggles the free camera and T the default-on trajectory');
  // Public chat both ways.
  const run = crypto.randomUUID().slice(0, 6);
  const input = 'input[aria-label="Chat message"]';
  await player.run(['press', 'u']);
  await exchangeChat(player, viewer, input, 'public-from-player ' + run);
  await viewer.run(['press', 'u']);
  await exchangeChat(viewer, player, input, 'public-from-viewer ' + run);
  const speaker = await player.evaluate<string>(
    "([...document.querySelectorAll('[role=log] *')].find(node => node.children.length === 0 && node.textContent.includes('public-from-viewer " +
      run +
      "'))?.textContent ?? '').split(':')[0]"
  );
  verify(
    !!speaker && !(before ?? []).some((row) => row.includes(speaker)),
    'The spectator speaks under its own nickname, not a participant name'
  );
  // Team chat is excluded: the player sees its own team line, the later public line arrives, the team line never does.
  await player.run(['press', 'y']);
  await player.run(['fill', input, 'team-only ' + run]);
  await player.run(['press', 'Enter']);
  await until(player, logHas('team-only ' + run));
  await player.run(['press', 'u']);
  await exchangeChat(player, viewer, input, 'after-team ' + run);
  verify(
    (await viewer.evaluate<boolean>(
      '!(' + logHas('team-only ' + run) + ')'
    )) === true,
    'Team-only chat never reached the spectator'
  );
  // The player's progress and seat are untouched.
  const after = await player.evaluate<string[]>(scoreboard);
  const kept = await player.evaluate<string[]>('Object.keys(localStorage)');
  verify(
    JSON.stringify(after) === JSON.stringify(before) &&
      JSON.stringify(kept) === JSON.stringify(seats) &&
      (await viewer.evaluate<boolean>(
        "!Object.keys(localStorage).some(key => key.endsWith('.room'))"
      )) === true,
    'The spectator added no participant or room seat'
  );
  const clock = await player.evaluate<number>(turnClock);
  await until(
    player,
    turnClock + '>0 && ' + turnClock + '<' + String(clock ?? 0)
  );
  verify(true, 'The player match kept advancing while watched');
}

if (import.meta.main) {
  await enterHarness('classic-menu', 600);
  const output = resolve(process.argv[3] ?? '../../work/classic-menu-cycle');
  await mkdir(output, { recursive: true });
  try {
    if (process.argv.includes('--solo')) {
      await soloRound(
        process.argv[2] ?? 'http://127.0.0.1:4321/',
        process.argv.includes('--relay')
      );
    } else if (process.argv.includes('--share')) {
      const root = process.argv[2] ?? 'http://127.0.0.1:4321/';
      await shareLink(root, false);
      await shareLink(root, true);
    } else
      await cycle(
        process.argv[2] ?? 'http://127.0.0.1:4321/',
        output,
        process.argv.includes('--sandbox'),
        process.argv.includes('--relay')
      );
    console.log('PASS classic-menu');
  } catch (error) {
    console.error(
      'FAIL classic-menu',
      error instanceof Error ? error.message : String(error)
    );
    process.exitCode = 1;
  }
}
