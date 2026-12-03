// The match's HUD and overlays: the world labels, the GUI font, the nameplates and their height field, the wind arrow, the
// radar, the trajectory aid, the HUD wiring and the match HUD's feed, and the chat's gesture commands. They are built in
// the order the body built them and released, last created first, by one disposer; a failure part-way releases what was
// built. It decides no rule (INV-STRUCTURE-005): the overlays draw what the snapshot and the controls hold, and the chat
// store is a capability the body passes in (no scene -> shell import).
import type { EventView, RenderSnapshot } from '@botzin/snapshot/types';
import type { Object3D, PerspectiveCamera, WebGPURenderer } from 'three/webgpu';

import { createLogger } from '@botzin/log/logger';
import { SRGBColorSpace, Vector2 } from 'three/webgpu';

import type { WorldTextures } from '../../engine/textures/world-textures.ts';
import type { OverlayLayer } from '../../render-kit/stack/overlay-layers.ts';
import type { GameBus, Viewport } from '../../shell/game-bus.ts';
import type { createControls } from './controls.ts';
import type { HudWiringOptions } from './hud-wiring.ts';
import type { TickReport } from './sim/tick-driver.ts';

import { gameFileUrl } from '../../engine/assets/game-files.ts';
import { createDisposer } from '../../engine/disposer.ts';
import { createHudWiring } from './hud-wiring.ts';
import { loadCombatFeedbackAtlas } from './hud/combat-feedback-font.ts';
import { createCombatFeedback } from './hud/combat-feedback.ts';
import { loadGuiFont } from './hud/gui-font.ts';
import { terrainBlocks } from './hud/nameplate-rules.ts';
import { createNameplates } from './hud/nameplate.ts';
import { createRadar } from './hud/radar.ts';
import { trajectoryAidParams } from './hud/trajectory-aid-params.ts';
import {
  END_FLOATS as AID_END_FLOATS,
  MAX_SAMPLES as AID_MAX_SAMPLES,
  SAMPLE_FLOATS as AID_SAMPLE_FLOATS,
  aidVisible,
  createTrajectoryAid,
  effectiveCeiling
} from './hud/trajectory-aid.ts';
import { createUiZoom } from './hud/ui-zoom.ts';
import {
  createWindArrow,
  type WindArrow,
  type WindArrowShapes
} from './hud/wind-arrow.ts';
import { createWorldLabels } from './hud/world-labels.ts';
import { createMatchHudFeed } from './match-hud-feed.ts';

const log = createLogger().scope('match');

/** The aid as the HUD holds it. */
export type HudAid = ReturnType<typeof createTrajectoryAid>;

/** The chat store as the HUD needs it: what the net chat reads and writes, and the gesture commands. */
export type HudChat = HudWiringOptions['chat'] & {
  /** Calls `listener` for each `/1`..`/10` the player types; returns the remover. */
  readonly onGesture: (listener: (gesture: number) => void) => () => void;
};

/** What the HUD is built from. */
export type HudDeps = Readonly<{
  camera: PerspectiveCamera;
  chat: HudChat;
  /** The terrain's height field, the nameplates' occlusion test (T-158). */
  field: Parameters<typeof terrainBlocks>[0] | undefined;
  /** The overlay layers the output stage composites, bottom first: the nameplates, the wind arrow, the radar (T-374). */
  layers: readonly [OverlayLayer, OverlayLayer, OverlayLayer];
  renderer: WebGPURenderer;
  scene: { readonly add: (object: Object3D) => unknown };
  /**
   * A live spectator's view: its preview shows the whole path whatever the room's ceiling, and `T` hides it. Absent for a
   * player, whose aid follows the room and `$pref::TrajectoryMode`.
   */
  spectatorView?: () => { readonly trajectory: boolean };
  /** The viewport the tracker measured, read at each use. */
  viewport: () => Viewport;
  /** The map's `Sky.visibleDistance`. */
  visibleDistance: number;
  /** The scene's world shape loader the wind arrow's glTF loads through (KTX2 only, `world-textures.ts`). */
  worldShapes?: Pick<WorldTextures, 'loadTexture'> & WindArrowShapes;
}>;

/** The parts that need a GPU, a file or the dev server: the real ones by default, fakes in a test. */
export type HudParts = Readonly<{
  createHudWiring: typeof createHudWiring;
  createMatchHudFeed: typeof createMatchHudFeed;
  createNameplates: typeof createNameplates;
  createRadar: typeof createRadar;
  createWindArrow: typeof createWindArrow;
  createWorldLabels: typeof createWorldLabels;
  /** The trajectory aid with its textures, or `undefined` when its dot texture is unavailable. */
  loadAid: (textures: HudDeps['worldShapes']) => Promise<HudAid | undefined>;
  /** Loads the combat label fonts when this HUD draws combat feedback. */
  loadCombatFeedbackAtlas?: typeof loadCombatFeedbackAtlas;
  loadGuiFont: typeof loadGuiFont;
}>;

/** The session's reads of the aid: the path of the turn client's shot and where it ends. */
export type HudSession = {
  /** Writes the aid's path into `out` and returns its sample count. */
  readonly trajectory: (out: Float32Array) => number;
  /** Writes the aid's end record into `out`. */
  readonly trajectoryEnd: (out: Float32Array) => void;
};

/** What `wire` needs of the body: the match's input, session and net. */
export type HudWire = Readonly<{
  /** The chase camera is at the controlled player's eye. */
  atPlayerEye: () => boolean;
  bus: GameBus;
  /** The original's keyboard and mouse bindings. */
  controls: Pick<ReturnType<typeof createControls>, 'gesture' | 'view'>;
  local: boolean;
  localClient: () => null | number;
  sendReliable: HudWiringOptions['sendReliable'];
  /** The running session, for the aid's path (the sim loop's, else the net session's). */
  session: () => HudSession | undefined;
  sinceLastReceivedMs: HudWiringOptions['sinceLastReceivedMs'];
  terrainT: (
    from: readonly [number, number, number],
    to: readonly [number, number, number]
  ) => number;
}>;

/**
 * The trajectory aid (`GuiTrajectoryHud`, T-156): the dots along the turn client's predicted shot, up to the room's
 * ceiling. Spectators also load these textures from the pinned release’s game files.
 */
const loadAid = (textures: HudDeps['worldShapes']) => {
  if (!textures) return Promise.resolve(undefined);
  return Promise.resolve(
    createTrajectoryAid({
      /** The dots first become visible when the room permits part of the path. */
      map: () =>
        textures.loadTexture(gameFileUrl('reviewed-hud/reticle.ktx2'), {
          colorSpace: SRGBColorSpace
        }),
      /** Only a visible hit marker needs the endpoint sprite. */
      spotMap: () =>
        textures.loadTexture(gameFileUrl('reviewed-hud/reticlespot.ktx2'), {
          colorSpace: SRGBColorSpace
        })
    })
  );
};

/** The real parts. */
const REAL_PARTS: HudParts = {
  createHudWiring,
  createMatchHudFeed,
  createNameplates,
  createRadar,
  createWindArrow,
  createWorldLabels,
  loadAid,
  loadCombatFeedbackAtlas,
  loadGuiFont
};

/** The match's HUD. */
export type Hud = Readonly<{
  /** Attaches the chat's gesture commands (`/1`..`/10`, T-181); `dispose` detaches them. Needs `wire` first. */
  activate: () => void;
  /** The trajectory aid once `loadAid` has run, else `undefined`. */
  aid: () => HudAid | undefined;
  /** Frees the match's labels and plates (the restart's clear and the final one). */
  clear: () => void;
  /** Removes the combat feedback the warm-up stage showed (T-503). */
  clearFeedback: () => void;
  /** Releases everything the HUD created, last created first. Idempotent. */
  dispose: () => void;
  /** The `Bot n` debug labels (`?debug&labels`). */
  labels: ReturnType<typeof createWorldLabels>;
  /** Loads the trajectory aid and adds its mesh to the scene. */
  loadAid: () => Promise<void>;
  /** Reads one tick: uploads the aid's path, then feeds the match HUD to the bus. Does nothing before `wire`. */
  onTick: (report: TickReport) => void;
  /** The nameplates. */
  plates: ReturnType<typeof createNameplates>;
  /** Hands a reliable frame to the chat over the net link. Does nothing before `wire`. */
  receive: (bytes: Uint8Array, slot?: number) => void;
  /** The GUI over the frame: the nameplates, the wind arrow, the radar, each into its own layer. */
  render: (snapshot: RenderSnapshot) => void;
  /** The nameplates at the read-back's size. */
  renderPlates: (width: number, height: number) => void;
  setLabelsVisible: (visible: boolean) => void;
  setPixelRatio: (dpr: number) => void;
  /** Shows the combat feedback of events without the sim, for the warm-up stage (T-503). */
  stageFeedback: (events: readonly EventView[]) => void;
  /** The frame's overlay update: the labels' and the plates' placement at the camera. */
  update: () => void;
  /** Applies the aid's levers and the `T` mode. */
  updateAid: () => void;
  /** The warm-up frame: every overlay drawn once so its pipelines are built before the first shot. */
  warm: () => void;
  /** The wind arrow, or `undefined` when its shape did not load. */
  windArrow: undefined | WindArrow;
  /** Creates the HUD wiring and the match HUD's feed; call once the session, the net and the controls exist. */
  wire: (options: HudWire) => void;
}>;

/**
 * Builds the labels, the GUI font, the wind arrow, the radar and the nameplates, in that order. A missing wind arrow or
 * radar leaves the HUD without it and never stops the match; a font that does not load is the failure returned.
 */
// spec: docs/specs/game/scenes/match.md#the-hud
export const createHud = async (
  deps: HudDeps,
  parts: HudParts = REAL_PARTS
): Promise<Error | Hud> => {
  const { camera, chat, field, layers, renderer, scene, visibleDistance } =
    deps;
  const [plateLayer, windLayer, radarLayer] = layers;
  // Everything the HUD creates is registered here, in creation order; `dispose` runs it last created first.
  const scope = createDisposer();
  const labels = parts.createWorldLabels();

  scope.add(() => {
    labels.dispose();
  });

  // The original's name and health plate (T-109).
  const font = await parts.loadGuiFont();

  if (font instanceof Error) {
    scope.dispose();

    return font;
  }

  // The wind arrow (T-157): the original's 3D `windarrow.dts` drawn at the HUD's control rectangle. A missing converted
  // shape leaves the HUD without the arrow; it never stops the match.
  const windArrowShape = await parts.createWindArrow(deps.worldShapes);
  const windArrow =
    windArrowShape instanceof Error ? undefined : windArrowShape;

  if (windArrowShape instanceof Error) {
    log.warn('wind arrow unavailable', { message: windArrowShape.message });
  } else {
    scope.add(() => {
      windArrowShape.dispose();
    });
  }

  // The radar (T-160): `GuiRadarCtrl` drawn at the HUD's control rectangle from the original's bitmaps (dev only). A
  // missing bitmap leaves the HUD without it; it never stops the match.
  const radarBitmaps = await parts.createRadar(deps.worldShapes);
  const radar = radarBitmaps instanceof Error ? undefined : radarBitmaps;

  if (radarBitmaps instanceof Error) {
    log.warn('radar unavailable', { message: radarBitmaps.message });
  } else {
    scope.add(() => {
      radarBitmaps.dispose();
    });
  }

  // One field for the match: the plates' occlusion test runs per plate per frame (T-158).
  const plates = parts.createNameplates(
    font,
    field === undefined
      ? undefined
      : (from, to) => terrainBlocks(field, from, to),
    visibleDistance
  );

  // The plates' and the labels' release is the restart's clear too: it frees both and the plates' target.
  scope.add(() => {
    plates.dispose();
  });

  const feedbackAtlas = await parts.loadCombatFeedbackAtlas?.(deps.worldShapes);
  const feedback =
    feedbackAtlas === undefined
      ? undefined
      : createCombatFeedback(feedbackAtlas, visibleDistance);
  if (feedback !== undefined) scope.add(feedback.dispose);

  // spec: docs/specs/game/scenes/match.md#the-hud
  // The canvas HUD's UI-scale seam (ADR 0035 Decision 5): the user's multiplier from the bus (followed from `wire`) over
  // the stage's 4:3 box. The overlays get the zoom on a change only.
  const uiZoom = createUiZoom();

  /** Hands the overlays the zoom when the multiplier or the stage changed; a number compare on every other frame. */
  const syncZoom = () => {
    if (uiZoom.sync(deps.viewport())) {
      const zoom = uiZoom.zoom();

      radar?.setZoom(zoom);
      windArrow?.setZoom(zoom);
      plates.setZoom(zoom);
    }
  };

  /** The canvas's drawing size, refilled each frame for the nameplates' target. */
  const overlaySize = new Vector2();
  /** The sky's wind velocity, refilled each frame. */
  const windVelocity: [number, number, number] = [0, 0, 0];

  /** The aid's path of the latest tick (80 samples of 8 floats), filled by the session. */
  const aidPath = new Float32Array(AID_MAX_SAMPLES * AID_SAMPLE_FLOATS);
  /** The aid's end record of the latest tick (hit, point, normal). */
  const aidEnd = new Float32Array(AID_END_FLOATS);
  let aid: HudAid | undefined;
  let wired:
    | undefined
    | {
        readonly controls: HudWire['controls'];
        readonly feeds: ReturnType<typeof createHudWiring>;
        readonly matchFeed: ReturnType<typeof createMatchHudFeed>;
        readonly session: HudWire['session'];
        readonly terrainT: HudWire['terrainT'];
      };

  /** Draws the radar over the frame: the camera's heading, the bots in range, the control bot skipped. */
  const drawRadar = (snapshot: RenderSnapshot) => {
    radar?.render(
      renderer,
      radarLayer,
      camera.matrixWorld.elements,
      snapshot.entities,
      snapshot.camera.follow,
      deps.viewport()
    );
  };

  /** Draws the arrow over the frame: the sky's wind velocity is the direction times the speed the server sent. */
  const drawWindArrow = (snapshot: RenderSnapshot) => {
    const { windDirection, windSpeed } = snapshot.hud;

    if (windArrow === undefined || windSpeed <= 0) {
      windLayer.hide();

      return;
    }

    windVelocity[0] = windDirection[0] * windSpeed;
    windVelocity[1] = windDirection[1] * windSpeed;
    windVelocity[2] = windDirection[2] * windSpeed;
    windArrow.render(
      renderer,
      windLayer,
      camera.matrixWorld.elements,
      windVelocity,
      deps.viewport()
    );
  };

  return {
    /** Attaches the gesture commands; the disposer detaches them. */
    activate: () => {
      if (wired !== undefined) {
        scope.add(chat.onGesture(wired.controls.gesture));
      }
    },
    /** The aid now, or `undefined`. */
    aid: () => aid,
    /** Frees the labels and the plates. */
    clear: () => {
      labels.dispose();
      plates.dispose();
      feedback?.clear();
    },
    /** Removes the combat feedback the warm-up stage showed. */
    clearFeedback: () => {
      feedback?.clear();
    },
    dispose: scope.dispose,
    labels,
    /** Loads the aid and puts its mesh in the scene. */
    loadAid: async () => {
      aid = await parts.loadAid(deps.worldShapes);

      if (aid !== undefined) {
        const loaded = aid;

        scene.add(loaded.mesh);
        scope.add(() => {
          loaded.dispose();
        });
      }
    },
    /** The aid's upload from the session's path, then the match HUD's feed. */
    onTick: (report) => {
      if (feedback !== undefined) report.events.forEach(feedback.pushConfirmed);

      if (wired === undefined) {
        return;
      }

      if (aid !== undefined) {
        const active = wired.session();
        const dots = active?.trajectory(aidPath) ?? 0;

        active?.trajectoryEnd(aidEnd);
        aid.upload(
          aidPath,
          dots,
          deps.spectatorView === undefined
            ? effectiveCeiling(
                report.snapshot.hud.maxTrajectory,
                trajectoryAidParams.ceilingOverride
              )
            : 1,
          aidEnd
        );
      }

      // One scratch `MatchHud` per match, copied by the bus only when a drawn value changed (T-331 `match-hud-feed.ts`): the
      // spread of `toMatchHud` and the feed made two objects per tick.
      wired.matchFeed.tick(report, wired.controls.view().playerList);
    },
    plates,
    /** Hands the net link's reliable frame to the chat. */
    receive: (bytes, slot) => {
      wired?.feeds.receive(bytes, slot);
    },
    /**
     * The GUI goes over the encoded frame, as the original draws its GUI after the 3D view (T-115): each overlay renders
     * its own target first, and the pipeline's output stage composites them (T-374).
     */
    render: (snapshot) => {
      syncZoom();
      renderer.getDrawingBufferSize(overlaySize);
      feedback?.update(
        camera,
        overlaySize.x,
        overlaySize.y,
        uiZoom.zoom(),
        wired?.terrainT
      );
      plates.render(
        renderer,
        plateLayer,
        overlaySize.x,
        overlaySize.y,
        feedback?.mesh
      );
      drawWindArrow(snapshot);
      drawRadar(snapshot);
    },
    /** Renders the nameplates at the given size. */
    renderPlates: (width, height) => {
      feedback?.update(camera, width, height, uiZoom.zoom(), wired?.terrainT);
      plates.render(renderer, plateLayer, width, height, feedback?.mesh);
    },
    /** Shows or hides the labels and the plates together. */
    setLabelsVisible: (visible) => {
      labels.setVisible(visible);
      plates.setVisible(visible);
    },
    /** Sizes the labels for the device pixel ratio. */
    setPixelRatio: (dpr) => {
      labels.setPixelRatio(dpr);
    },
    /** Shows the combat feedback of events at their anchors. */
    stageFeedback: (events) => {
      if (feedback !== undefined) events.forEach(feedback.pushConfirmed);
    },
    /** Places the labels and the plates at the camera. */
    update: () => {
      if (wired !== undefined)
        wired.matchFeed.frameCrosshair(wired.feeds.readCrosshair());
      const view = deps.viewport();

      syncZoom();
      labels.update(camera, view.deviceHeight);
      plates.update(camera, view.deviceWidth, view.deviceHeight);
    },
    /** `$pref::TrajectoryMode` 1 hides the aid (`script:base/client/default.bind.cs:353-356`). */
    updateAid: () => {
      if (aid !== undefined && wired !== undefined) {
        aid.update(
          deps.spectatorView === undefined
            ? aidVisible(wired.controls.view().trajectoryMode)
            : deps.spectatorView().trajectory
        );
      }
    },
    /** Part of the HUD. */
    warm: () => {
      syncZoom();
      renderer.getDrawingBufferSize(overlaySize);
      // Feedback the stage pushed is drawn too (nothing is live in the plain warm-up, so `update` returns at once).
      feedback?.update(
        camera,
        overlaySize.x,
        overlaySize.y,
        uiZoom.zoom(),
        wired?.terrainT
      );
      plates.render(
        renderer,
        plateLayer,
        overlaySize.x,
        overlaySize.y,
        feedback?.mesh
      );
      plates.warm(renderer, plateLayer, overlaySize.x, overlaySize.y);
      windArrow?.render(
        renderer,
        windLayer,
        camera.matrixWorld.elements,
        [0, 1, 0],
        deps.viewport()
      );
      radar?.render(
        renderer,
        radarLayer,
        camera.matrixWorld.elements,
        [],
        null,
        deps.viewport()
      );
    },
    windArrow,
    /** The chat over the net link, the kill lines, the lag icon and the crosshair feeds (T-180), and the match HUD's feed. */
    wire: (options) => {
      const feeds = parts.createHudWiring({
        atPlayerEye: options.atPlayerEye,
        chat,
        /** Supplies controls to the match layer. */
        controls: () => options.controls.view(),
        local: options.local,
        localClient: options.localClient,
        /** Supplies now to the match layer. */
        now: () => performance.now(),
        /** Supplies random to the match layer. */
        random: () => Math.random() * 100,
        sendReliable: options.sendReliable,
        sinceLastReceivedMs: options.sinceLastReceivedMs
      });

      scope.add(() => {
        feeds.dispose();
      });
      // The user's UI multiplier, read now and on each change of the bus's state, never per frame.
      scope.add(uiZoom.follow(options.bus));
      wired = {
        controls: options.controls,
        feeds,
        matchFeed: parts.createMatchHudFeed({
          bus: options.bus,
          hudFeed: feeds.onTick
        }),
        session: options.session,
        terrainT: options.terrainT
      };
    }
  };
};
