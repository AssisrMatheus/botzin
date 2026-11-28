// spec: docs/specs/game/engine/shader-warm-up.md#rules
// spec: docs/specs/game/engine/audio.md#decoding
// T-371: isolated development measurements on one headed, muted agent-browser session.
// T-503: `stage` mode counts late WebGPU render pipelines across scripted multi-bot, multi-weapon combat.
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { PROFILES } from '../src/scenes/match/data/audio-table.ts';
import { WEAPON_PROJECTILES } from '../src/scenes/match/data/weapon-presentation.ts';
import { createBrowser } from './browser.ts';
import { devCache } from './dev-cache.ts';
import { enterHarness, trackProcess } from './harness-lifecycle.ts';
import { gamePageUrl } from './page-url.ts';

/**
 * Reads Chrome's own log (CDP `Log.entryAdded`), which carries browser interventions such as the autoplay warning and
 * which the page-console capture of `agent-browser console` does not.
 */
const readChromeLog = async (cdpUrl: string) => {
  const entries: string[] = [];
  const endpoint = new URL(cdpUrl);
  const targets = (await (
    await fetch('http://' + endpoint.host + '/json/list')
  ).json()) as {
    type: string;
    url: string;
    webSocketDebuggerUrl: string;
  }[];
  const page = targets.find(
    (target) => target.type === 'page' && target.url.startsWith('http://127.')
  );
  if (page === undefined) throw new Error('no page target');
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise<void>((resolve, reject) => {
    /** The socket opened. */
    socket.onopen = () => {
      resolve();
    };
    /** The socket failed. */
    socket.onerror = () => {
      reject(new Error('cdp connection failed'));
    };
  });
  let next = 0;
  const waiting = new Map<number, () => void>();
  /** Collects Chrome log entries and answers. */
  socket.onmessage = (event) => {
    const message = JSON.parse(String(event.data)) as {
      id?: number;
      method?: string;
      params?: { entry?: { text?: string } };
    };
    if (message.id !== undefined) waiting.get(message.id)?.();
    if (message.method === 'Log.entryAdded')
      entries.push(String(message.params?.entry?.text));
  };
  /** Sends one CDP command. */
  const send = (method: string) =>
    new Promise<void>((resolve) => {
      next += 1;
      waiting.set(next, resolve);
      socket.send(JSON.stringify({ id: next, method, params: {} }));
    });
  await send('Log.enable');

  return {
    /** Closes the CDP socket. */
    close: () => {
      socket.close();
    },
    entries
  };
};

/** Chrome's autoplay intervention text. */
const AUTOPLAY = /AudioContext was not allowed to start|autoplay/i;
await enterHarness('t371-measurement', 300);
const mode = process.argv[2];
if (
  !['audio', 'bundle', 'off', 'on', 'pipelines', 'stage'].includes(mode ?? '')
)
  throw new Error('expected audio, bundle, on, off, pipelines or stage');
if (mode === 'bundle') {
  // WHY: the scan must read the tree it is run on, never a stale `dist/`.
  const build = Bun.spawn(['bun', 'run', 'build'], {
    stderr: 'inherit',
    stdout: 'ignore'
  });
  if ((await build.exited) !== 0) throw new Error('production build failed');
  const files = new Bun.Glob('**/*.js').scan({
    cwd: 'dist',
    onlyFiles: true
  });
  let count = 0;
  for await (const file of files) {
    count += 1;
    const source = await Bun.file(`dist/${file}`).text();
    if (/warm-up ms|first 60 frame cpuMs|skipWarmUp|skipwarmup/.test(source))
      throw new Error(`development measurement shipped in ${file}`);
  }
  if (count === 0) throw new Error('no production bundle');
  console.log('PASS t371 production bundle excludes measurement');
  process.exit(0);
}
const reservation = Bun.serve({
  /** Reserve a port without serving content. */
  fetch: () => new Response(),
  port: 0
});
const port = reservation.port;
if (port === undefined) throw new Error('no port');
await reservation.stop(true);
const cache = devCache(port);
const server = trackProcess(
  Bun.spawn(
    [
      'bun',
      'run',
      'dev',
      '--host',
      '127.0.0.1',
      '--ignore-lock',
      '--port',
      String(port),
      '--config',
      'e2e/astro.e2e.config.mjs'
    ],
    {
      env: { ...process.env, ...cache.env, ASTRO_TELEMETRY_DISABLED: '1' },
      stderr: 'ignore',
      stdout: 'ignore'
    }
  )
);
const url = gamePageUrl(port);
// WHY: rule 1 asks whether a pipeline is still compiled after `activate`. An init script counts every WebGPU pipeline
// creation and stamps the count at the warm-up log line and around the first rAF callbacks after it.
const PIPELINE_COUNTER = `
Error.stackTraceLimit = 60;
const descriptorKey = (d, name) => {
  if (!d) return name + ':none';
  if (name.includes('Compute')) return 'compute:' + String(d.label || '');
  const targets = d.fragment && d.fragment.targets
    ? d.fragment.targets.map((t) => (t ? { format: t.format, blend: t.blend ?? null, writeMask: t.writeMask ?? null } : null))
    : null;
  const depth = d.depthStencil
    ? {
        format: d.depthStencil.format,
        depthWriteEnabled: d.depthStencil.depthWriteEnabled ?? null,
        depthCompare: d.depthStencil.depthCompare ?? null,
        stencilFront: d.depthStencil.stencilFront ?? null,
        stencilBack: d.depthStencil.stencilBack ?? null
      }
    : null;
  const multisample = d.multisample
    ? {
        count: d.multisample.count ?? 1,
        mask: d.multisample.mask ?? 0xffffffff,
        alphaToCoverageEnabled: d.multisample.alphaToCoverageEnabled ?? false
      }
    : { count: 1, mask: 0xffffffff, alphaToCoverageEnabled: false };
  const primitive = d.primitive
    ? {
        topology: d.primitive.topology ?? 'triangle-list',
        stripIndexFormat: d.primitive.stripIndexFormat ?? null,
        frontFace: d.primitive.frontFace ?? 'ccw',
        cullMode: d.primitive.cullMode ?? 'none'
      }
    : { topology: 'triangle-list', stripIndexFormat: null, frontFace: 'ccw', cullMode: 'none' };
  return JSON.stringify({ targets, depth, multisample, primitive });
};
const warmKeys = new Set();
window.__pipes = { total: 0, atWarmUpEnd: null, frames: [], late: [], warmDescriptorCount: 0 };
for (const name of ['createRenderPipeline', 'createRenderPipelineAsync', 'createComputePipeline', 'createComputePipelineAsync']) {
  const original = GPUDevice.prototype[name];
  GPUDevice.prototype[name] = function (...args) {
    window.__pipes.total += 1;
    const key = descriptorKey(args[0], name);
    if (window.__pipes.atWarmUpEnd === null) {
      warmKeys.add(key);
      window.__pipes.warmDescriptorCount = warmKeys.size;
    } else {
      window.__pipes.late.push({
        name,
        label: args[0] && args[0].label ? String(args[0].label) : '',
        descriptor: key,
        recreation: warmKeys.has(key),
        stack: new Error().stack.split('\\n').filter((line) => line.includes('/src/')).slice(0, 8).map((line) => line.replace(/https?:\\/\\/[^/]+/, '').trim()).join(' | ')
      });
    }
    if (args[0] && String(args[0].label).startsWith('renderPipeline_RenderPipeline'))
      (window.__pipes.quads = window.__pipes.quads || []).push({ at: window.__pipes.atWarmUpEnd === null ? 'warm' : 'late', label: args[0].label, targets: JSON.stringify(args[0].fragment && args[0].fragment.targets), ms: JSON.stringify(args[0].multisample), ds: JSON.stringify(args[0].depthStencil), prim: JSON.stringify(args[0].primitive), frag: args[0].fragment && args[0].fragment.module && args[0].fragment.module.label });
    return original.apply(this, args);
  };
}
const info = console.info;
console.info = function (...args) {
  if (args[0] === 'warm-up ms') window.__pipes.atWarmUpEnd = window.__pipes.total;
  return info.apply(this, args);
};
const raf = window.requestAnimationFrame.bind(window);
window.requestAnimationFrame = (callback) => raf((time) => {
  const pipes = window.__pipes;
  if (pipes.atWarmUpEnd === null || pipes.frames.length >= 8) return callback(time);
  const before = pipes.total;
  const result = callback(time);
  pipes.frames.push([before, pipes.total]);
  return result;
});
`;
// The stage mode's weapons (`T503_ITEMS`, comma separated; T-505). The engineering weapons override `onExplode` with an empty
// callback (`packages/sim/src/engineering.rs`), so they are not required to explode: TeleportGun must show its teleport effect
// and a fading bot instead, and WallPistol a deployed wall (a `staticShape` with its id).
const stageItems = (
  process.env.T503_ITEMS ?? 'SingleCannon,DualCannon,LightRocketLauncher'
)
  .split(',')
  .filter((item) => item.length > 0);
const ENGINEERING = new Set([
  'DecoyProducer',
  'GuidedTeleport',
  'TeleportGun',
  'WallPistol'
]);
const explodingItems = stageItems.filter(
  (item) =>
    !ENGINEERING.has(item) &&
    (WEAPON_PROJECTILES as Record<string, undefined | { explosion: string }>)[
      item
    ]?.explosion !== ''
);
const wallItems = stageItems.filter((item) => item === 'WallPistol');
const teleportItems = stageItems.filter((item) => item === 'TeleportGun');
if (mode === 'pipelines' || mode === 'stage') {
  const script = join(tmpdir(), `t371-${mode}-init.js`);
  await Bun.write(script, PIPELINE_COUNTER);
  process.env.AGENT_BROWSER_INIT_SCRIPTS = script;
}
const browser = createBrowser();
try {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    try {
      if ((await fetch(url)).ok) break;
    } catch {
      /* server starting */
    }
    if (Date.now() > deadline) throw new Error('server timeout');
    await Bun.sleep(150);
  }
  const openUrl =
    mode === 'stage'
      ? `${url}?match&type=sandbox&debug&warmupmetrics&clock=manual&roster=Bot01Shape,Bot02Shape&items=${stageItems.join(',')}&bots=2&script=fire&aim=enemy&shots=20`
      : `${url}?match&debug&warmupmetrics${mode === 'off' ? '&skipwarmup' : ''}`;
  await browser.run(['open', openUrl]);
  if (mode === 'stage') {
    const readyDeadline = Date.now() + 90_000;
    let ready = false;
    while (Date.now() < readyDeadline) {
      ready =
        (await browser.evaluate<boolean>(
          "Boolean(window.botzin?.match !== undefined && window.botzin?.sim !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready' && window.__pipes?.atWarmUpEnd !== null)"
        )) ?? false;
      if (ready) break;
      await Bun.sleep(200);
    }
    if (!ready) {
      const diag = await browser.evaluate(
        "({ match: window.botzin?.match !== undefined, sim: window.botzin?.sim !== undefined, status: document.querySelector('[data-testid=hud-status]')?.textContent ?? null, pipes: window.__pipes ?? null, body: document.body?.innerText?.slice(0, 300) ?? '' })"
      );
      const cons = await browser.run(['console', '--json']).catch(() => '');
      throw new Error(
        `timed out waiting for stage match ready: diag=${JSON.stringify(diag)} console=${cons.slice(0, 500)}`
      );
    }
    await browser.evaluate(`(() => {
      window.__stage = {
        boobySpawned: false,
        botDefs: [],
        carePackages: [],
        damaged: 0,
        destroyed: 0,
        destroyedSent: false,
        done: false,
        driveAtStep: -1,
        explosions: [],
        faded: false,
        feedback: [],
        walls: 0,
        healthSpawned: false,
        killedSent: false,
        kills: 0,
        lastTurn: -1,
        seenEvents: [],
        step: 0,
        switchedTurn: -1,
        tail: 0,
        targetBot0: null,
        targetBot1: null,
        teleports: 0,
        turnCount: 0,
        weaponsFired: []
      };
      return true;
    })()`);
    const STAGE_CHUNK = `(async () => {
      const m = window.botzin.match;
      const sim = window.botzin.sim;
      const net = window.botzin.net;
      const st = window.__stage;
      const seen = new Set(st.seenEvents);
      const botDefs = new Set(st.botDefs);
      const carePackages = new Set(st.carePackages);
      const weaponsFired = new Set(st.weaponsFired);
      const explosions = new Set(st.explosions);
      const feedback = new Set(st.feedback);
      const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
      const pressDigit = (digit) => {
        const init = { bubbles: true, code: 'Digit' + String(digit), key: String(digit) };
        window.dispatchEvent(new KeyboardEvent('keydown', init));
        window.dispatchEvent(new KeyboardEvent('keyup', init));
      };
      const recordEvents = (events) => {
        for (const ev of events) {
          if (seen.has(ev.id)) continue;
          seen.add(ev.id);
          if (ev.event.kind === 'shotFired') weaponsFired.add(ev.event.weaponId);
          if (ev.event.kind === 'explosion') explosions.add(ev.event.weaponId);
          if (ev.event.kind === 'killed') st.kills += 1;
          if (ev.event.kind === 'destroyed') st.destroyed += 1;
          if (ev.event.kind === 'damaged') st.damaged += 1;
          if (ev.event.kind === 'combatFeedback') feedback.add(ev.event.feedback);
          if (ev.event.kind === 'teleportEffect') st.teleports += 1;
        }
      };
      for (let i = 0; i < 25 && !st.done && st.step < 800; i += 1) {
        st.step += 1;
        m.advance(96);
        await frame();
        const s = m.snapshot();
        for (const e of s.entities) {
          if (e.kind === 'bot' && e.defId) botDefs.add(e.defId);
          if (e.kind === 'bot' && e.opacity > 0 && e.opacity < 1) st.faded = true;
          if (e.kind === 'staticShape' && e.defId === 'WallPistol') st.walls = Math.max(st.walls, 1);
          if (e.kind === 'item') carePackages.add(e.id);
        }
        if (s.hud.phase === 'active' && st.switchedTurn !== s.hud.turnNum) {
          st.switchedTurn = s.hud.turnNum;
          st.turnCount += 1;
          const slot = (st.turnCount - 1) % ${String(stageItems.length)};
          if (slot > 0) pressDigit(slot + 1);
        }
        recordEvents(net?.events?.() ?? []);
        recordEvents(s.events);
        const weaponsReady = weaponsFired.size >= ${String(stageItems.length)} && explosions.size >= ${String(explodingItems.length)} && (${String(teleportItems.length)} === 0 || (st.teleports >= 1 && st.faded)) && (${String(wallItems.length)} === 0 || st.walls >= 1);
        if (!st.boobySpawned && (weaponsReady || st.step >= 720)) {
          const alive = sim.bots().filter((b) => b.life === 'alive');
          if (alive.length >= 1) {
            st.targetBot0 = alive[0].id;
            st.targetBot1 = alive[1]?.id ?? null;
            sim.spawnItemNear(st.targetBot0, 'BoobyTrap', [0, 0, 0]);
            st.boobySpawned = true;
            st.driveAtStep = st.step;
          }
        }
        if (st.boobySpawned && !st.healthSpawned && st.step >= st.driveAtStep + 4) {
          const target = sim.bots().find((b) => b.id === st.targetBot0 && b.life === 'alive')
            ?? sim.bots().find((b) => b.life === 'alive');
          if (target) {
            st.targetBot0 = target.id;
            sim.spawnItemNear(target.id, 'HealthPack', [0, 0, 0]);
          }
          st.healthSpawned = true;
        }
        if (st.healthSpawned && !st.killedSent && st.step >= st.driveAtStep + 8) {
          const target = sim.bots().find((b) => b.id === st.targetBot0 && b.life === 'alive')
            ?? sim.bots().find((b) => b.life === 'alive');
          if (target) sim.kill(target.id);
          st.killedSent = true;
        }
        if (st.killedSent && !st.destroyedSent && st.step >= st.driveAtStep + 12) {
          const target = sim.bots().find((b) => b.id === st.targetBot1 && b.life === 'alive')
            ?? sim.bots().find((b) => b.life === 'alive');
          if (target) sim.destroy(target.id);
          st.destroyedSent = true;
        }
        const hasHeal = feedback.has('heal') || feedback.has('healthPack');
        const hasDamageFeedback = feedback.has('damage') || feedback.has('boobyTrap');
        const covered =
          botDefs.size >= 2 &&
          weaponsReady &&
          st.kills >= 1 &&
          st.destroyed >= 1 &&
          carePackages.size >= 1 &&
          hasHeal &&
          hasDamageFeedback;
        if (covered) {
          st.tail += 1;
          if (st.tail >= 15) st.done = true;
        }
        if (s.hud.phase === 'over') {
          st.tail += 1;
          if (st.tail >= 15) st.done = true;
        }
      }
      st.seenEvents = [...seen];
      st.botDefs = [...botDefs];
      st.carePackages = [...carePackages];
      st.weaponsFired = [...weaponsFired];
      st.explosions = [...explosions];
      st.feedback = [...feedback];
      return { done: st.done, step: st.step };
    })()`;
    for (let chunk = 0; chunk < 35; chunk += 1) {
      const progress = await browser.evaluate<{ done: boolean; step: number }>(
        STAGE_CHUNK
      );
      if (progress === undefined || progress.done || progress.step >= 800)
        break;
    }
    const stageState = await browser.evaluate<{
      botDefs: string[];
      carePackages: number[];
      damaged: number;
      destroyed: number;
      explosions: string[];
      faded: boolean;
      feedback: string[];
      kills: number;
      step: number;
      teleports: number;
      walls: number;
      weaponsFired: string[];
    }>('window.__stage');
    const pipes = await browser.evaluate<{
      atWarmUpEnd: null | number;
      late: {
        descriptor: string;
        label: string;
        name: string;
        recreation: boolean;
        stack: string;
      }[];
      total: number;
      warmDescriptorCount: number;
    }>('window.__pipes');
    if (stageState === undefined || pipes === undefined)
      throw new Error('missing stage state or pipeline counters');
    const newPipelines = pipes.late.filter((entry) => !entry.recreation);
    const recreations = pipes.late.filter((entry) => entry.recreation);
    console.log(
      'stage coverage',
      JSON.stringify({
        botDefs: stageState.botDefs,
        carePackages: stageState.carePackages.length,
        damaged: stageState.damaged,
        destroyed: stageState.destroyed,
        explosions: stageState.explosions,
        feedback: stageState.feedback,
        kills: stageState.kills,
        steps: stageState.step,
        weaponsFired: stageState.weaponsFired
      })
    );
    console.log(
      'stage pipelines',
      JSON.stringify({
        atWarmUpEnd: pipes.atWarmUpEnd,
        newCount: newPipelines.length,
        recreationCount: recreations.length,
        total: pipes.total,
        warmDescriptorCount: pipes.warmDescriptorCount
      })
    );
    for (const entry of recreations) {
      console.log(
        `recreated_pipeline label=${entry.label || '<unlabeled>'} stack=${entry.stack}`
      );
    }
    for (const entry of newPipelines) {
      console.log(
        `new_pipeline label=${entry.label || '<unlabeled>'} name=${entry.name} descriptor=${entry.descriptor} stack=${entry.stack}`
      );
    }
    const rosterWeapons = stageItems;
    const missingCoverage: string[] = [];
    if (stageState.botDefs.length < 2) missingCoverage.push('bots');
    if (
      rosterWeapons.some((weapon) => !stageState.weaponsFired.includes(weapon))
    )
      missingCoverage.push('weapons_fired');
    if (
      explodingItems.some((weapon) => !stageState.explosions.includes(weapon))
    )
      missingCoverage.push('explosions');
    if (
      teleportItems.length > 0 &&
      (stageState.teleports < 1 || !stageState.faded)
    )
      missingCoverage.push('teleport');
    if (wallItems.length > 0 && stageState.walls < 1)
      missingCoverage.push('wall');
    if (stageState.kills < 1) missingCoverage.push('kills');
    if (stageState.destroyed < 1) missingCoverage.push('destroyed');
    if (stageState.carePackages.length < 1)
      missingCoverage.push('care_packages');
    if (
      !stageState.feedback.includes('heal') &&
      !stageState.feedback.includes('healthPack')
    )
      missingCoverage.push('heal_feedback');
    if (
      !stageState.feedback.includes('damage') &&
      !stageState.feedback.includes('boobyTrap')
    )
      missingCoverage.push('damage_feedback');
    const covered = missingCoverage.length === 0;
    const ok = covered && newPipelines.length === 0;
    const summary = [
      ok ? 'PASS' : 'FAIL',
      't503 stage',
      `new_pipelines=${String(newPipelines.length)}`,
      `recreations=${String(recreations.length)}`,
      `warm=${String(pipes.atWarmUpEnd ?? 0)}`,
      `total=${String(pipes.total)}`,
      `bots=${stageState.botDefs.join(',') || 'none'}`,
      `weapons_fired=${stageState.weaponsFired.join(',') || 'none'}`,
      `explosions=${stageState.explosions.join(',') || 'none'}`,
      `teleports=${String(stageState.teleports)} faded=${String(stageState.faded)} walls=${String(stageState.walls)}`,
      `kills=${String(stageState.kills)}`,
      `destroyed=${String(stageState.destroyed)}`,
      `care_packages=${String(stageState.carePackages.length)}`,
      `feedback=${stageState.feedback.join(',') || 'none'}`,
      ...(covered ? [] : [`missing=${missingCoverage.join(',')}`]),
      ...(newPipelines.length === 0
        ? []
        : [
            `labels=${newPipelines.map((entry) => entry.label || '<unlabeled>').join(',')}`
          ])
    ].join(' ');
    console.log(summary);
    if (!ok) process.exitCode = 1;
  } else if (mode !== 'audio') {
    let output = '';
    while (Date.now() < deadline + 120000) {
      output = await browser.run(['console', '--json']);
      if (output.includes('first 60 frame cpuMs')) break;
      await Bun.sleep(500);
    }
    if (!output.includes('first 60 frame cpuMs'))
      throw new Error(`no frame metrics: ${output}`);
    const messages = (
      JSON.parse(output) as {
        data: { messages: { args: { value?: unknown }[]; text: string }[] };
      }
    ).data.messages;
    const warm = messages.find((entry) => entry.text.startsWith('warm-up ms'));
    const frames = messages.find((entry) =>
      entry.text.startsWith('first 60 frame cpuMs')
    );
    const samples = JSON.parse(String(frames?.args[1]?.value)) as number[];
    if (
      samples.length !== 60 ||
      samples.some((sample) => !Number.isFinite(sample)) ||
      warm?.args[3]?.value !== (mode === 'off')
    )
      throw new Error('invalid warm-up or frame report');
    console.log(
      `PASS t371 measurement ${String(mode)} warm_ms=${String(warm.args[1]?.value)} max_cpu_ms=${String(Math.max(...samples))}`
    );
    console.log('console', output);
    if (mode === 'pipelines')
      console.log(
        'pipelines',
        JSON.stringify(await browser.evaluate('window.__pipes'))
      );
  } else {
    const files = [
      ...new Set(Object.values(PROFILES).map((profile) => profile.file))
    ];
    const chrome = await readChromeLog(
      (await browser.run(['get', 'cdp-url'])).trim()
    );
    const decoded = await browser.evaluate(`(async () => {
      const files = ${JSON.stringify(files)};
      const offline = new OfflineAudioContext(2, 1, 44100);
      const buffers = [];
      for (const file of files) {
        const response = await fetch('/__dev/sound/' + file);
        if (!response.ok) throw new Error(file + ': HTTP ' + response.status);
        buffers.push(await offline.decodeAudioData(await response.arrayBuffer()));
      }
      window.__t371 = { buffers, files, state: 'decoded', beforeGesture: navigator.userActivation.hasBeenActive };
      window.addEventListener('keydown', () => {
        const ctx = new AudioContext();
        const analyser = ctx.createAnalyser();
        analyser.connect(ctx.destination);
        let ended = 0;
        for (const buffer of buffers) {
          const source = ctx.createBufferSource();
          source.buffer = buffer;
          source.connect(analyser);
          source.onended = () => { ended++; source.disconnect(); };
          source.start(0, 0, Math.min(buffer.duration, 0.25));
        }
        let peak = 0;
        const data = new Float32Array(analyser.fftSize);
        const sample = () => {
          analyser.getFloatTimeDomainData(data);
          for (const value of data) peak = Math.max(peak, Math.abs(value));
          if (ended < buffers.length) requestAnimationFrame(sample);
          else { window.__t371.result = { ended, peak, state: ctx.state }; analyser.disconnect(); void ctx.close(); }
        };
        requestAnimationFrame(sample);
      }, { once: true });
      return { count: buffers.length, beforeGesture: navigator.userActivation.hasBeenActive };
    })()`);
    const before = await browser.run(['console', '--json']);
    // The decode finished before any gesture: Chrome's log must hold no autoplay warning for it.
    const warnedByDecode = chrome.entries.filter((text) => AUTOPLAY.test(text));
    // Positive control, same page and run: a realtime context before the gesture must put the warning in the same log.
    await browser.evaluate(`(() => {
      const control = new AudioContext();
      const source = control.createBufferSource();
      source.buffer = control.createBuffer(1, 1, 44100);
      source.connect(control.destination);
      source.start();
      window.__t371control = control;
      return control.state;
    })()`);
    for (
      let i = 0;
      i < 20 && !chrome.entries.some((t) => AUTOPLAY.test(t));
      i += 1
    )
      await Bun.sleep(100);
    const controlSeen = chrome.entries.some((text) => AUTOPLAY.test(text));
    await browser.run(['press', 'Space']);
    let result: unknown;
    while (Date.now() < deadline + 120000) {
      result = await browser.evaluate('window.__t371.result');
      if (result !== undefined && result !== null) break;
      await Bun.sleep(200);
    }
    const after = await browser.run(['console', '--json']);
    chrome.close();
    console.log('chrome log', JSON.stringify(chrome.entries));
    console.log(
      `autoplay warnings from offline decode: ${String(warnedByDecode.length)}; positive control seen: ${String(controlSeen)}`
    );
    console.log('audio decoded', JSON.stringify(decoded));
    console.log('audio result', JSON.stringify(result));
    console.log('console before', before);
    console.log('console after', after);
    const r = result as
      undefined | { ended?: number; peak?: number; state?: string };
    const d = decoded as
      undefined | { beforeGesture?: boolean; count?: number };
    const ok =
      d?.beforeGesture === false &&
      r?.ended === d.count &&
      (r?.peak ?? 0) > 0 &&
      r?.state === 'running' &&
      controlSeen &&
      warnedByDecode.length === 0;
    console.log(`${ok ? 'PASS' : 'FAIL'} t371 offline audio`);
    if (!ok) process.exitCode = 1;
  }
} finally {
  await browser.run(['close']).catch(() => undefined);
  server.kill();
  cache.remove();
}
