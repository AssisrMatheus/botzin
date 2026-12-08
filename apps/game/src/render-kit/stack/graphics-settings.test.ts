import type { ReportEntry } from '@botzin/graphics-presets/resolve-settings';

import { classic } from '@botzin/graphics-presets/preset';
import { SETTINGS } from '@botzin/graphics-presets/settings';
import { createRegistry } from '@botzin/levers/registry';
import { afterEach, describe, expect, test } from 'bun:test';

import { createGraphicsCommands } from '../../debug/graphics-commands.ts';
import {
  readTextureQuality,
  setDebugTextureQuality
} from '../../engine/player-graphics.ts';
import {
  applyPlayerGraphics,
  readPlayerSettings
} from '../../engine/player-settings.ts';
import { cameraTaste } from '../../renderer/camera-taste.ts';
import { bindGraphicsLevers, graphicsLevers } from './graphics-levers.ts';
import {
  createGraphicsSettings,
  readDeviceFacts
} from './graphics-settings.ts';

afterEach(() => {
  setDebugTextureQuality(undefined);
});

/** A pipeline stand-in that records each feature switch. */
const fakeTarget = () => {
  const calls: unknown[] = [];

  return {
    calls,
    /** Records the switch; refuses Bloom intensity 1.5 (strength 1.5 times the preset's 0.5, T-517) to test the rollback. */
    setFeatures: (features: { readonly bloom?: { strength: number } }) => {
      calls.push(features);

      return features.bloom?.strength === 0.75
        ? new Error('refused by the pipeline')
        : undefined;
    }
  };
};

// spec: docs/modern-rendering/quality-tiers.md#levers
describe('the graphics settings of a render stack', () => {
  test('they start at classic: the Classic preset, nothing reported, nothing applied', () => {
    const target = fakeTarget();
    const settings = createGraphicsSettings({ target });

    expect(settings.current().preset).toEqual(classic);
    expect(settings.report()).toEqual([]);
    expect(target.calls).toEqual([]);
  });

  // spec: docs/modern-rendering/quality-tiers.md#player-preferences
  test('dispatches the requested tiers and changes actual shadow and bloom stages', () => {
    const cascades: number[] = [];
    const bloomEnabled: boolean[] = [];
    const graphics = createGraphicsSettings({
      target: {
        /** Records the live feature switch. */
        setFeatures: ({ bloom }) => {
          bloomEnabled.push(bloom !== undefined);
          return undefined;
        },
        /** Records the sun's actual shadow setup. */
        setShadows: (setup) => {
          cascades.push(setup?.cascades ?? 0);
          return undefined;
        }
      }
    });
    const settings = readPlayerSettings();

    for (const graphicsQuality of ['low', 'medium', 'high', 'ultra'] as const) {
      expect(
        applyPlayerGraphics(graphics, {
          ...settings,
          graphicsQuality,
          postProcessing: true
        })
      ).not.toBeInstanceOf(Error);
      expect(graphics.get('particleQuality')).toBe(graphicsQuality);
      expect(graphics.get('textureQuality')).toBe(graphicsQuality);
    }
    expect(
      applyPlayerGraphics(graphics, {
        ...settings,
        graphicsQuality: 'high',
        shadows: false
      })
    ).not.toBeInstanceOf(Error);
    expect(cascades).toEqual([1, 2, 3, 4, 0]);
    expect(bloomEnabled).toEqual([true, true, true, true, false]);
    expect(graphics.get('particleQuality')).toBe('high');
    expect(graphics.get('textureQuality')).toBe('high');
  });

  test('bloom intensity is built: it reaches the pipeline, and back to classic removes it', () => {
    const target = fakeTarget();
    const settings = createGraphicsSettings({ target });

    expect(settings.set('bloomIntensity', 0.8)).toEqual([]);
    expect(target.calls.at(-1)).toEqual({
      // T-517: the setting scales the preset's strength 0.5.
      bloom: { radius: 0.3, strength: 0.4, threshold: 0.9 }
    });
    expect(settings.toJSON().id).toBe('modern');
    expect(settings.set('bloomIntensity', 'classic')).toEqual([]);
    expect(target.calls.at(-1)).toEqual({});
    expect(settings.toJSON().id).toBe('classic');
  });

  test('a setting is accepted and kept (every setting is built since T-465); a refused value or switch changes nothing', () => {
    const target = fakeTarget();
    const settings = createGraphicsSettings({ target });

    // Its probes give way to the baked sun (`gi-probes-need-realtime-sun`); no setting is left unbuilt to report.
    const report = settings.set('giQuality', 'ultra');

    expect(Array.isArray(report)).toBe(true);
    expect(
      (report as readonly { kind: string }[]).filter(
        (entry) => entry.kind === 'not-built'
      )
    ).toEqual([]);
    expect(settings.get('giQuality')).toBe('ultra');
    expect(settings.set('giQuality', 'epic')).toBeInstanceOf(Error);
    expect(settings.set('bloomIntensity', 1.5)).toBeInstanceOf(Error);
    expect(settings.get('bloomIntensity')).toBe(0);
    expect(settings.get('giQuality')).toBe('ultra');
  });

  // spec: docs/modern-rendering/clouds.md#the-ladder
  test('clouds quality reaches the target as the level technique; classic as none (T-460)', () => {
    const clouds: unknown[] = [];
    const settings = createGraphicsSettings({
      target: {
        ...fakeTarget(),
        /** Records the clouds the settings ask for. */
        setClouds: (next: unknown) => {
          clouds.push(next);

          return undefined;
        }
      }
    });

    settings.set('cloudsQuality', 'low');
    settings.set('cloudsQuality', 'medium');
    settings.set('cloudsQuality', 'high');
    settings.set('cloudsQuality', 'classic');
    expect(clouds).toEqual([
      {
        cubeSize: 64,
        kind: 'layer',
        mapSize: 1024,
        marchSteps: 0,
        temporal: false,
        volumeSize: 0
      },
      {
        cubeSize: 128,
        kind: 'layer-march',
        mapSize: 1024,
        marchSteps: 0,
        temporal: false,
        volumeSize: 0
      },
      {
        cubeSize: 128,
        kind: 'slab-map',
        mapSize: 1024,
        marchSteps: 48,
        temporal: false,
        volumeSize: 512
      },
      undefined
    ]);
  });

  test('the device facts come from the backend; a missing backend has no compute', () => {
    expect(
      readDeviceFacts({
        backend: { compatibilityMode: false, isWebGPUBackend: true }
      })
    ).toEqual({ classicOnly: false, compatibility: false, compute: true });
    expect(readDeviceFacts({})).toEqual({
      classicOnly: false,
      compatibility: false,
      compute: false
    });
  });

  // spec: docs/specs/game/engine/renderer-backends.md#the-webgl-2-shell
  test('the WebGL 2 backend is a Classic-only device without compute', () => {
    expect(readDeviceFacts({ backend: { isWebGLBackend: true } })).toEqual({
      classicOnly: true,
      compatibility: false,
      compute: false
    });
  });
});

// spec: docs/modern-rendering/quality-tiers.md#levers
describe('the graphics lever group and console commands', () => {
  test('one lever per setting, graphics.<setting>, each defaulting to its classic value', () => {
    expect(graphicsLevers.name).toBe('graphics');
    expect(graphicsLevers.levers.map((lever) => lever.path)).toEqual(
      SETTINGS.filter((setting) => setting.id !== 'depthEffects').map(
        (setting) => `graphics.${setting.id}`
      )
    );
    expect(graphicsLevers.defaults).toMatchObject({
      bloomIntensity: 0,
      cameraFov: 90,
      dynamicResolution: false,
      shadowQuality: 'classic',
      textureQuality: 'classic'
    });
  });

  test('the registry sets a setting through the group and rolls back a refused write', async () => {
    const registry = createRegistry();
    const settings = createGraphicsSettings({ target: fakeTarget() });
    const unbind = bindGraphicsLevers({ bind: registry.bind }, settings);

    expect(
      await registry.commands.set('graphics.aoQuality', 'high')
    ).toMatchObject({ ok: true });
    expect(settings.get('aoQuality')).toBe('high');
    expect(
      await registry.commands.set('graphics.textureQuality', 'ultra')
    ).toMatchObject({ ok: true });
    expect(settings.get('textureQuality')).toBe('ultra');
    expect(readTextureQuality()).toBe('ultra');
    expect(
      await registry.commands.set('graphics.bloomIntensity', 1.5)
    ).not.toMatchObject({ ok: true });
    expect(settings.get('bloomIntensity')).toBe(0);

    unbind();
    registry.dispose();
  });

  // spec: docs/modern-rendering/quality-tiers.md#texture-quality
  test('textureQuality reaches setTextureQuality, rolls back on refusal, and syncs debug commands', () => {
    const applied: string[] = [];
    let refuse = false;
    const settings = createGraphicsSettings({
      target: {
        ...fakeTarget(),
        /** Records Texture quality updates and refuses on demand. */
        setTextureQuality: (quality) => {
          applied.push(quality);

          return refuse ? new Error('texture quality refused') : undefined;
        }
      }
    });
    const commands = createGraphicsCommands(settings);

    expect(commands.get('textureQuality')).toBe('classic');
    expect(commands.set('textureQuality', 'high')).toEqual([]);
    expect(applied).toEqual(['high']);
    expect(readTextureQuality()).toBe('high');

    refuse = true;
    expect(commands.set('textureQuality', 'ultra')).toHaveProperty('error');
    expect(settings.get('textureQuality')).toBe('high');
    expect(readTextureQuality()).toBe('high');

    refuse = false;
    expect(commands.applyToAll('medium')).not.toHaveProperty('error');
    expect(settings.get('textureQuality')).toBe('medium');
    expect(readTextureQuality()).toBe('medium');
    expect(commands.params()['textures.quality']).toBe('medium');
  });

  test('the commands get, set, apply to all, export and report as plain data', () => {
    const commands = createGraphicsCommands(
      createGraphicsSettings({ target: fakeTarget() })
    );

    // GI high over Classic baked lighting: built since T-464, so its probes are reported adapted off by the rule.
    expect(commands.set('giQuality', 'high')).toContainEqual(
      // `objectContaining` is typed `any`; it matches one report entry.
      expect.objectContaining({
        kind: 'adapted',
        param: 'gi.kind',
        rule: 'gi-probes-need-realtime-sun'
      }) as ReportEntry
    );
    expect(commands.params()['gi.kind']).toBeNull();
    expect(commands.get('giQuality')).toBe('high');
    expect(commands.set('giQuality', 'epic')).toHaveProperty('error');
    expect(commands.get('nope')).toHaveProperty('error');
    expect(JSON.parse(commands.export())).toMatchObject({
      id: 'modern',
      settings: { giQuality: 'high' }
    });
    expect(commands.applyToAll('classic')).toEqual([]);
    expect(commands.preset()).toEqual(classic);
    expect(
      commands.list().some((setting) => setting.id === 'depthEffects')
    ).toBe(false);
    expect(commands.applyToAll('high')).not.toHaveProperty('error');
    // Every setting's `high` is built now (T-462, T-465): a rule's adaptation is what the report lists, here the
    // volumetric shadow map dropped with Shadow quality `classic` (`shafts-need-shadows`).
    commands.set('shadowQuality', 'classic');
    expect(commands.report().length).toBeGreaterThan(0);
  });
});

// spec: docs/modern-rendering/lens-effects.md
describe('the output and lens settings (T-457)', () => {
  test('they reach the lens after the frame, write the camera taste, and a refused lens puts everything back', () => {
    const order: string[] = [];
    const geometryDetail = { scale: 1.5 };
    let refuse = false;
    const target = {
      /** Records the switch. */
      setFeatures: () => {
        order.push('features');

        return undefined;
      },
      /** Records the frame. */
      setFrame: () => {
        order.push('frame');

        return undefined;
      },
      /** Records the active geometry detail scale, including rollback. */
      setGeometryDetail: (scale: number) => {
        geometryDetail.scale = scale;
      },
      /** Records the lens; refuses it on demand. */
      setLens: (lens: unknown) => {
        order.push(`lens ${JSON.stringify(lens)}`);

        return refuse ? new Error('refused') : undefined;
      }
    };
    const settings = createGraphicsSettings({ target });

    expect(cameraTaste).toEqual({ horizontalFov: 90, shakeScale: 1 });
    expect(
      settings.setMany({
        cameraFov: 100,
        cameraShake: 0.5,
        depthEffects: 'high',
        geometryDetail: 'ultra'
      })
    ).toEqual([]);
    expect(order.slice(0, 2)).toEqual(['features', 'frame']);
    expect(order[2]).toContain('"dof":null');
    expect(cameraTaste).toEqual({ horizontalFov: 100, shakeScale: 0.5 });
    expect(settings.lens().dof).toBeNull();
    expect(geometryDetail.scale).toBe(2);

    refuse = true;
    order.length = 0;
    expect(
      settings.setMany({ cameraFov: 70, geometryDetail: 1 })
    ).toBeInstanceOf(Error);
    // The frame and the features go back to the kept choice; the camera keeps its applied value.
    expect(order.slice(-2)).toEqual(['frame', 'features']);
    expect(cameraTaste.horizontalFov).toBe(100);
    expect(settings.get('cameraFov')).toBe(100);
    expect(geometryDetail.scale).toBe(2);

    refuse = false;
    expect(settings.applyToAll('classic')).toEqual([]);
    expect(cameraTaste).toEqual({ horizontalFov: 90, shakeScale: 1 });
    expect(geometryDetail.scale).toBe(1.5);
  });
});

// spec: docs/modern-rendering/quality-tiers.md#levers
describe('the ordered settings steps (T-456 attempt 2)', () => {
  test('a refused middle step puts the earlier steps back last-first and never runs the later ones', () => {
    const order: string[] = [];
    let refuse = false;
    /** A target method that records its step's name and returns nothing. */
    const record = (name: string) => () => {
      order.push(name);

      return undefined;
    };
    const capped: (null | number)[] = [];
    const target = {
      setFeatures: record('features'),
      setFog: record('fog'),
      setFrame: record('frame'),
      setLens: record('lens'),
      setResolve: record('resolve'),
      /** The third step; refuses on demand. */
      setShadows: () => {
        order.push('shadows');

        return refuse ? new Error('shadows refused') : undefined;
      }
    };
    const settings = createGraphicsSettings({ target });

    settings.attachFrameCap((fps) => capped.push(fps));
    order.length = 0;
    capped.length = 0;
    refuse = true;
    expect(
      settings.setMany({ limitFps: true, shadowQuality: 'high' })
    ).toBeInstanceOf(Error);
    expect(order).toEqual([
      'features',
      'frame',
      'shadows',
      'frame',
      'features'
    ]);
    // The frame cap is applied only after every step succeeded; the kept choice is unchanged.
    expect(capped).toEqual([]);
    expect(settings.get('limitFps')).toBe(false);

    refuse = false;
    order.length = 0;
    expect(
      settings.setMany({ limitFps: true, shadowQuality: 'high' })
    ).not.toBeInstanceOf(Error);
    expect(order).toEqual([
      'features',
      'frame',
      'shadows',
      'fog',
      'resolve',
      'lens'
    ]);
    expect(capped).toEqual([60]);
  });
});
