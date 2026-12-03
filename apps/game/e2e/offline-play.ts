// spec: docs/specs/release/offline.md#solo-offline
import { createBrowser } from './browser.ts';
import { enterHarness } from './harness-lifecycle.ts';

await enterHarness('offline-play', 600);
const url = process.argv[2];
if (!url) throw new Error('Pass the URL of a staged release.');
// The released login and onboarding screens are part of this flow (T-549).
const page = createBrowser({ onboarded: false, realDisplay: true });
const ready = '[data-offline-action=solo]:not(:disabled)';
/** A fresh tab enters through the released login screen before the solo controls appear. */
const enterMenu = async () => {
  await page.run([
    'wait',
    '[data-login-mode], [data-offline-action]',
    '--timeout',
    '380000'
  ]);
  if (
    await page.evaluate<boolean>(
      "!!document.querySelector('[data-login-mode]')"
    )
  ) {
    const guest = await page.evaluate<string>(
      "document.documentElement.lang === 'pt-BR' ? 'CONVIDADO' : 'GUEST'"
    );
    await page.run([
      'find',
      'role',
      'button',
      'click',
      '--name',
      guest ?? 'GUEST',
      '--exact'
    ]);
  }
  // spec: docs/specs/ui/classic-menu.md#onboarding
  // A profile that has not chosen a starting experience gets the onboarding screen next (T-549).
  if (
    await page.evaluate<boolean>(
      "!!document.querySelector('[data-onboarding-choice]')"
    )
  )
    await page.run(['click', '[data-onboarding-choice=classic]']);
};
/** Verifies a downloaded solo match advances and draws the wind speed and unit from its pinned fonts. */
const launchSolo = async () => {
  await page.run(['click', ready]);
  await page.run([
    'wait',
    '--fn',
    "Number.parseFloat(document.querySelector('[data-clock]')?.textContent)>0",
    '--timeout',
    '75000'
  ]);
  await page.run(['wait', '[data-testid=hud-wind-speed] .gui-glyph']);
  await page.run([
    'wait',
    '--fn',
    "document.querySelectorAll('[data-testid=hud-wind-unit] .gui-glyph').length === 4"
  ]);
};
try {
  await page.run(['open', url]);
  await enterMenu();
  const download = '[data-offline-action=download]';
  await page.run(['wait', ready + ', ' + download]);
  if (await page.evaluate<boolean>(`!!document.querySelector('${download}')`))
    await page.run(['click', download]);
  await page.run([
    'wait',
    ready + ', [data-offline-action=retry]',
    '--timeout',
    '380000'
  ]);
  if (!(await page.evaluate<boolean>(`!!document.querySelector('${ready}')`)))
    throw new Error('The download did not finish.');
  if (
    await page.evaluate<boolean>(
      "!!document.querySelector('.classic-offline, [data-offline-action=install]')"
    )
  )
    throw new Error('Offline preparation rendered a banner or install button.');
  await page.run(['tab', 'new', '--label', 'takeover', url]);
  await enterMenu();
  await page.run(['wait', ready]);
  await page.run(['tab', 't1']);
  await page.run(['wait', '[data-duplicate-session]']);
  await page.run(['tab', 'takeover']);
  await page.run(['network', 'route', '**/classic-directory', '--abort']);
  await page.run(['reload']);
  await page.run(['wait', ready]);
  if (!(await page.evaluate<boolean>('navigator.onLine')))
    throw new Error(
      'Expected the browser to be online during the directory outage.'
    );
  await launchSolo();
  await page.run(['open', url]);
  await enterMenu();
  await page.run(['wait', ready]);
  await page.run(['set', 'offline', 'on']);
  await page.run(['reload']);
  await page.run(['wait', ready]);
  await launchSolo();
  console.log(
    'PASS offline-play: complete download, tab takeover, advancing solo clock during a directory outage and after offline reload'
  );
} finally {
  await page.run(['close']);
}
