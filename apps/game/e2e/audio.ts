// T-079 oracle, browser part: the match plays the original's sounds for the events the simulation reports (dev server
// only: the sounds are served from `work/`, spec: docs/specs/release/versions.md#static-release-staging). A Web Audio spy installed in the page records every
// `AudioBufferSourceNode.start()` with the buffer it plays and the graph downstream of it (PannerNode and its
// distances, or none for a 2D sound). The expected sounds come from the original's scripts, not from the audio table:
//   * `shotFired` (SingleCannon): `SingleCannonFireSound`, `singlecannon_firing.ogg`, `AudioClose3d` (3D, reference
//     distance 10, max 30, no loop), at the shooter (`singlecannon.cs:1-5`, `:279`; `audioProfiles.cs:21-28`)
//   * `explosion`: `SingleCannonExplosionSound`, `singlecannon_explosion.ogg`, `AudioDefault3d` (3D, 20 / 60, no
//     loop), at the explosion (`singlecannon.cs:11-15`, `:23`; `audioProfiles.cs:13-20`)
//   * `clockWarning`: `AudioClockEnding`, `gui/timeout.ogg`, `Audio2DClient` (2D, no loop)
//     (`base/client/audioProfiles.cs:20-24`, `base/client/game.cs:21-25`)
//   * `killed`: `PlayerExplosionSound`, `bot_explosion.ogg`, `AudioClose3d`, 1 s later (`player.cs:1362`), asserted
//     when the run reaches a kill
//   * `damaged`, `turnStarted`, `spawned`, `windChanged`, `gameOver`: nothing (no sound call, see `audio-table.ts`)
// T-142 adds the bot's footsteps and the booby trap:
//   * a footstep is `FootLightHardSound`, `player/footfall.ogg`, `AudioClose3d` (3D, 10 / 30, no loop) at the bot, played
//     when the bot's action thread passes a foot trigger of `run`, `back`, `strafeL` or `strafeR`
//     (`player.cs:136-140`, `:662`; stock `Player::updateActionThread`/`playFootstepSound`); the run holds `W` so the bot runs
//   * `boobyTrapExploded`: `BoobyTrapExplosionSound`, `singlecannon_explosion.ogg`, `AudioDefault3d`, at the item
//     (`item.cs:133-145`, `:228`)
// T-080 adds the mission's own sounds. The expected values are parsed by the test from the original's scripts
// (`work/scripts/decompiled/base/data/missions/world_1.mis`: every `AudioEmitter`'s position, profile, volume,
// reference and maximum distance, `is3D`, `isLooping`, and `MissionInfo.track`; `base/server/audioProfiles.cs`: the
// profile's file), never from `src/scenes/match/data/ambient-table.ts`:
//   * each emitter starts its profile's file as a looping source at the emitter's position (the scene mapping), through
//     a PannerNode with the emitter's own distances when `is3D`, or with no panner when it is 2D, at the emitter's volume
//     (the sim channel is 1.0), or at 0 when the listener at the start is at or beyond its maximum distance
//   * the track starts the `MissionInfo.track` file, looping, 2D, at 0.6 (`$pref::Audio::channelVolume1`,
//     `base/client/defaults.cs:52`), at most 3 s after the player was created (`base/client/mission.cs:19`)
// Each expected buffer is decoded again by the test, at the sample rate the page's context chose, and compared by
// length, channel count and a checksum of its samples. The first key press stands for the user gesture the browser
// needs before it lets audio start.
import { fileURLToPath } from 'node:url';

import type { Browser } from './browser.ts';

/** One check's verdict. */
export type AudioCheck = {
  readonly detail: string;
  readonly name: string;
  readonly ok: boolean;
};

const BOOT_TIMEOUT_MS = 60_000;
const POLL_MS = 150;
export const READY =
  "window.botzin?.match !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'";
const FRAMEWORK_BANNER =
  /\[vite\] (connecting|connected)|Download the React DevTools/;
const SCRIPTS = fileURLToPath(
  new URL('../../../work/scripts/decompiled/base/', import.meta.url)
);
/** The original's `$pref::Audio::channelVolume1` (music), `base/client/defaults.cs:52`. */
export const MUSIC_CHANNEL_VOLUME = 0.6;
/** `schedule("3000", "0", "playMusic", $MusicTrack)`, `base/client/mission.cs:19`. */
export const MUSIC_DELAY_S = 3;
/** Ticks the match is stepped before the run gives up on seeing a clock warning (one 32 ms tick each). */
const MAX_TICKS = 12_000;
/** Ticks `W` is held for the footsteps (3.2 s of running, about 18 m). */
const RUN_TICKS = 100;

/** The sounds the checks expect, by the original's profile: file under the dev route and its description. */
const EXPECTED = {
  AudioClockEnding: { file: 'gui/timeout.ogg', panner: null },
  FootLightHardSound: {
    file: 'player/footfall.ogg',
    panner: { max: 30, ref: 10 }
  },
  PlayerExplosionSound: {
    file: 'player/bot_explosion.ogg',
    panner: { max: 30, ref: 10 }
  },
  SingleCannonExplosionSound: {
    file: 'weapons/singlecannon_explosion.ogg',
    panner: { max: 60, ref: 20 }
  },
  SingleCannonFireSound: {
    file: 'weapons/singlecannon_firing.ogg',
    panner: { max: 30, ref: 10 }
  }
} as const;

export type Fingerprint = {
  channels: number;
  length: number;
  rate: number;
  sum: number;
};
export type Start = Fingerprint & {
  at: number;
  gain: number;
  graph: {
    destination: boolean;
    panner: null | {
      max: number;
      model: string;
      position: number[];
      ref: number;
      rolloff: number;
    };
  };
  listener: number[];
  loop: boolean;
  now: number;
};
/** One `AudioEmitter` read from the mission file. */
type Emitter = {
  file: string;
  is3D: boolean;
  isLooping: boolean;
  maxDistance: number;
  name: string;
  position: number[];
  referenceDistance: number;
  volume: number;
};
type Run = {
  expected: Record<string, Fingerprint>;
  expectedFiles: Record<string, Fingerprint>;
  /** Where each bot was, in Torque coordinates, on every tick its action thread was a foot-trigger sequence. */
  runners: number[][];
  seen: Seen[];
  starts: Start[];
};
type Seen = {
  at: null | number[];
  botPosition: null | number[];
  id: number;
  kind: string;
};

/** The value of `key = "..."` in one object's text. */
const field = (block: string, key: string) =>
  new RegExp(`^\\s*${key} = "([^"]*)";`, 'mu').exec(block)?.[1];

/** Reads the mission's emitters and music track, and each profile's file, from the original's scripts. */
export const readMission = async (mission: string) => {
  const text = await Bun.file(`${SCRIPTS}data/missions/${mission}.mis`).text();
  const profiles = await Bun.file(`${SCRIPTS}server/audioProfiles.cs`).text();
  const files = new Map(
    [
      ...profiles.matchAll(
        /datablock AudioProfile\((\w+)\) \{[^}]*?fileName = "~\/data\/sound\/([^"]+)"/gu
      )
    ].map((match) => [match[1] ?? '', match[2] ?? ''])
  );
  const emitters = [
    ...text.matchAll(/new AudioEmitter\((\w+)\) \{([^}]*)\};/gu)
  ].map((match): Emitter => {
    const block = match[2] ?? '';

    return {
      file: files.get(field(block, 'profile') ?? '') ?? '',
      is3D: field(block, 'is3D') === '1',
      isLooping: field(block, 'isLooping') === '1',
      maxDistance: Number(field(block, 'maxDistance')),
      name: match[1] ?? '',
      position: (field(block, 'position') ?? '').split(' ').map(Number),
      referenceDistance: Number(field(block, 'referenceDistance')),
      volume: Number(field(block, 'volume'))
    };
  });
  const track =
    /MissionInfo\) \{[^}]*?track = "base\/data\/sound\/([^"]+)"/u.exec(
      text
    )?.[1];

  return { emitters, track };
};

/** The page code that fingerprints a decoded buffer: shape and a position-weighted sum of its first samples. */
export const FINGERPRINT = `(buffer) => {
  const data = buffer.getChannelData(0);
  let sum = 0;
  for (let i = 0; i < Math.min(data.length, 8192); i += 1) sum += data[i] * ((i % 97) + 1);
  return {
    channels: buffer.numberOfChannels, length: buffer.length, rate: buffer.sampleRate,
    sum: Math.round(sum * 1000) / 1000
  };
}`;

/** The spy: records every `start()` with the nodes downstream of the source (patched before any node exists). */
export const INSTALL_SPY = `(() => {
  const fingerprint = ${FINGERPRINT};
  const edges = new Map();
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...rest) {
    if (!edges.has(this)) edges.set(this, []);
    edges.get(this).push(to);
    return connect.call(this, to, ...rest);
  };
  window.__audioSpy = [];
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...args) {
    const seen = new Set();
    let panner = null;
    let destination = false;
    let gain = 1;
    const walk = (node) => {
      if (seen.has(node)) return;
      seen.add(node);
      if (node instanceof GainNode) gain *= node.gain.value;
      if (node instanceof PannerNode) {
        panner = {
          max: node.maxDistance, model: node.distanceModel,
          position: [node.positionX.value, node.positionY.value, node.positionZ.value],
          ref: node.refDistance, rolloff: node.rolloffFactor
        };
      }
      if (node instanceof AudioDestinationNode) destination = true;
      for (const next of edges.get(node) ?? []) walk(next);
    };
    walk(this);
    window.__audioSpy.push({
      ...fingerprint(this.buffer), at: args[0] ?? 0, gain, graph: { destination, panner },
      listener: [this.context.listener.positionX.value, this.context.listener.positionY.value, this.context.listener.positionZ.value],
      loop: this.loop, now: this.context.currentTime
    });
    return start.apply(this, args);
  };
})()`;

/** Polls a page expression until it is truthy. */
export const waitFor = async (
  browser: Browser,
  expression: string,
  what: string
) => {
  const deadline = Date.now() + BOOT_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (await browser.evaluate<unknown>(expression)) {
      return;
    }

    await Bun.sleep(POLL_MS);
  }

  throw new Error(`timed out waiting for ${what}`);
};

/** Whether two numbers agree to a tolerance of float32 round-off. */
export const near = (a: number, b: number) => Math.abs(a - b) < 1e-3;

/** The original's channel mix in percent (`base/client/defaults.cs:51-53`): master 100, music 60, effects 100. */
const ORIGINAL_MIX = { master: 100, music: 60, sim: 100 };

/**
 * Stores the original's mix as the browser profile's device volumes before the match loads. Fresh profiles start every
 * volume at 25% (owner, 2026-11-27, 4f884e6a; spec: docs/specs/game/engine/audio.md#player-volumes), and the match
 * scales each sound by the saved volume over that mix; these checks pin the per-sound gains of the original's own
 * mix, as `scenes/match/audio.test.ts` does. It writes the device-wide key and every player profile's `device` field.
 */
export const storeOriginalMix = async (browser: Browser, url: string) => {
  await browser.run(['open', new URL('/robots.txt', url).href]);
  await browser.evaluate(
    `(() => { const mix = ${JSON.stringify(ORIGINAL_MIX)}; const keys = ['botzin.classic.device.v1']; for (let i = 0; i < localStorage.length; i += 1) { const key = localStorage.key(i); if (key !== null && key.startsWith('botzin.player.v1.') && key.endsWith('.device')) keys.push(key); } for (const key of keys) { let value = {}; try { const old = JSON.parse(localStorage.getItem(key) ?? '{}'); if (old && typeof old === 'object' && !Array.isArray(old)) value = old; } catch {} localStorage.setItem(key, JSON.stringify({ ...value, ...mix })); } return keys.length; })()`
  );
};

/** All the audio checks. */
export const audioChecks = async (browser: Browser, url: string) => {
  const checks: AudioCheck[] = [];
  /** Records one check. */
  const add = (name: string, ok: boolean, detail: string) => {
    checks.push({ detail, name, ok });
  };

  const mission = await readMission('world_1');
  const ambientFiles = [
    ...new Set([
      ...mission.emitters.map((emitter) => emitter.file),
      ...(mission.track === undefined ? [] : [mission.track]),
      // T-110: the blimp's `SFX_Dirigible` (`script:base/server/audioProfiles.cs:132`).
      'levels/rockets_loop.ogg'
    ])
  ];

  await browser.run(['set', 'viewport', '1280', '720']);
  await storeOriginalMix(browser, url);
  await browser.run(['open', `${url}?match&debug&clock=manual&script=fire`]);
  await waitFor(browser, READY, 'the match to be ready');
  await browser.evaluate(INSTALL_SPY);
  // The gesture: a key that is not the trigger (the space bar), so the script alone decides when the shot is fired.
  await browser.run(['press', 'Shift']);

  const run = await browser.evaluate<Run>(`(async () => {
    const fingerprint = ${FINGERPRINT};
    const m = window.botzin.match;
    const seen = new Map();
    const runners = [];
    // The bot runs while the key is held (\`default.bind.cs\`: W is the forward move, T-140): the footsteps' source.
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
    for (let i = 0; i < ${String(MAX_TICKS)}; i += 1) {
      // W is held for the first ${String(RUN_TICKS)} ticks only: a bot that runs on forever leaves the map and dies instead of firing.
      if (i === ${String(RUN_TICKS)}) window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
      m.advance(32);
      const s = m.snapshot();
      for (const e of s.entities) {
        if (e.kind === 'bot' && [2, 3, 4, 5].includes(e.bodySequence)) runners.push(e.curr.position);
      }
      for (const e of s.events) {
        if (seen.has(e.id)) continue;
        const bot = 'botId' in e.event ? s.entities.find((x) => x.id === e.event.botId) : undefined;
        seen.set(e.id, {
          at: 'position' in e.event ? e.event.position : null,
          botPosition: bot ? bot.curr.position : null,
          id: e.id, kind: e.event.kind
        });
      }
      const kinds = [...seen.values()].map((e) => e.kind);
      if (kinds.includes('clockWarning') && kinds.includes('explosion')) break;
    }
    await new Promise((resolve) => setTimeout(resolve, 2500));
    const expected = {};
    const rate = window.__audioSpy[0]?.rate ?? 48000;
    for (const [name, file] of Object.entries(${JSON.stringify(Object.fromEntries(Object.entries(EXPECTED).map(([name, { file }]) => [name, file])))})) {
      const bytes = await (await fetch('/__dev/sound/' + file)).arrayBuffer();
      expected[name] = fingerprint(await new OfflineAudioContext(2, 1, rate).decodeAudioData(bytes));
    }
    const expectedFiles = {};
    for (const file of ${JSON.stringify(ambientFiles)}) {
      const bytes = await (await fetch('/__dev/sound/' + file)).arrayBuffer();
      expectedFiles[file] = fingerprint(await new OfflineAudioContext(2, 1, rate).decodeAudioData(bytes));
    }
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
    return { expected, expectedFiles, runners, seen: [...seen.values()], starts: window.__audioSpy };
  })()`);

  const seen = run?.seen ?? [];
  const starts = run?.starts ?? [];
  const expected = run?.expected ?? {};
  const expectedFiles = run?.expectedFiles ?? {};
  const kinds = seen.map((entry) => entry.kind);
  /** The starts that played the given file's buffer. */
  const playingFile = (file: string) => {
    const want = expectedFiles[file];

    return want === undefined
      ? []
      : starts.filter(
          (start) =>
            start.length === want.length &&
            start.channels === want.channels &&
            near(start.sum, want.sum)
        );
  };

  /** The starts that played the given original profile's buffer. */
  const playing = (profile: keyof typeof EXPECTED) => {
    const want = expected[profile];

    return want === undefined
      ? []
      : starts.filter(
          (start) =>
            start.length === want.length &&
            start.channels === want.channels &&
            near(start.sum, want.sum)
        );
  };
  /** Scene position of a Torque one: (x, y, z) is (x, z, -y), the terrain mesh's mapping. */
  const scene = (position: null | number[]) =>
    position === null
      ? []
      : [position[0] ?? 0, position[2] ?? 0, -(position[1] ?? 0)];
  /** Whether a start sounds from `position` with the profile's 3D distances (or as 2D when `panner` is null). */
  const matches = (
    start: Start,
    profile: keyof typeof EXPECTED,
    position: null | number[]
  ) => {
    const panner = EXPECTED[profile].panner;
    const actual = start.graph.panner;

    if (panner === null) {
      return actual === null && !start.loop && start.graph.destination;
    }

    return (
      actual !== null &&
      !start.loop &&
      start.graph.destination &&
      actual.model === 'inverse' &&
      actual.ref === panner.ref &&
      actual.max === panner.max &&
      actual.rolloff === 1 &&
      scene(position).every((value, axis) =>
        near(value, actual.position[axis] ?? Infinity)
      )
    );
  };

  /** One check per event kind: every event of the kind has a start of the profile's file at its anchor. */
  const perEvent = (
    kind: string,
    profile: keyof typeof EXPECTED,
    anchor: (entry: Seen) => null | number[],
    delayMs: number
  ) => {
    const events = seen.filter((entry) => entry.kind === kind);
    const wanted = playing(profile);
    const unmatched = events.filter(
      (entry) =>
        !wanted.some(
          (start) =>
            matches(start, profile, anchor(entry)) &&
            near(start.at - start.now, delayMs / 1000)
        )
    );

    return { events: events.length, started: wanted.length, unmatched };
  };

  const shot = perEvent(
    'shotFired',
    'SingleCannonFireSound',
    (e) => e.botPosition,
    0
  );
  const blast = perEvent(
    'explosion',
    'SingleCannonExplosionSound',
    (e) => e.at,
    0
  );
  // `BoobyTrapExplosionSound` is the same file as the SingleCannon's: a trap that went off adds one start of it.
  const trap = perEvent(
    'boobyTrapExploded',
    'SingleCannonExplosionSound',
    (e) => e.at,
    0
  );
  const clock = perEvent('clockWarning', 'AudioClockEnding', () => null, 0);
  const kill = perEvent(
    'killed',
    'PlayerExplosionSound',
    (e) => e.botPosition,
    1000
  );

  add(
    'audio: each shotFired starts singlecannon_firing.ogg as a 3D AudioClose3d sound (ref 10, max 30, no loop) at the shooter',
    shot.events >= 1 &&
      shot.unmatched.length === 0 &&
      shot.started === shot.events,
    JSON.stringify({ ...shot, unmatched: shot.unmatched.slice(0, 2) })
  );
  add(
    'audio: each explosion starts singlecannon_explosion.ogg as a 3D AudioDefault3d sound (ref 20, max 60, no loop) at the explosion',
    blast.events >= 1 &&
      blast.unmatched.length === 0 &&
      blast.started === blast.events + trap.events,
    JSON.stringify({
      ...blast,
      trapEvents: trap.events,
      unmatched: blast.unmatched.slice(0, 2)
    })
  );
  add(
    'audio: each boobyTrapExploded (when the run reaches one) starts singlecannon_explosion.ogg as a 3D AudioDefault3d sound at the item',
    trap.unmatched.length === 0,
    JSON.stringify({ ...trap, unmatched: trap.unmatched.slice(0, 2) })
  );
  // The footsteps: a bot that runs (T-149's sequences 2 to 5) steps with `FootLightHardSound`, a 3D AudioClose3d sound,
  // at the bot's place on a tick its thread was a foot-trigger sequence.
  const steps = playing('FootLightHardSound');
  const stepsAtBots = steps.filter(
    (start) =>
      start.graph.panner !== null &&
      start.graph.panner.model === 'inverse' &&
      start.graph.panner.ref === 10 &&
      start.graph.panner.max === 30 &&
      !start.loop &&
      (run?.runners ?? []).some((position) =>
        scene(position).every((value, axis) =>
          near(value, start.graph.panner?.position[axis] ?? Infinity)
        )
      )
  );

  add(
    "audio: a running bot's footsteps start footfall.ogg as a 3D AudioClose3d sound (ref 10, max 30, no loop) at the bot, and only while its thread is run, back or a strafe",
    steps.length >= 1 && stepsAtBots.length === steps.length,
    JSON.stringify({
      atBots: stepsAtBots.length,
      runnerTicks: run?.runners.length ?? 0,
      steps: steps.length
    })
  );
  add(
    'audio: the clock warning starts gui/timeout.ogg as a 2D Audio2DClient sound (no panner, no loop)',
    clock.events >= 1 &&
      clock.unmatched.length === 0 &&
      clock.started === clock.events,
    JSON.stringify({ ...clock, unmatched: clock.unmatched.slice(0, 2) })
  );
  add(
    'audio: a kill, when the run reaches one, starts bot_explosion.ogg 1 s later as AudioClose3d at the bot',
    kill.unmatched.length === 0 && kill.started === kill.events,
    JSON.stringify({ ...kill, unmatched: kill.unmatched.slice(0, 2) })
  );

  const oneShots = starts.filter((start) => !start.loop);
  const loops = starts.filter((start) => start.loop);
  /** Scene position of a Torque one, as `scene` does for a nullable position. */
  const sceneOf = (position: number[]) => [
    position[0] ?? 0,
    position[2] ?? 0,
    -(position[1] ?? 0)
  ];
  /** Per emitter of the mission file: the loop starts of its file at its position with its distances and volume. */
  const emitterProblems = mission.emitters.flatMap((emitter) => {
    const candidates = playingFile(emitter.file).filter((start) => start.loop);
    const wanted = sceneOf(emitter.position);
    const found = candidates.filter((start) => {
      const panner = start.graph.panner;

      if (!emitter.is3D) {
        return panner === null && near(start.gain, emitter.volume);
      }

      if (panner === null) {
        return false;
      }

      const distance = Math.hypot(
        ...wanted.map(
          (value, axis) => value - (start.listener[axis] ?? Infinity)
        )
      );

      return (
        wanted.every((value, axis) =>
          near(value, panner.position[axis] ?? Infinity)
        ) &&
        panner.model === 'inverse' &&
        panner.ref === emitter.referenceDistance &&
        panner.max === emitter.maxDistance &&
        near(start.gain, distance >= emitter.maxDistance ? 0 : emitter.volume)
      );
    });

    return emitter.isLooping && found.length >= 1 ? [] : [emitter.name];
  });
  const track = mission.track;
  const music =
    track === undefined
      ? []
      : playingFile(track).filter(
          (start) =>
            start.loop &&
            start.graph.panner === null &&
            near(start.gain, MUSIC_CHANNEL_VOLUME) &&
            start.at - start.now >= -1e-3 &&
            start.at - start.now <= MUSIC_DELAY_S + 1e-3
        );

  add(
    'audio: every world_1.mis AudioEmitter starts its profile file as a loop at its position with its own volume and distances (2D with no panner; 3D through an inverse PannerNode, silent at or beyond its max distance)',
    mission.emitters.length === 8 &&
      emitterProblems.length === 0 &&
      // The emitters, the music track, and the blimp's engine loop (T-110, `PlayAudio(0, SFX_Dirigible)`, a moving 3D loop).
      loops.length === mission.emitters.length + 2,
    JSON.stringify({
      emitters: mission.emitters.length,
      loops: loops.length,
      problems: emitterProblems
    })
  );
  // T-110: `PlayAudio(0, SFX_Dirigible)` is `levels/rockets_loop.ogg` as `AudioActorHalfLooping3d` (ref 50, max 100, volume 1,
  // `script:base/server/audioProfiles.cs:69-76,132-137`), a loop through an inverse PannerNode that follows the blimp.
  const blimp = playingFile('levels/rockets_loop.ogg').filter(
    (start) =>
      start.loop &&
      start.graph.panner?.model === 'inverse' &&
      start.graph.panner.ref === 50 &&
      start.graph.panner.max === 100 &&
      near(start.gain, 1)
  );

  add(
    "audio: the blimp's engine loop starts once as a 3D AudioActorHalfLooping3d sound (ref 50, max 100, volume 1, looping)",
    blimp.length === 1,
    JSON.stringify({ blimp: blimp.length })
  );
  add(
    'audio: the MissionInfo track (bgm/world_1.ogg) starts once, looping, as a 2D music-channel sound (gain 0.6) within 3 s',
    track === 'bgm/world_1.ogg' && music.length === 1,
    JSON.stringify({ music: music.length, track })
  );

  const silent = new Set([
    'damaged',
    'gameOver',
    'spawned',
    'turnStarted',
    'windChanged'
  ]);
  // T-150: `Weapon::onUse` plays `WeaponUseSound` (`weapon.cs:51-52`) when the scripted tray press mounts the weapon.
  const sounding = new Set([
    'boobyTrapExploded',
    'clockWarning',
    'explosion',
    'killed',
    'shotFired',
    'weaponEquipped'
  ]);
  const expectedStarts =
    seen.filter((entry) => sounding.has(entry.kind)).length + steps.length;

  add(
    'audio: events the original plays nothing for start nothing (every start is accounted for by a sounding event or a footstep)',
    oneShots.length === expectedStarts &&
      seen.some((entry) => silent.has(entry.kind)),
    `${String(oneShots.length)} one-shot starts, ${String(expectedStarts)} sounding events and footsteps; kinds ${JSON.stringify([...new Set(kinds)])}`
  );

  const consoleJson = JSON.parse(await browser.run(['console', '--json'])) as {
    data?: { messages?: unknown[] };
  };
  const errorsJson = JSON.parse(await browser.run(['errors', '--json'])) as {
    data?: { errors?: unknown[] };
  };
  const messages = (consoleJson.data?.messages ?? []).filter(
    (message) => !FRAMEWORK_BANNER.test(JSON.stringify(message))
  );

  add(
    'audio: console and page errors are empty',
    messages.length === 0 && (errorsJson.data?.errors ?? []).length === 0,
    JSON.stringify({ errors: errorsJson.data?.errors, messages }).slice(0, 400)
  );

  return checks;
};
