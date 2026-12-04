// spec: docs/specs/release/offline.md#solo-offline
import { createBrowser } from './browser.ts';
import { enterHarness } from './harness-lifecycle.ts';

await enterHarness('offline-play', 1800);
const url = process.argv[2];
if (!url) throw new Error('Pass the URL of a staged release.');
// The released login and onboarding screens are part of this flow (T-549).
const page = createBrowser({ onboarded: false, realDisplay: true });
const ready = '[data-release-cache=ready]';
/** Waits for a mounted state marker, including the deliberately hidden cache status. */
const waitFor = (selector: string, timeout: string) =>
  page.run([
    'wait',
    '--fn',
    `Boolean(document.querySelector(${JSON.stringify(selector)}))`,
    '--timeout',
    timeout
  ]);
/** A fresh tab enters through the released login screen before the main menu appears. */
const enterMenu = async () => {
  await waitFor(
    '[data-login-mode], [data-onboarding-choice], [data-release-cache]',
    '380000'
  );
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
  await waitFor('[data-onboarding-choice], [data-release-cache]', '90000');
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
  await page.run(['click', 'button[style*="main_menu/b07"]']);
  for (const art of ['serverlist/b04', 'common/popup/b02'])
    await page.run(['click', `button[data-menu-art="${art}"]`]);
  await page.run([
    'wait',
    '--fn',
    "Number.parseFloat(document.querySelector('[data-clock]')?.textContent)>0",
    '--timeout',
    '75000'
  ]);
  if (
    !(await page.evaluate<boolean>(`(() => {
    const roster = JSON.parse(new URLSearchParams(history.state.setupSearch).get('roster'));
    return roster.length === 2 && roster[1].cpu === 'novice' && roster[0].team !== roster[1].team;
  })()`))
  )
    throw new Error('Expected an opposing CPU in the local match.');
  await page.run(['wait', '[data-testid=hud-wind-speed] .gui-glyph']);
  await page.run([
    'wait',
    '--fn',
    "document.querySelectorAll('[data-testid=hud-wind-unit] .gui-glyph').length === 4"
  ]);
};
/** Proves offline fetch, no-CORS image decoding and media seeking through the installed worker. */
const verifyOfflineFiles = async (materialUrl: string) => {
  const result = await page.evaluate<string[]>(`(async () => {
    if (navigator.onLine) throw new Error('Expected offline network');
    if (!navigator.serviceWorker.controller) throw new Error('Expected a controlling offline worker');
    const manifest = await (await fetch('/offline.json')).json();
    const files = manifest.files;
    const chosen = ['.ktx2', '.ktx2.glb'].map(suffix => files.find(f => f.url.endsWith(suffix)));
    chosen.push(files.find(f => f.url.includes('/sim/') && f.url.endsWith('.wasm')));
    for (const file of chosen) {
      const response = await fetch(file.url);
      const data = await response.arrayBuffer();
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)), b=>b.toString(16).padStart(2,'0')).join('');
      if (hash !== file.sha256) throw new Error('Offline integrity ' + file.url);
    }
    const image = new Image();
    image.src = files.find(f => f.url.endsWith('/impact_bold_italic_80000.png')).url;
    await image.decode();
    if (!image.naturalWidth) throw new Error('Offline font atlas did not decode');
    const media = files.find(f=>f.url.endsWith('.ogg'));
    const range = await fetch(media.url, {headers:{Range:'bytes=0-3'}});
    if (range.status !== 206 || await range.text() !== 'OggS') throw new Error('Offline media range failed');
    const map = await fetch(${JSON.stringify(materialUrl)});
    if (!map.ok || new Uint8Array(await map.arrayBuffer())[0] !== 0xab) throw new Error('Previously used material map missing offline');
    return chosen.map(f=>f.url);
  })()`);
  console.log(
    'OFFLINE cached KTX2, GLB, WASM, font atlas, Ogg range and used material map',
    result
  );
};

/** An explicit optional map request should populate only that file after normal installation. */
const warmMaterial = async () => {
  const result = await page.evaluate<string>(`(async () => {
    const manifest = await (await fetch('/offline.json')).json();
    const keys = async () => (await Promise.all((await caches.keys()).map(async name => (await caches.open(name)).keys()))).flat();
    if ((await keys()).some(r=>r.url.includes('/files/material-maps'))) throw new Error('Cold install fetched optional generated maps');
    const game = manifest.files.find(f=>f.url.endsWith('/game/manifest.json')).url;
    const files = (await (await fetch(game)).json()).files;
    const key = Object.keys(files).find(key=>key.startsWith('files/material-maps/') && key.endsWith('.ktx2'));
    const material = new URL(key,new URL(game,location.href)).href;
    const response = await fetch(material);
    if (!response.ok || !(await keys()).some(request=>request.url.split('?')[0] === material)) throw new Error('Demanded material map was not cached');
    return material;
  })()`);
  if (!result) throw new Error('Expected the demanded material URL');
  return result;
};

try {
  await page.run(['open', url]);
  await enterMenu();
  const finished = ready + ', [data-release-cache=failed]';
  while (
    !(await page.evaluate<boolean>(`!!document.querySelector('${finished}')`))
  ) {
    // Keep each browser command shorter than its socket timeout during a large release download.
    const count = await page.evaluate<number>(`(async () => {
      await new Promise(resolve => {
        const done = () => { observer.disconnect(); clearTimeout(timer); resolve(); };
        const observer = new MutationObserver(() => { if (document.querySelector('${finished}')) done(); });
        const timer = setTimeout(done, 12000);
        observer.observe(document.body,{childList:true,subtree:true,attributes:true});
      });
      const names = await caches.keys();
      const name = names.find(name=>name.startsWith('botzin-offline-'));
      return name ? (await (await caches.open(name)).keys()).length : 0;
    })()`);
    console.log('DOWNLOAD cached release files', count);
  }
  if (!(await page.evaluate<boolean>(`!!document.querySelector('${ready}')`)))
    throw new Error('The download did not finish.');
  if (
    await page.evaluate<boolean>(
      "!!document.querySelector('.classic-offline, [data-offline-action]')"
    )
  )
    throw new Error('Offline preparation rendered a banner or install button.');
  await page.run(['tab', 'new', '--label', 'takeover', url]);
  await enterMenu();
  await waitFor(ready, '90000');
  await page.run(['tab', 't1']);
  await page.run(['wait', '[data-duplicate-session]']);
  await page.run(['tab', 'takeover']);
  await page.run(['network', 'route', '**/classic-directory', '--abort']);
  await page.run(['reload']);
  await waitFor(ready, '90000');
  if (!(await page.evaluate<boolean>('navigator.onLine')))
    throw new Error(
      'Expected the browser to be online during the directory outage.'
    );
  await launchSolo();
  await page.run(['open', url]);
  await enterMenu();
  await waitFor(ready, '90000');
  const material = await warmMaterial();
  await page.run(['set', 'offline', 'on']);
  await page.run(['reload']);
  await waitFor(ready, '90000');
  await verifyOfflineFiles(material);
  await launchSolo();
  console.log(
    'PASS offline-play: complete download, tab takeover, advancing solo clock during a directory outage and after offline reload'
  );
} finally {
  await page.run(['close']);
}
