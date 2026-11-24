// spec: docs/specs/ui/classic-menu.md#local-player-profiles
import { createBrowser } from './browser.ts';
import { enterHarness } from './harness-lifecycle.ts';

/** Exercises two players sharing one localStorage, including closing and reopening the first player's tab. */
async function checkProfiles(url: string) {
  const page = createBrowser({ realDisplay: true });
  /** Clicks an exact English control through its accessible name. */
  const click = (name: string) =>
    page.run(['find', 'role', 'button', 'click', '--name', name, '--exact']);
  /** Waits for the rendered guest identity before reading the menu. */
  const nickname = async () => {
    await page.run([
      'wait',
      '--fn',
      "!!document.querySelector('[data-menu-value=PlayerNick]')?.textContent"
    ]);
    return page.evaluate<string>(
      "document.querySelector('[data-menu-value=PlayerNick]').textContent"
    );
  };
  /** The selected player must own the purchased missile and still have the chosen bot equipped. */
  const checkAvatar = async (restored: boolean) => {
    await click('Avatar');
    const bot = restored ? 'G1 SMARTY-M' : 'G1 BABYBOY';
    await page.run([
      'wait',
      '--fn',
      "document.querySelector('.classic-room-bot-image')?.alt === " +
        JSON.stringify(bot)
    ]);
    const owned = await page.evaluate<boolean>(
      '!!document.querySelector(\'.classic-inventory--avatar button[data-item-id="3"]\')'
    );
    if (owned !== restored)
      throw new Error('Inventory belongs to a different player');
    await click('Back');
  };
  /** Reads the setting through the same control a player operates. */
  const setting = async (toggle = false) => {
    await click('Options');
    await page.run(['click', '.classic-option-switch button']);
    const selector = '[role=checkbox][aria-label="Dynamic resolution"]';
    if (toggle) await page.run(['click', selector]);
    const result = await page.evaluate<string>(
      'document.querySelector(' +
        JSON.stringify(selector) +
        ').getAttribute("aria-checked")'
    );
    await click('Back');
    return result;
  };
  try {
    await page.run(['open', url]);
    const initial = await nickname();
    await page.run([
      'wait',
      '--fn',
      `(() => {
      const label = document.querySelector('[data-menu-value=PlayerNick] [data-fit-label] > span');
      const slot = label?.closest('[data-control]')?.getBoundingClientRect();
      const text = label?.getBoundingClientRect();
      return slot && text && text.top >= slot.top - 1 && text.bottom <= slot.bottom + 1;
    })()`
    ]);
    await click('Edit nickname');
    const field = '[role=dialog] input';
    await page.run(['fill', field, 'Discarded']);
    await click('Cancel');
    if ((await nickname()) !== initial)
      throw new Error('Cancel changed the nickname');
    await click('Edit nickname');
    await page.run(['fill', field, '   ']);
    await page.run([
      'wait',
      '--fn',
      "document.querySelector('[role=dialog] button[type=submit]')?.disabled"
    ]);
    await page.run(['fill', field, '  Joana  ']);
    await page.run(['press', 'Enter']);
    await page.run([
      'wait',
      '--fn',
      "document.querySelector('[data-menu-value=PlayerNick]')?.textContent === 'Joana'"
    ]);
    const first = await nickname();
    await click('Edit nickname');
    await page.run(['fill', field, 'Dismissed']);
    await page.run(['press', 'Escape']);
    await page.run([
      'wait',
      '--fn',
      "!document.querySelector('[role=dialog] input')"
    ]);
    if ((await nickname()) !== first)
      throw new Error('Escape changed the nickname');
    const changed = await setting(true);
    await click('Avatar');
    await page.run(['click', '.classic-shop-tile[data-item-id="3"]']);
    await click('Buy');
    await click('Yes');
    await page.run([
      'wait',
      '--fn',
      '!!document.querySelector(\'.classic-inventory--avatar button[data-item-id="3"]\')'
    ]);
    await page.run([
      'scrollintoview',
      '.classic-inventory--avatar button[data-item-id="18"]'
    ]);
    await page.run([
      'click',
      '.classic-inventory--avatar button[data-item-id="18"]'
    ]);
    await page.run([
      'wait',
      '--fn',
      "document.querySelector('.classic-room-bot-image')?.alt === 'G1 SMARTY-M'"
    ]);
    await click('Back');
    await page.run(['reload']);
    if ((await nickname()) !== first || (await setting()) !== changed)
      throw new Error('Reload lost player or settings');
    await checkAvatar(true);
    await page.run(['tab', 'new', '--label', 'second', url]);
    const second = await nickname();
    if (!second || second === first || (await setting()) === changed)
      throw new Error('Concurrent tabs share a player');
    await checkAvatar(false);
    await page.run(['tab', 'close', 't1']);
    await page.run(['tab', 'new', '--label', 'returning', url]);
    if ((await nickname()) !== first || (await setting()) !== changed)
      throw new Error('Reopening did not restore the saved player');
    await checkAvatar(true);
    await page.run(['tab', 'second']);
    if ((await nickname()) !== second)
      throw new Error('Restoring a profile replaced another active player');
    console.log(
      'PASS local profiles preserve guest, bot, purchased inventory and settings through reload and reopen, with independent simultaneous tabs'
    );
  } catch (error) {
    console.error(
      'Profile check screen',
      await page.evaluate(
        "({preview:document.querySelector('.classic-room-bot-image')?.alt, saved:Object.keys(localStorage).filter(k=>k.endsWith('.avatar') || k.endsWith('.recovery')).map(k=>({field:k.split('.').at(-1),bot:JSON.parse(localStorage.getItem(k)).bot,n:JSON.parse(localStorage.getItem(k)).items?.length})),menu:document.body.innerText.slice(-320)})"
      )
    );
    throw error;
  } finally {
    await page.run(['close']);
  }
}
if (import.meta.main) {
  await enterHarness('local-player-profile', 240);
  await checkProfiles(
    new URL('en/', process.argv[2] ?? 'http://127.0.0.1:4321/').href
  );
}
