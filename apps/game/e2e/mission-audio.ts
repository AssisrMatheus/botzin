// T-221 oracle, browser part: a map plays its own music and ambient emitters, read from its mission data (no per-map
// table). On `?match&map=iceland` a Web Audio spy (the one of `audio.ts`) records every `AudioBufferSourceNode.start()`;
// the expected emitters (name, file, position, volume, distances, `is3D`, `isLooping`) and `MissionInfo.track` are parsed
// from `iceland.mis` and `base/server/audioProfiles.cs` (never from the port's tables). The page reads the Web Audio graph
// only; browsers run muted. Each emitter starts its profile's file as a loop (2D: no panner; 3D: an inverse PannerNode at
// the scene position with the emitter's distances, silent at or beyond its maximum distance), and the track starts looping,
// 2D, at the music channel's 0.6, at most 3 s after the player's creation (`script:base/client/mission.cs:19`).
import type { Browser } from './browser.ts';

import {
  type AudioCheck,
  FINGERPRINT,
  type Fingerprint,
  INSTALL_SPY,
  MUSIC_CHANNEL_VOLUME,
  MUSIC_DELAY_S,
  near,
  readMission,
  READY,
  type Start,
  storeOriginalMix,
  waitFor
} from './audio.ts';

const MAP = 'iceland';

/** The checks of the mission's own sounds on the second map. */
export const missionAudioChecks = async (
  browser: Browser,
  url: string
): Promise<AudioCheck[]> => {
  const checks: AudioCheck[] = [];
  const mission = await readMission(MAP);
  const files = [
    ...new Set([
      ...mission.emitters.map((emitter) => emitter.file),
      ...(mission.track === undefined ? [] : [mission.track])
    ])
  ];

  await browser.run(['set', 'viewport', '1280', '720']);
  await storeOriginalMix(browser, url);
  await browser.run(['open', `${url}?match&map=${MAP}&debug&clock=manual`]);
  await waitFor(browser, READY, 'the match to be ready');
  await browser.evaluate(INSTALL_SPY);
  await browser.run(['press', 'Shift']);

  const run = await browser.evaluate<{
    expectedFiles: Record<string, Fingerprint>;
    starts: Start[];
  }>(`(async () => {
    const fingerprint = ${FINGERPRINT};
    window.botzin.match.advance(32);
    await new Promise((resolve) => setTimeout(resolve, 3500));
    const rate = window.__audioSpy[0]?.rate ?? 48000;
    const expectedFiles = {};
    for (const file of ${JSON.stringify(files)}) {
      const bytes = await (await fetch('/__dev/sound/' + file)).arrayBuffer();
      expectedFiles[file] = fingerprint(await new OfflineAudioContext(2, 1, rate).decodeAudioData(bytes));
    }
    return { expectedFiles, starts: window.__audioSpy };
  })()`);

  const starts = run?.starts ?? [];
  const expectedFiles = run?.expectedFiles ?? {};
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
  /** Scene position of a Torque one. */
  const sceneOf = (position: number[]) => [
    position[0] ?? 0,
    position[2] ?? 0,
    -(position[1] ?? 0)
  ];
  const problems = mission.emitters.flatMap((emitter) => {
    const wanted = sceneOf(emitter.position);
    const found = playingFile(emitter.file).filter((start) => {
      const panner = start.graph.panner;

      if (!start.loop) {
        return false;
      }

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

  checks.push(
    {
      detail: JSON.stringify({
        emitters: mission.emitters.length,
        problems,
        starts: starts.length
      }),
      name: `audio: every ${MAP}.mis AudioEmitter starts its profile file as a loop at its position with its own volume and distances`,
      ok: mission.emitters.length === 7 && problems.length === 0
    },
    {
      detail: JSON.stringify({ music: music.length, track }),
      name: `audio: the ${MAP}.mis MissionInfo track starts once, looping, as a 2D music-channel sound (gain 0.6) within 3 s`,
      ok: track === 'bgm/world_1.ogg' && music.length === 1
    }
  );

  return checks;
};
