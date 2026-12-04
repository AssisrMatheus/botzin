// The match's sound (T-079): driven only by the events and the camera entity of the snapshots the simulation writes. It
// holds no game rule (INV-STRUCTURE-005): which sound an event starts, and how (3D or 2D, volume, looping, distances), is
// `data/audio-table.ts`, the original's data with its citations. The engine owns the one `AudioContext` and the render kit
// plays (`render-kit/audio/`: voices, listener, loops); this module is the part that reads the sim: the choice of the
// cue for each event in `handleTick`, the bots' footsteps and water sounds, the mission's emitters and music, the thunder
// and the blimp's loop.
//
// Browsers refuse audio before a user gesture, and a context created before one logs a console warning, so the engine
// creates its context on the first `pointerdown` or `keydown`; events before then are not heard, as they would not be by
// any browser. When the match starts after that gesture the context exists already and everything below starts at once.
//
// The mission's ambient `AudioEmitter` loops and its music track (T-080, `data/ambient-table.ts`) start when the context
// exists: the emitters at once, the music after the original's 3 s `schedule` counted from the player's creation. A 3D
// emitter is kept so every tick can silence it at or beyond its maximum distance, as `alxUpdateMaxDistance` does.
import type { EntityView, Vec3 } from '@botzin/snapshot/types';

import { createLogger } from '@botzin/log/logger';

import type { EngineAudio } from '../../engine/audio-context.ts';
import type { PlayerSettings } from '../../engine/player-settings.ts';
import type {
  DistanceModel,
  FetchBytes,
  Sound
} from '../../render-kit/audio/sound-player.ts';
import type { WaterVolume } from '../../render-kit/effects/water-volume.ts';
import type { MissionSounds } from './audio/mission-audio.ts';
import type {
  LoopSlot,
  PlayerSoundSlots,
  ProfileName,
  WaterSoundSink
} from './audio/water-sounds.ts';
import type { Description } from './data/audio-table.ts';
import type { TickReport } from './sim/tick-driver.ts';

import { fileHashesFromIndex } from '../../engine/assets/file-hashes.ts';
import {
  GAME_FILES_BUNDLE,
  gameFileUrl
} from '../../engine/assets/game-files.ts';
import {
  devicePreferences,
  watchPreferences
} from '../../engine/device-preferences.ts';
import {
  onPlayerSettingsChange,
  readPlayerSettings,
  readSavedPlayerSettings
} from '../../engine/player-settings.ts';
import {
  ASSETS_BASE,
  assetsFolderUrl,
  BUILD_RELEASE
} from '../../engine/versions/build-versions.ts';
import {
  onPositionalAudioChange,
  positionalAudioOn,
  setPositionalAudioSetting
} from '../../render-kit/audio/audio-params.ts';
import {
  createSoundPlayer,
  fetchBytes
} from '../../render-kit/audio/sound-player.ts';
import { createFootstepTracker } from './audio/footsteps.ts';
import { moveListener } from './audio/listener.ts';
import { readMissionSounds } from './audio/mission-audio.ts';
import { createWaterSounds, playerSoundSlots } from './audio/water-sounds.ts';
import {
  CHANNEL_VOLUME,
  cuesFor,
  DESCRIPTIONS,
  MASTER_VOLUME,
  PROFILES
} from './data/audio-table.ts';
import { playerDefinitions, playerHeights } from './data/bot-presentation.ts';
import { FLIGHT_SOUNDS, namedBlock } from './data/weapon-presentation.ts';
import { createTriggerQueue } from './trigger-queue.ts';

const log = createLogger().scope('audio');

/** The dev route of the sounds (`dev-routes.mjs`). */
export const SOUND_BASE = gameFileUrl('sound/');

/** Where a bundle keeps sounds: an asset bundle's `data/sound/`, and the game files bundle's `sound/` route. */
// spec: docs/specs/game/engine/asset-bundles.md#game-files-bundle
const PACKED_SOUND_PATHS = ['/data/sound/', `/${GAME_FILES_BUNDLE}/sound/`];
const PERCENT = 100;

/** Resolves each requested cue against the build's pinned audio assets, including reused bundles. */
// spec: docs/specs/game/engine/audio.md#player-volumes
const packedSounds = (): FetchBytes => {
  const assets = BUILD_RELEASE.assets;
  let urls: Promise<ReadonlyMap<string, string>> | undefined;

  /** Reads the index and turns bundled asset paths into the sound table's relative paths. */
  const indexSounds = async () => {
    const base = assetsFolderUrl(ASSETS_BASE, document.baseURI);
    const index = new URL(`${assets}/index.json`, base).href;
    const files = await fileHashesFromIndex(index, assets, async (url) => {
      const response = await fetch(url);
      if (!response.ok)
        throw new Error(`audio manifest ${url}: ${String(response.status)}`);
      return response.json() as Promise<unknown>;
    });
    const sounds = new Map<string, string>();
    for (const url of files.keys()) {
      const path = new URL(url).pathname;
      for (const packedPath of PACKED_SOUND_PATHS) {
        const at = path.indexOf(packedPath);
        if (at !== -1)
          sounds.set(path.slice(at + packedPath.length).toLowerCase(), url);
      }
    }
    return sounds;
  };

  return async (file) => {
    try {
      urls ??= indexSounds();
      const url = (await urls).get(file.toLowerCase());
      return url === undefined
        ? new Error(`sound absent from pinned assets: ${file}`)
        : await fetchBytes(url);
    } catch (error) {
      return error instanceof Error ? error : new Error(String(error));
    }
  };
};

/**
 * A description as the render kit plays it: the gain every sound reaches the destination with is its own volume times its
 * channel's times the master's, one gain node carrying the product.
 */
// spec: docs/specs/game/engine/audio.md#player-volumes
export const soundOf = (
  description: Description,
  settings?: PlayerSettings
): Sound => {
  const channel =
    settings === undefined
      ? CHANNEL_VOLUME[description.channel]
      : (description.channel === 'music'
          ? settings.musicVolume
          : settings.sfxVolume) / PERCENT;
  const master =
    settings === undefined ? MASTER_VOLUME : settings.masterVolume / PERCENT;

  /** Applies the live device mix to the match’s saved gain, including active loops. */
  const volume = () => {
    const prefs = devicePreferences();
    return prefs.muted
      ? 0
      : description.volume *
          channel *
          master *
          (prefs.master / PERCENT) *
          (prefs[description.channel] /
            (CHANNEL_VOLUME[description.channel] * PERCENT));
  };

  return description.positional
    ? {
        isLooping: description.isLooping,
        maxDistance: description.maxDistance,
        positional: true,
        referenceDistance: description.referenceDistance,
        /** Read the live positional mix. */
        get volume() {
          return volume();
        }
      }
    : {
        isLooping: description.isLooping,
        positional: false,
        /** Read the live stereo mix. */
        get volume() {
          return volume();
        }
      };
};

/** A looping 3D sound that follows a moving object (`ShapeBase::playAudio` on an `Actor`, `script:base/server/fxdata.cs:2412`). */
export type TrackedLoop = {
  /** Delay before it starts, ms (the movie reaches the script key after this long). */
  readonly delayMs: number;
  /** Where the source is now, in Torque coordinates; `undefined` while it has no place. */
  readonly position: () => undefined | Vec3;
  readonly profile: keyof typeof PROFILES;
  /** Set to stop the loop (`alxStop`); a loop stopped before its file decodes never starts. */
  readonly stop?: { stopped: boolean };
};

/** Creates the match's sound player on the engine's audio. */
// spec: docs/specs/game/scenes/match.md#audio
export const createMatchAudio = ({
  audio,
  baseUrl,
  blimp,
  content = null,
  fetchSound,
  footTriggers,
  map = '',
  now = () => performance.now(),
  settings = readSavedPlayerSettings(),
  shapeSounds,
  water = null
}: {
  /** The engine's audio: the one context, which this match never closes. */
  readonly audio: EngineAudio;
  readonly baseUrl?: string;
  /**
   * The blimp's engine loop: the movie's `PlayAudio(0, SFX_Dirigible)` key (tick 4 of `dirigible2.mv`, tick 1 of
   * `dirigible8.mv`), a 3D sound that follows the actor (`script:base/server/audioProfiles.cs:132`, T-110, T-194).
   */
  readonly blimp?: {
    readonly delayMs: number;
    /** The blimp's place now, which the engine loop follows. */
    readonly position: () => undefined | Vec3;
  };
  /** The content pack, for the mission's emitters and music (`audio/mission-audio.ts`); none plays none. */
  readonly content?: unknown;
  readonly fetchSound?: FetchBytes;
  readonly footTriggers?: Parameters<typeof createFootstepTracker>[0];
  /** The mission's id in the content pack. */
  readonly map?: string;
  /** A millisecond clock, for the music's 3 s delay. */
  readonly now?: () => number;
  /** The browser's audio preferences at match creation. */
  readonly settings?: PlayerSettings;
  /** The bot datablocks' sound slots (selected from the loaded player generation by default). */
  readonly shapeSounds?: Readonly<Record<string, PlayerSoundSlots>>;
  /** The mission's water block for the bots' water sounds (T-187); `null` (none) by default. */
  readonly water?: null | WaterVolume;
}) => {
  const packed = import.meta.env.PROD && baseUrl === undefined;
  const player = createSoundPlayer({
    baseUrl: baseUrl ?? (packed ? '' : SOUND_BASE),
    fetchSound: fetchSound ?? (packed ? packedSounds() : fetchBytes),
    source: audio
  });
  const stopMix = watchPreferences(player.updateMix);
  const profileSounds = new Map<ProfileName, Sound>();

  /** Retains one live gain getter per audio profile for this match. */
  const profileSound = (profile: ProfileName) => {
    let sound = profileSounds.get(profile);
    if (sound === undefined) {
      sound = soundOf(DESCRIPTIONS[PROFILES[profile].description], settings);
      profileSounds.set(profile, sound);
    }
    return sound;
  };
  const { listener } = player;
  /** The number of the tick being handled, the mark of the bots it saw. */
  let tickNo = 0;
  let disposed = false;
  const created = now();
  /** The foot triggers of every bot's action thread (T-142). */
  const footsteps = createFootstepTracker(footTriggers);
  const definitions = playerDefinitions(content);
  /** The water rules of every bot: the footstep's profile, splash, exit and the underwater loops (T-187). */
  const waterSounds = createWaterSounds({
    heights: playerHeights(content),
    shapeSounds: shapeSounds ?? playerSoundSlots(content),
    water
  });
  /** The bots' running loops (`mMoveBubbleHandle`, `mWaterBreathHandle`), by `<id>:<slot>`. */
  const botLoops = new Map<string, { stopped: boolean }>();
  /**
   * The bots of the latest snapshot, for the loops that follow them: one record per bot, rewritten in place, and the same
   * records in a list so a tick forgets the departed without a cleared `Map` (T-331).
   */
  const seen = new Map<number, { bot: EntityView; mark: number }>();
  const seenList: { bot: EntityView; mark: number }[] = [];
  // GuidedProjectileData.sound follows its source until the projectile leaves the scene.
  const flights = new Map<
    number,
    { entity: EntityView; id: number; mark: number; stopped: boolean }
  >();
  const flightList: {
    entity: EntityView;
    id: number;
    mark: number;
    stopped: boolean;
  }[] = [];
  const profiles = Object.keys(PROFILES) as ProfileName[];
  const profileIndices = new Map(
    profiles.map((profile, index) => [profile, index])
  );
  const triggerPosition: [number, number, number] = [0, 0, 0];
  const soundTriggers = createTriggerQueue(
    4096,
    () => {
      if (import.meta.env.DEV) log.warn('sound trigger queue full');
    },
    (slot) => {
      const profile = profiles[slot.index];
      if (profile === undefined) return;
      triggerPosition[0] = slot.x;
      triggerPosition[1] = slot.y;
      triggerPosition[2] = slot.z;
      player.play(
        PROFILES[profile].file,
        profileSound(profile),
        slot.a,
        slot.b === 1 ? triggerPosition : undefined,
        profile
      );
    }
  );
  // A mission whose sound data cannot be read plays silently (owner, 2026-11-11); the match still starts. The mission's
  // emitters and music come from its own data (`environments.<map>`, T-221), for every map.
  const read = content === null ? null : readMissionSounds(content, map);

  if (read instanceof Error) {
    log.warn('mission sounds unreadable', { message: read.message });
  }

  const missionAudio: MissionSounds | undefined =
    read === null || read instanceof Error ? undefined : read;

  /**
   * T-554: the blimp loop's distance model. Off keeps the original's `inverse`; on is `linear`, which reaches 0 at the
   * maximum distance without a step. Follows the setting and the `audio.positional` lever, live.
   */
  const blimpModel: { distance: DistanceModel } = { distance: 'inverse' };
  setPositionalAudioSetting((settings ?? readPlayerSettings()).positionalAudio);
  blimpModel.distance = positionalAudioOn() ? 'linear' : 'inverse';
  const stopPositional = onPositionalAudioChange((on) => {
    blimpModel.distance = on ? 'linear' : 'inverse';
  });
  const stopSettings = onPlayerSettingsChange((value) => {
    setPositionalAudioSetting(value.positionalAudio);
  });

  /** Starts a moving loop of the table's profile. */
  const trackLoop = (loop: TrackedLoop) => {
    player.trackLoop({
      delayMs: loop.delayMs,
      file: PROFILES[loop.profile].file,
      ...(loop.profile === 'SFX_Dirigible' ? { model: blimpModel } : {}),
      name: loop.profile,
      position: loop.position,
      sound: profileSound(loop.profile),
      stop: loop.stop
    });
  };

  /** Plays one profile once its buffer is decoded, `delayMs` from now. */
  const playProfile = (
    profile: ProfileName,
    delayMs: number,
    position: undefined | Vec3
  ) => {
    if (audio.context() === undefined || disposed) return;
    const slot = soundTriggers.reserve();
    if (slot === undefined) return;
    slot.kind = 0;
    slot.index = profileIndices.get(profile) ?? -1;
    slot.x = position?.[0] ?? 0;
    slot.y = position?.[1] ?? 0;
    slot.z = position?.[2] ?? 0;
    slot.a = delayMs;
    slot.b = position === undefined ? 0 : 1;
    slot.c = 0;
  };

  /** Starts the mission's emitters and music; the music waits out what is left of the original's 3 s delay. */
  const startMission = () => {
    if (missionAudio === undefined) {
      return;
    }

    for (const emitter of missionAudio.emitters) {
      player.play(
        emitter.file,
        soundOf(emitter.description, settings),
        0,
        emitter.position
      );
    }

    if (missionAudio.music === undefined) {
      return;
    }

    const { delayMs, description, file } = missionAudio.music;

    player.play(
      file,
      soundOf(description, settings),
      Math.max(0, delayMs - (now() - created)),
      undefined
    );
  };

  /** Where the bots' footsteps and water sounds go: heard only once the context exists. */
  const sink: WaterSoundSink = {
    /** A one-shot sound at the bot. */
    play: (profile, bot) => {
      playProfile(profile, 0, bot.curr.position);
    },
    /** A loop that follows the bot until stopped. */
    startLoop: (botId, slot, profile) => {
      const stop = { stopped: false };

      botLoops.set(`${String(botId)}:${slot}`, stop);
      trackLoop({
        delayMs: 0,
        /** The bot's place in the latest snapshot (`alxSourceMatrixF` every frame). */
        position: () => seen.get(botId)?.bot.curr.position,
        profile,
        stop
      });
    },
    /** `alxStop` of the bot's loop. */
    stopLoop: (botId, slot: LoopSlot) => {
      const key = `${String(botId)}:${slot}`;
      const stop = botLoops.get(key);

      if (stop !== undefined) {
        stop.stopped = true;
        botLoops.delete(key);
      }
    }
  };

  // The context exists after the first gesture (now, when the page had one before the match): decode every sound the
  // table names, start the mission and the loops asked for meanwhile, in that order.
  const stopWaiting = audio.onContext(() => {
    player.preload(Object.values(PROFILES).map(({ file }) => file));
    startMission();
    player.flushWaiting();
  });

  if (blimp !== undefined) {
    trackLoop({
      delayMs: blimp.delayMs,
      position: blimp.position,
      profile: 'SFX_Dirigible'
    });
  }

  /** Moves the listener to the snapshot's camera entity, then starts the cues of the tick's fresh events. */
  const handleTick = ({ events, snapshot }: TickReport) => {
    moveListener(snapshot, listener);

    // The footstep and water bookkeeping runs every tick, heard or not, as the engine's does (it needs the history).
    // The footsteps come first: the thread advances before the tick's script events run (`updateActionThread`).
    const { entities } = snapshot;

    for (let at = 0, count = entities.length; at < count; at += 1) {
      const bot = entities[at];

      if (bot?.kind === 'projectile') {
        const profile = namedBlock(FLIGHT_SOUNDS, bot.defId);
        if (profile !== undefined) {
          let flight = flights.get(bot.id);
          if (flight === undefined) {
            const token = {
              entity: bot,
              id: bot.id,
              mark: tickNo,
              stopped: false
            };
            flight = token;
            flights.set(bot.id, token);
            flightList.push(token);
            trackLoop({
              delayMs: 0,
              /** The projectile position most recently reported by the simulation. */
              position: () => token.entity.curr.position,
              profile,
              stop: token
            });
          }
          flight.entity = bot;
          flight.mark = tickNo;
        }
      }
      if (bot?.kind !== 'bot') {
        continue;
      }

      let record = seen.get(bot.id);

      if (record === undefined) {
        record = { bot, mark: tickNo };
        seen.set(bot.id, record);
        seenList.push(record);
      }

      record.bot = bot;
      record.mark = tickNo;
      waterSounds.step(bot, footsteps.step(bot), sink);
    }

    for (let at = seenList.length - 1; at >= 0; at -= 1) {
      const record = seenList[at];

      if (record !== undefined && record.mark !== tickNo) {
        seen.delete(record.bot.id);
        seenList.splice(at, 1);
      }
    }

    for (let at = flightList.length - 1; at >= 0; at -= 1) {
      const flight = flightList[at];
      if (flight !== undefined && flight.mark !== tickNo) {
        flight.stopped = true;
        flights.delete(flight.id);
        flightList.splice(at, 1);
      }
    }
    footsteps.endTick();
    waterSounds.endTick(sink);
    tickNo += 1;

    if (audio.context() === undefined) {
      return;
    }

    player.update();

    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- a `for of` makes an iterator per tick (T-331)
    for (let at = 0; at < events.length; at += 1) {
      const event = events[at]?.event;

      if (event === undefined) {
        continue;
      }

      const bot =
        'botId' in event
          ? snapshot.entities.find((entity) => entity.id === event.botId)
          : undefined;
      for (const cue of cuesFor(
        event,
        event.kind === 'explosion' &&
          (water?.containsAt(event.position) ?? false),
        bot && definitions[bot.defId]?.generation
      )) {
        const position =
          cue.anchor === 'explosion' && 'position' in event
            ? event.position
            : cue.anchor === 'bot'
              ? bot?.curr.position
              : undefined;

        playProfile(cue.profile, cue.delayMs, position);
      }
    }
  };

  /**
   * Plays one profile once, `delaySeconds` from now, at a Torque point (the thunder, T-203: `alxPlay(profile, &transform)`
   * at the strike's x and y with z 0, `bin:0x502690`). Heard only once a gesture has created the context; a name the
   * table lacks is ignored.
   */
  const playOneShot = (
    profile: string,
    delaySeconds: number,
    position: Vec3
  ) => {
    if (audio.context() !== undefined && !disposed && profile in PROFILES) {
      playProfile(
        profile as ProfileName,
        Math.max(0, delaySeconds) * 1000,
        position
      );
    }
  };

  /** Stops waiting for the context, stops every loop and releases every voice; the context is the engine's. */
  const dispose = () => {
    disposed = true;
    soundTriggers.dispose();
    stopWaiting();
    stopMix();
    stopSettings();
    stopPositional();
    player.dispose();
    botLoops.clear();
    flights.clear();
    flightList.length = 0;
  };

  /** The loops the graph holds now, for the restart check (T-220): fixed emitters, tracked loops and the bots' stop tokens. */
  const stats = () => {
    const held = player.stats();

    return {
      botLoops: botLoops.size,
      emitters: held.emitters,
      tracked: held.tracked
    };
  };

  /** The voices the pool holds now (built, and idle among them), for the node-count check after a restart. */
  const voices = () => {
    const held = player.stats();

    return { idle: held.idleVoices, size: held.voices };
  };

  return {
    dispose,
    drain: soundTriggers.drain,
    handleTick,
    playOneShot,
    stats,
    trackLoop,
    voices
  };
};
