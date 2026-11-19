// The dev-only three.js Inspector for the match renderer (T-095). `?debug&inspector` on the dev server attaches r186's
// `Inspector` (`renderer.inspector`) with every tab it ships (Performance, Memory, Timeline, Console, Viewer, Settings and
// Parameters) and the `tsl-graph` and `color-grading` extensions, and fills the Parameters tab with an imgui-like panel,
// grouped by system. Every control is typed and live; the simulation group is read-only (INV-DATA-001): its controls are
// disabled and their setters are no-ops, so nothing the panel does reaches the simulation (INV-STRUCTURE-005: this is
// shell code, and it owns no rule). Only `scenes/match/scene.ts` imports this file, behind `import.meta.env.DEV`, so a
// production build holds none of it (`e2e/inspector.ts` greps the built files for `DEV_INSPECTOR_MARKER` and the
// Inspector's own strings).
import type { ParametersGroup } from 'three/addons/inspector/tabs/Parameters.js';

import { Inspector } from 'three/addons/inspector/Inspector.js';
import {
  ACESFilmicToneMapping,
  AgXToneMapping,
  CineonToneMapping,
  type ColorSpace,
  LinearSRGBColorSpace,
  LinearToneMapping,
  NeutralToneMapping,
  NoToneMapping,
  type PerspectiveCamera,
  ReinhardToneMapping,
  SRGBColorSpace,
  type ToneMapping,
  Vector2,
  type WebGPURenderer
} from 'three/webgpu';

import type { Pipeline } from '../render-kit/stack/pipeline.ts';
import type { SceneLighting } from '../render-kit/stack/scene-lighting.ts';
import type { FogModel } from '../render-kit/stack/world-fog.ts';
import type { Environment } from '../render-kit/world/environment.ts';
import type { SunDesc } from '../render-kit/world/map-environment.ts';
import type { ProjectedShadows } from '../scenes/match/world/projected-shadow-view.ts';

import { realFogColor } from '../render-kit/stack/sky.ts';
import {
  sunDirectionFromAngles,
  WORLD_1_SUN
} from '../render-kit/world/world-environment.ts';
import { fromHex, type Rgb, toHex } from '../renderer/inspector-colour.ts';
import { GLOBAL_SHADOW_DETAIL } from '../scenes/match/world/projected-shadow.ts';

/** The `data-testid` of the panel, and the marker the production-bundle check searches for. */
export const DEV_INSPECTOR_MARKER = 'botzin-dev-inspector';

/** How often the live controls re-read their values, in milliseconds. */
const REFRESH_MS = 100;

/** What the panel reads and moves. */
export type InspectorTargets = {
  readonly applyViewport: () => void;
  readonly background: { setRGB: (r: number, g: number, b: number) => unknown };
  readonly camera: PerspectiveCamera;
  readonly cameraFrozen: () => boolean;
  readonly cameraOffset: { x: number; y: number; z: number };
  readonly clockSeconds: () => number;
  readonly environment: Environment['tuning'];
  readonly fog: FogModel;
  readonly layers: readonly {
    readonly name: string;
    readonly object: { visible: boolean };
  }[];
  readonly lighting: SceneLighting;
  readonly pipeline: Pipeline;
  readonly presentation: Presentation;
  /** The projected shadows (T-216); the levers are absent without them. */
  readonly shadows?: ProjectedShadows;
  readonly sim: () => SimReadout;
  /** The map's `Sun` the sun levers start from (`map-environment.ts`); world_1's when absent. */
  readonly sun?: Pick<SunDesc, 'ambient' | 'azimuth' | 'color' | 'elevation'>;
  readonly viewport: () => {
    readonly deviceHeight: number;
    readonly deviceWidth: number;
    readonly dpr: number;
  };
};

/** The presentation settings the match engine owns and the panel may change (none is simulation state). */
export type Presentation = {
  /** The newest snapshot alpha the frame drew with. */
  readonly alpha: number;
  /** Whether entities are drawn blended between their last two ticks; off draws the latest tick's pose. */
  interpolate: boolean;
  /** The cap on the backing-store pixel ratio. */
  maxRenderDpr: number;
};

/** The read-only simulation values the panel shows (from the debug seams; never written). */
export type SimReadout = {
  readonly confirmedTick: number;
  readonly inputDelay: number;
  readonly maxInputDelay: number;
  readonly maxRollbackDepth: number;
  readonly netStatus: string;
  readonly rollbackDepth: number;
  readonly rollbacks: number;
  /** The configured artificial round trip (`?lag=` twice), not a measurement: the module reports no RTT. */
  readonly rttConfiguredMs: number;
  readonly snapshotBytes: number;
  readonly snapshotEntities: number;
  readonly snapshotEvents: number;
  readonly tick: number;
  readonly ticksRun: number;
};

/** The tone mapping operators the output stage can apply, by their label. */
const TONE_MAPPINGS = {
  ACES: ACESFilmicToneMapping,
  AgX: AgXToneMapping,
  Cineon: CineonToneMapping,
  Linear: LinearToneMapping,
  Neutral: NeutralToneMapping,
  None: NoToneMapping,
  Reinhard: ReinhardToneMapping
} as const satisfies Record<string, ToneMapping>;

/** The output colour spaces the output stage can encode to. */
const COLOR_SPACES = {
  'linear (no encode)': LinearSRGBColorSpace,
  sRGB: SRGBColorSpace
} as const satisfies Record<string, ColorSpace>;

/** What every Parameters control has at run time; the Inspector's declarations leave `setValue` and `domElement` out. */
type Editor<T> = {
  readonly domElement: HTMLElement;
  readonly onChange: (callback: (value: never) => void) => unknown;
  readonly setValue: (value: T) => unknown;
};

/** What the Settings tab's extension loader needs of the tab (the types do not declare it). */
type SettingsTab = {
  _loadExtension: (
    inspector: Inspector,
    extension: { active: boolean; loaded: boolean; name: string; tab: unknown }
  ) => Promise<void>;
  _updateExtensionUI: (extension: unknown) => void;
  dispatchEvent: (event: { name: string; tab: unknown; type: string }) => void;
};

/**
 * The extensions by Settings name. The Settings tab loads them with `import(new URL(url, import.meta.url))`, which
 * points into the dev server's pre-bundle cache; static `import()` of the addon paths lets Vite resolve them with the
 * same `three` instance as the renderer.
 */
const EXTENSION_LOADERS = {
  /** Builds the Color Grading tab. */
  'Color Grading': async () =>
    new (
      await import('three/addons/inspector/extensions/color-grading/ColorGrading.js')
    ).ColorGrading(),
  /** Builds the TSL Graph tab. */
  'TSL Graph': async () => {
    const editor =
      await import('three/addons/inspector/extensions/tsl-graph/TSLGraphEditor.js');

    // The module exports the class as its default (the types declare a named export); the Settings tab takes the
    // module's first export key, which is `default`.
    const Editor = (Reflect.get(editor, 'default') ??
      editor.TSLGraphEditor) as typeof editor.TSLGraphEditor;

    return new Editor();
  }
} as const;

/** Attaches the Inspector to the renderer, with every tab and extension, and returns the handle `populate` fills. */
export const attachInspector = (renderer: WebGPURenderer) => {
  const inspector = new Inspector();
  const refreshers: (() => void)[] = [];
  // A scratch vector for `renderer.getSize`, read a few times a second.
  const canvasSize = new Vector2();
  let timer: ReturnType<typeof setInterval> | undefined;

  renderer.inspector = inspector;
  inspector.domElement.dataset.testid = DEV_INSPECTOR_MARKER;

  // Extensions load through Vite-resolved imports (see `EXTENSION_LOADERS`).
  const settings = Reflect.get(inspector, 'settings') as SettingsTab;

  /** Loads an extension through Vite-resolved imports and adds its tab. */
  settings._loadExtension = async (target, extension) => {
    if (extension.active) {
      return;
    }

    extension.active = true;

    const loader = Object.hasOwn(EXTENSION_LOADERS, extension.name)
      ? EXTENSION_LOADERS[extension.name as keyof typeof EXTENSION_LOADERS]
      : undefined;

    if (loader === undefined) {
      return;
    }

    const tab = await loader();

    target.addTab(tab);
    extension.loaded = true;
    extension.tab = tab;
    settings._updateExtensionUI(extension);
    settings.dispatchEvent({
      name: extension.name,
      tab,
      type: 'extensionadded'
    });
  };

  /** Disables the inputs of a read-only control: the value is shown and cannot be typed over. */
  const lock = (editor: Editor<never>) => {
    for (const input of editor.domElement.querySelectorAll(
      'input, select, button'
    )) {
      input.setAttribute('disabled', '');
    }
  };

  /**
   * Keeps one control showing its model: a value that changed outside the control is pushed in; a change made in the
   * control is written through `write` and remembered, so the refresh does not echo it back.
   */
  const live = <T extends boolean | number | string>(
    editor: Editor<T>,
    read: () => T,
    write: ((value: T) => void) | undefined
  ) => {
    let seen = read();

    editor.onChange((value: never) => {
      write?.(value);
      seen = read();
    });
    refreshers.push(() => {
      const next = read();

      if (next !== seen) {
        seen = next;
        editor.setValue(next);
      }
    });
  };

  /** A slider (or a number box when unbounded) over a value. */
  const number = (
    group: ParametersGroup,
    label: string,
    read: () => number,
    write: ((value: number) => void) | undefined,
    range?: readonly [min: number, max: number, step: number]
  ) => {
    const proxy = {
      /** The value the control edits. */
      get value() {
        return read();
      },
      /** Writes the value through to the live number. */
      set value(next: number) {
        write?.(next);
      }
    };
    const editor =
      range === undefined
        ? group.add(proxy, 'value')
        : group.add(proxy, 'value', range[0], range[1], range[2]);

    editor.name(label);
    live(editor as unknown as Editor<number>, read, write);

    if (write === undefined) {
      lock(editor as unknown as Editor<never>);
    }
  };

  /** A checkbox over a flag. */
  const flag = (
    group: ParametersGroup,
    label: string,
    read: () => boolean,
    write: ((value: boolean) => void) | undefined
  ) => {
    const proxy = {
      /** The flag the control edits. */
      get value() {
        return read();
      },
      /** Writes the value through to the live flag. */
      set value(next: boolean) {
        write?.(next);
      }
    };
    const editor = group.add(proxy, 'value');

    editor.name(label);
    live(editor as unknown as Editor<boolean>, read, write);

    if (write === undefined) {
      lock(editor as unknown as Editor<never>);
    }
  };

  /** A drop-down over a value, from label to value. */
  const choice = <T extends number | string>(
    group: ParametersGroup,
    label: string,
    options: Record<string, T>,
    read: () => T,
    write: (value: T) => void
  ) => {
    const proxy = {
      /** The choice the control edits. */
      get value() {
        return read();
      },
      /** Writes the choice through to the live value. */
      set value(next: T) {
        write(next);
      }
    };
    const editor = group.add(proxy, 'value', options);

    editor.name(label);
    live(editor as unknown as Editor<T>, read, write);
  };

  /** A colour picker over `[r, g, b]` in 0 to 1. */
  const colour = (
    group: ParametersGroup,
    label: string,
    read: () => Rgb,
    write: (value: Rgb) => void
  ) => {
    const proxy = {
      /** The colour as `#rrggbb`. */
      get value(): string {
        return toHex(read());
      },
      /** Writes the picked colour through to the live colour. */
      set value(next: number | string) {
        write(fromHex(next));
      }
    };
    const editor = group.addColor(proxy, 'value');

    editor.name(label);
    live(
      editor as unknown as Editor<string>,
      () => proxy.value,
      (next) => {
        proxy.value = next;
      }
    );
  };

  /** A read-only value, shown as a number or text. */
  const readout = (
    group: ParametersGroup,
    label: string,
    read: () => number | string
  ) => {
    const proxy = {
      /** The value shown. */
      get value() {
        return read();
      },
      /** Does nothing: a read-out ignores writes (INV-DATA-001). */
      set value(_next: number | string) {
        // Read-only: the setter exists so the Inspector's assignment on change cannot throw, and it does nothing.
      }
    };
    const editor =
      typeof read() === 'number'
        ? group.add({ ...proxy, value: 0 }, 'value')
        : group.add({ ...proxy, value: '' }, 'value');

    editor.name(label);
    lock(editor as unknown as Editor<never>);
    refreshers.push(() => {
      (editor as unknown as Editor<number | string>).setValue(read());
    });
  };

  /** Fills the Parameters tab from the match's objects and starts the live refresh. */
  const populate = (targets: InspectorTargets) => {
    const { camera, pipeline, presentation } = targets;
    const { environment, fog, lighting } = targets;
    /** Creates one collapsed Parameters group. */
    const group = (name: string) => {
      const created = inspector.createParameters(name);

      created.close();

      return created;
    };

    // The Viewer shows the scene pass; it needs one inspected node in the graph.
    pipeline.addStage({
      /** Marks the scene colour for the Inspector's Viewer tab and passes it on unchanged. */
      build: (previous) => previous.toInspector('Scene / colour'),
      enabled: true,
      id: 'inspector',
      slot: 'volumetrics'
    });

    // Render pipeline (ADR 0015): the stages and the scene target.
    const stages = group('Render pipeline');

    for (const stage of pipeline.describe().stages) {
      flag(
        stages,
        `stage ${stage.id} (${stage.slot})`,
        () =>
          pipeline.describe().stages.find((known) => known.id === stage.id)
            ?.enabled ?? false,
        stage.required
          ? undefined
          : (enabled) => {
              pipeline.setStage(stage.id, enabled);
            }
      );
    }

    readout(
      stages,
      'scene target type',
      () => pipeline.describe().sceneTarget.type
    );
    readout(
      stages,
      'scene target samples',
      () => pipeline.describe().sceneTarget.samples
    );
    readout(stages, 'buffer type', () => pipeline.describe().output.bufferType);

    // Tone mapping and output (ADR 0015, decision 4: identity and sRGB unless an ADR changes the look).
    const output = group('Tone mapping and output');
    const outputState = {
      colorSpace: pipeline.describe().output.colorSpace,
      toneMapping: NoToneMapping as ToneMapping
    };

    choice(
      output,
      'tone mapping',
      TONE_MAPPINGS,
      () => outputState.toneMapping,
      (next) => {
        outputState.toneMapping = next;
        pipeline.setOutput(outputState);
      }
    );
    choice(
      output,
      'output colour space',
      COLOR_SPACES,
      () => outputState.colorSpace,
      (next) => {
        outputState.colorSpace = next;
        pipeline.setOutput(outputState);
      }
    );
    number(
      output,
      'exposure',
      () => renderer.toneMappingExposure,
      (next) => {
        renderer.toneMappingExposure = next;
      },
      [0, 4, 0.01]
    );

    // Fog: one model, four consumers (scene fogNode, terrain, water pass 6, sky bans) plus the viewport clear.
    const fogGroup = group('Fog');
    const fogState = {
      color: [...fog.colorEncoded] as Rgb,
      distance: fog.fogDistance,
      visibleDistance: fog.visibleDistance
    };

    /** Pushes the fog state to every consumer. */
    const applyFog = () => {
      fog.setFog(fogState);
      const clear = realFogColor(fogState.color);

      environment.sky.banColor.value.copy(clear);
      targets.background.setRGB(clear.r, clear.g, clear.b);
    };

    colour(
      fogGroup,
      'colour',
      () => fogState.color,
      (next) => {
        fogState.color = next;
        applyFog();
      }
    );
    number(
      fogGroup,
      'start distance',
      () => fogState.distance,
      (next) => {
        fogState.distance = next;
        applyFog();
      },
      [0, 1000, 1]
    );
    number(
      fogGroup,
      'visible distance',
      () => fogState.visibleDistance,
      (next) => {
        fogState.visibleDistance = next;
        applyFog();
      },
      [1, 2000, 1]
    );

    // Sky.
    const sky = group('Sky');

    flag(
      sky,
      'draw sky box',
      () => environment.sky.layers.box,
      (next) => {
        environment.sky.layers.box = next;
      }
    );
    flag(
      sky,
      'draw fog bans',
      () => environment.sky.layers.bans,
      (next) => {
        environment.sky.layers.bans = next;
      }
    );
    number(
      sky,
      'lower ban height (read-only)',
      () => environment.sky.state().lower,
      undefined
    );

    // Water.
    const water = group('Water');

    // A map with no `WaterBlock` has no water to tune (T-224); each block has its own levers (T-226), named by the block
    // when the map has more than one.
    const tunedWaters = environment.waters;

    for (const tuned of tunedWaters) {
      const prefix =
        tunedWaters.length > 1
          ? `${tuned.mesh.name.replace(/^water:/, '')}: `
          : '';

      flag(
        water,
        `${prefix}draw water`,
        () => tuned.mesh.visible,
        (next) => {
          tuned.mesh.visible = next;
        }
      );
      number(
        water,
        `${prefix}wave height (waveMagnitude / 4)`,
        () => tuned.waveHeight.value,
        (next) => {
          tuned.waveHeight.value = next;
        },
        [0, 3, 0.01]
      );

      // The depth-map path drifts along `FlowRate`/`FlowAngle`; the single-texture path has a fixed drift and takes `surfaceOpacity`.
      if (tuned.singlePass) {
        number(
          water,
          `${prefix}surface opacity (UseDepthMask 0)`,
          () => tuned.opacity.value,
          (next) => {
            tuned.opacity.value = next;
          },
          [0, 1, 0.01]
        );
      } else {
        number(
          water,
          `${prefix}flow rate`,
          () => tuned.flow.rate,
          (next) => {
            tuned.flow.rate = next;
          },
          [0, 5, 0.01]
        );
        number(
          water,
          `${prefix}flow angle (degrees)`,
          () => tuned.flow.angle,
          (next) => {
            tuned.flow.angle = next;
          },
          [0, 360, 1]
        );
      }
    }

    number(
      water,
      'water clock (seconds, read-only)',
      targets.clockSeconds,
      undefined
    );

    // Sun and lighting: the DTS shading follows; the terrain's baked lightmap and the water's specular do not.
    const sunGroup = group('Sun and lighting');
    const sun = targets.sun ?? WORLD_1_SUN;
    const sunState = {
      ambient: [...sun.ambient] as Rgb,
      azimuth: sun.azimuth,
      color: [...sun.color] as Rgb,
      elevation: sun.elevation
    };

    /** Pushes the sun state to the lights and the shape shading. */
    const applySun = () => {
      lighting.setSunLight({
        ambient: sunState.ambient,
        color: sunState.color,
        direction: sunDirectionFromAngles(sunState.azimuth, sunState.elevation)
      });
    };

    colour(
      sunGroup,
      'sun colour',
      () => sunState.color,
      (next) => {
        sunState.color = next;
        applySun();
      }
    );
    colour(
      sunGroup,
      'ambient colour',
      () => sunState.ambient,
      (next) => {
        sunState.ambient = next;
        applySun();
      }
    );
    number(
      sunGroup,
      'azimuth (degrees)',
      () => sunState.azimuth,
      (next) => {
        sunState.azimuth = next;
        applySun();
      },
      [0, 360, 1]
    );
    number(
      sunGroup,
      'elevation (degrees)',
      () => sunState.elevation,
      (next) => {
        sunState.elevation = next;
        applySun();
      },
      [-90, 90, 1]
    );
    flag(
      sunGroup,
      'real-time shadows',
      () => lighting.describe().shadows.enabled,
      (next) => {
        lighting.setShadows(next);
      }
    );

    // Projected shadows (T-216): the stock `Shadow` class. The defaults are the original's (`$pref::shadows` clamps to 1).
    if (targets.shadows !== undefined) {
      const { shadows } = targets;
      const projected = group('Projected shadows');
      const state = {
        detail: GLOBAL_SHADOW_DETAIL,
        enabled: true,
        strength: 1
      };

      flag(
        projected,
        'enabled',
        () => state.enabled,
        (next) => {
          state.enabled = next;
          shadows.setEnabled(next);
        }
      );
      number(
        projected,
        'global detail (setShadowDetailLevel, 0 to 1)',
        () => state.detail,
        (next) => {
          state.detail = next;
          shadows.setDetail(next);
        },
        [0, 1, 0.05]
      );
      number(
        projected,
        'strength (1 = the original, GL_ONE_MINUS_SRC_COLOR)',
        () => state.strength,
        (next) => {
          state.strength = next;
          shadows.setStrength(next);
        },
        [0, 1.5, 0.05]
      );
    }

    // Resolution.
    const resolution = group('Pixel ratio');

    number(
      resolution,
      'pixel ratio cap',
      () => presentation.maxRenderDpr,
      (next) => {
        presentation.maxRenderDpr = next;
        targets.applyViewport();
      },
      [0.5, 3, 0.05]
    );
    number(
      resolution,
      'device pixel ratio (read-only)',
      () => targets.viewport().dpr,
      undefined
    );
    readout(resolution, 'canvas size', () => {
      const { x, y } = renderer.getSize(canvasSize);

      return `${String(x)} x ${String(y)}`;
    });

    // Camera.
    const cameraGroup = group('Camera');

    /** Applies a lens change. */
    const lens = () => {
      camera.updateProjectionMatrix();
    };

    number(
      cameraGroup,
      'field of view (vertical, degrees)',
      () => camera.fov,
      (next) => {
        camera.fov = next;
        lens();
      },
      [10, 120, 0.5]
    );
    number(
      cameraGroup,
      'near plane',
      () => camera.near,
      (next) => {
        camera.near = next;
        lens();
      },
      [0.01, 10, 0.01]
    );
    number(
      cameraGroup,
      'far plane',
      () => camera.far,
      (next) => {
        camera.far = next;
        lens();
      },
      [100, 20_000, 10]
    );

    for (const axis of ['x', 'y', 'z'] as const) {
      number(
        cameraGroup,
        `follow offset ${axis}`,
        () => targets.cameraOffset[axis],
        (next) => {
          targets.cameraOffset[axis] = next;
        },
        [-60, 60, 0.1]
      );
    }

    flag(
      cameraGroup,
      'frozen by ?camera= (read-only)',
      targets.cameraFrozen,
      undefined
    );
    number(
      cameraGroup,
      'position x (read-only)',
      () => camera.position.x,
      undefined
    );
    number(
      cameraGroup,
      'position y (read-only)',
      () => camera.position.y,
      undefined
    );
    number(
      cameraGroup,
      'position z (read-only)',
      () => camera.position.z,
      undefined
    );

    // Interpolation (presentation only: the simulation's ticks are not touched).
    const interpolation = group('Interpolation');

    flag(
      interpolation,
      'interpolate between ticks',
      () => presentation.interpolate,
      (next) => {
        presentation.interpolate = next;
      }
    );
    number(
      interpolation,
      'snapshot alpha (read-only)',
      () => presentation.alpha,
      undefined
    );

    // Scene layers.
    const layers = group('Scene layers');

    for (const { name, object } of targets.layers) {
      flag(
        layers,
        `draw ${name}`,
        () => object.visible,
        (next) => {
          object.visible = next;
        }
      );
    }

    // Simulation: every value read-only (INV-DATA-001).
    const sim = group('Simulation (read-only)');
    /** Reads one simulation value for a read-out. */
    const reading = (read: (values: SimReadout) => number | string) => () =>
      read(targets.sim());

    readout(
      sim,
      'tick',
      reading((values) => values.tick)
    );
    readout(
      sim,
      'ticks run',
      reading((values) => values.ticksRun)
    );
    readout(
      sim,
      'confirmed tick',
      reading((values) => values.confirmedTick)
    );
    readout(
      sim,
      'snapshot size (bytes)',
      reading((values) => values.snapshotBytes)
    );
    readout(
      sim,
      'snapshot entities',
      reading((values) => values.snapshotEntities)
    );
    readout(
      sim,
      'snapshot events',
      reading((values) => values.snapshotEvents)
    );
    readout(
      sim,
      'rollback depth (unconfirmed ticks)',
      reading((values) => values.rollbackDepth)
    );
    readout(
      sim,
      'rollback depth (max)',
      reading((values) => values.maxRollbackDepth)
    );
    readout(
      sim,
      'rollbacks',
      reading((values) => values.rollbacks)
    );
    readout(
      sim,
      'input delay (ticks)',
      reading((values) => values.inputDelay)
    );
    readout(
      sim,
      'input delay (max)',
      reading((values) => values.maxInputDelay)
    );
    readout(
      sim,
      'RTT (configured, ms)',
      reading((values) => values.rttConfiguredMs)
    );
    readout(
      sim,
      'net status',
      reading((values) => values.netStatus)
    );

    timer = setInterval(() => {
      for (const refresh of refreshers) {
        refresh();
      }
    }, REFRESH_MS);
  };

  /** Stops the refresh and takes the panel off the page; the renderer's own dispose frees the Inspector. */
  const dispose = () => {
    clearInterval(timer);
    refreshers.length = 0;
    inspector.domElement.remove();
  };

  /** Writes one line to the Inspector's Console tab. */
  const log = (type: 'error' | 'info' | 'warn', text: string) => {
    (
      Reflect.get(inspector, 'console') as {
        addMessage: (kind: string, message: string) => void;
      }
    ).addMessage(type, text);
  };

  return { dispose, inspector, log, populate };
};

/** The attached Inspector: the success value of {@link attachInspector}. */
export type DevInspector = ReturnType<typeof attachInspector>;
