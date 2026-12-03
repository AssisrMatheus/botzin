import type { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

import { describe, expect, test } from 'bun:test';
import {
  CompressedTexture,
  DataTexture,
  LinearMipmapLinearFilter,
  NearestFilter,
  NoColorSpace,
  SRGBColorSpace
} from 'three/webgpu';

import {
  MATERIAL_MAPS_OFF,
  materialSourceTag,
  parseMaterialMapIndex
} from './material-maps.ts';
import {
  createWorldTextures,
  imagesAreKtx2,
  NO_TEXTURE_VARIANTS,
  parseTextureVariants,
  pickTier,
  resolveTextureUrl,
  type TextureVariants,
  tieredAssetUrl,
  tierPath,
  WorldTextureError
} from './world-textures.ts';

const ROOT = '/__dev/';

const INDEX: TextureVariants = parseTextureVariants({
  classic: [
    '/environment/sky_01.webp',
    '/particles/smoke.webp',
    '/player/bot01/player.ktx2.glb'
  ],
  ktx2: [
    '/particles/smoke.webp',
    '/particles/fire2.webp',
    '/weapon-fx/fx/exp_particles/spark.png'
  ],
  variants: {
    '/environment/sky_01.webp': ['high', 'ultra'],
    '/player/bot01/player.ktx2.glb': ['medium'],
    '/textures/rock.ktx2': ['low']
  },
  version: 1
});

// spec: work/texture-contract.md (runtime selection rule)
describe('texture quality tiers', () => {
  test('a quality takes its tier, else the nearest lower tier, else the classic file', () => {
    const present = new Set(['medium', 'ultra'] as const);
    expect(pickTier(present, 'ultra')).toBe('ultra');
    expect(pickTier(present, 'high')).toBe('medium');
    expect(pickTier(present, 'medium')).toBe('medium');
    expect(pickTier(present, 'low')).toBeUndefined();
    expect(pickTier(present, 'classic')).toBeUndefined();
    expect(pickTier(undefined, 'ultra')).toBeUndefined();
  });

  test('a tier sits beside its classic file, always KTX2', () => {
    expect(tierPath('environment/sky_01.webp', 'high')).toBe(
      'environment/sky_01.high.ktx2'
    );
    expect(tierPath('textures/rock.ktx2', 'low')).toBe(
      'textures/rock.low.ktx2'
    );
    expect(tierPath('weapon-fx/a/b.png', 'ultra')).toBe(
      'weapon-fx/a/b.ultra.ktx2'
    );
    expect(tierPath('player/bot01/player.ktx2.glb', 'medium')).toBe(
      'player/bot01/player.medium.ktx2.glb'
    );
    expect(tierPath('interiors/pier.glb', 'high')).toBe(
      'interiors/pier.high.ktx2.glb'
    );
    expect(tierPath('interiors/pier.glb', 'classic')).toBe(
      'interiors/pier.classic.ktx2.glb'
    );
    expect(tierPath('player/bot01/player.ktx2.glb', 'classic')).toBe(
      'player/bot01/player.classic.ktx2.glb'
    );
  });

  test('a game-file URL resolves to its tier, else the pack KTX2 choice, else itself', () => {
    /** The URL a route resolves to at a quality. */
    const at = (
      route: string,
      quality: Parameters<typeof resolveTextureUrl>[1]
    ) => resolveTextureUrl(`${ROOT}${route}`, quality, INDEX, ROOT);
    expect(at('environment/sky_01.webp', 'ultra')).toBe(
      `${ROOT}environment/sky_01.ultra.ktx2`
    );
    // Below the lowest tier, and at Classic, the original art's lossless Classic sibling loads.
    expect(at('environment/sky_01.webp', 'medium')).toBe(
      `${ROOT}environment/sky_01.classic.ktx2`
    );
    expect(at('player/bot01/player.ktx2.glb', 'high')).toBe(
      `${ROOT}player/bot01/player.medium.ktx2.glb`
    );
    // A `.ktx2.glb` that embeds WebP has its own Classic sibling.
    expect(at('player/bot01/player.ktx2.glb', 'classic')).toBe(
      `${ROOT}player/bot01/player.classic.ktx2.glb`
    );
    // The Classic sibling wins over the pack's lossy KTX2 choice; without one, the pack's choice loads.
    expect(at('particles/smoke.webp', 'classic')).toBe(
      `${ROOT}particles/smoke.classic.ktx2`
    );
    expect(at('particles/fire2.webp', 'ultra')).toBe(
      `${ROOT}particles/fire2.ktx2`
    );
    expect(at('weapon-fx/fx/exp_particles/spark.png', 'ultra')).toBe(
      `${ROOT}weapon-fx/fx/exp_particles/spark.ktx2`
    );
    expect(at('particles/fire1.webp', 'ultra')).toBe(
      `${ROOT}particles/fire1.webp`
    );
    // A tier URL is final, and a URL outside the root (a lobby pack) is left alone.
    expect(at('environment/sky_01.ultra.ktx2', 'ultra')).toBe(
      `${ROOT}environment/sky_01.ultra.ktx2`
    );
    expect(resolveTextureUrl('/pack/sky_01.webp', 'ultra', INDEX, ROOT)).toBe(
      '/pack/sky_01.webp'
    );
  });

  test('a released bundle matches its lower-cased routes', () => {
    const root = 'https://cdn.example/a1/game/files/';
    expect(
      resolveTextureUrl(`${root}environment/sky_01.webp`, 'high', INDEX, root)
    ).toBe(`${root}environment/sky_01.high.ktx2`);
  });

  test('a lobby pack lookup takes the best KTX2 file the pack holds', () => {
    const held = new Set([
      'content.json',
      'data/interiors/pier.glb',
      'data/interiors/pier.ktx2.glb',
      'data/shapes/x.classic.ktx2.glb',
      'data/shapes/x.ktx2.glb',
      'data/skies/a.medium.ktx2',
      'data/skies/a.webp',
      'data/skies/b.ktx2',
      'data/skies/b.webp',
      'data/terrains/map_light.classic.ktx2',
      'data/terrains/map_light.webp'
    ]);
    /** The pack's own lookup. */
    const pack = (path: string) =>
      held.has(path) ? `blob:${path}` : undefined;
    const lookup = tieredAssetUrl(pack, 'ultra');
    expect(lookup('data/skies/a.webp')).toBe('blob:data/skies/a.medium.ktx2');
    expect(lookup('data/skies/b.webp')).toBe('blob:data/skies/b.ktx2');
    expect(lookup('data/shapes/x.ktx2.glb')).toBe(
      'blob:data/shapes/x.classic.ktx2.glb'
    );
    expect(lookup('data/interiors/pier.glb')).toBe(
      'blob:data/interiors/pier.ktx2.glb'
    );
    expect(lookup('data/missing.webp')).toBeUndefined();
    expect(lookup('content.json')).toBe('blob:content.json');
    // Data images read back on the CPU take the Classic file, never a tier.
    expect(tieredAssetUrl(pack, 'classic')('data/skies/a.webp')).toBe(
      'blob:data/skies/a.webp'
    );
    expect(
      tieredAssetUrl(pack, 'classic')('data/terrains/map_light.webp')
    ).toBe('blob:data/terrains/map_light.classic.ktx2');
  });

  test('a malformed index is an error, never skipped', () => {
    expect(() => parseTextureVariants({ variants: {}, version: 1 })).toThrow();
    expect(() =>
      parseTextureVariants({
        ktx2: [],
        variants: { '/a.webp': ['huge'] },
        version: 1
      })
    ).toThrow();
    expect(() =>
      parseTextureVariants({ ktx2: ['/a.json'], variants: {}, version: 1 })
    ).toThrow();
    expect(() =>
      parseTextureVariants({
        classic: ['/a.json'],
        ktx2: [],
        variants: {},
        version: 1
      })
    ).toThrow();
  });
});

// spec: docs/adr/0016-ktx2-texture-pipeline.md#decision
describe('the renderer texture loader', () => {
  /** A stub KTX2 loader recording what it decoded and whether it was released. */
  const stubKtx = ({ raw = false } = {}) => {
    const decoded: string[] = [];
    let disposed = 0;
    const ktx = {
      /** Counts the releases. */
      dispose: () => {
        disposed += 1;
      },
      /**
       * Records the URL and returns an sRGB texture as `KTX2Loader` does: compressed (Basis), or raw RGBA8 data with its
       * one level listed as a mip and nearest filtering.
       */
      loadAsync: (url: string) => {
        decoded.push(url);
        if (raw) {
          const data = new Uint8Array(4 * 4 * 4);
          const texture = new DataTexture(data, 4, 4);
          texture.mipmaps = [{ data, height: 4, width: 4 }];
          texture.minFilter = NearestFilter;
          texture.magFilter = NearestFilter;
          texture.colorSpace = SRGBColorSpace;
          return Promise.resolve(texture);
        }
        const texture = new CompressedTexture([], 4, 4);
        texture.colorSpace = SRGBColorSpace;
        return Promise.resolve(texture);
      }
    } as unknown as KTX2Loader;
    return {
      decoded,
      /** How many times the loader was released. */
      disposed: () => disposed,
      ktx
    };
  };

  test('reads the index once, decodes KTX2 through the one loader and stores every texture top row first', async () => {
    const { decoded, ktx } = stubKtx();
    let fetches = 0;
    let quality: 'classic' | 'high' = 'classic';
    const textures = createWorldTextures({
      /** Serves the fixture index and counts the fetches. */
      fetchVariants: () => {
        fetches += 1;
        return Promise.resolve(
          parseTextureVariants({
            classic: ['/environment/sky_01.webp'],
            ktx2: ['/particles/smoke.webp'],
            variants: { '/environment/sky_01.webp': ['high'] },
            version: 1
          })
        );
      },
      ktx,
      /** The quality the test switches. */
      readQuality: () => quality
    });
    const smoke = await textures.loadTexture(`${ROOT}particles/smoke.webp`, {
      colorSpace: NoColorSpace
    });
    const sky = await textures.loadTexture(`${ROOT}environment/sky_01.webp`);
    quality = 'high';
    const skyHigh = await textures.loadTexture(
      `${ROOT}environment/sky_01.webp`,
      { colorSpace: SRGBColorSpace }
    );

    expect(fetches).toBe(1);
    expect(decoded).toEqual([
      `${ROOT}particles/smoke.ktx2`,
      `${ROOT}environment/sky_01.classic.ktx2`,
      `${ROOT}environment/sky_01.high.ktx2`
    ]);
    for (const texture of [smoke, sky, skyHigh])
      expect(texture.flipY).toBe(false);
    // The encoded-domain consumer samples the stored bytes, whatever the DFD says.
    expect(smoke.colorSpace).toBe(NoColorSpace);
    expect(skyHigh.colorSpace).toBe(SRGBColorSpace);
    expect(textures.missingKtx2()).toEqual([]);
  });

  test('a colour consumer still rejects a KTX2 file whose DFD disagrees, compressed or raw', async () => {
    for (const raw of [false, true]) {
      const { ktx } = stubKtx({ raw });
      const textures = createWorldTextures({
        /** Serves the fixture index. */
        fetchVariants: () =>
          Promise.resolve(
            parseTextureVariants({
              ktx2: ['/textures/water2.webp'],
              variants: {},
              version: 1
            })
          ),
        ktx
      });
      let caught: unknown;
      try {
        await textures.loadTexture(`${ROOT}textures/water2.webp`, {
          colorSpace: 'srgb-linear'
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(WorldTextureError);
    }
  });

  test('a world image without any KTX2 form is refused, recorded once, and never decoded as an image', async () => {
    const { decoded, ktx } = stubKtx();
    const textures = createWorldTextures({
      /** Provides an empty fixture index. */
      fetchVariants: () => Promise.resolve(NO_TEXTURE_VARIANTS),
      ktx
    });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let caught: unknown;
      try {
        await textures.loadTexture(`${ROOT}particles/fire1.webp`);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(WorldTextureError);
    }
    expect(decoded).toEqual([]);
    expect(textures.missingKtx2()).toEqual([`${ROOT}particles/fire1.webp`]);
    expect(textures.scene().missingKtx2()).toEqual(textures.missingKtx2());
  });

  test('a raw KTX2 colour image samples like the decoded image did: linear, with a generated mip chain', async () => {
    const { ktx } = stubKtx({ raw: true });
    const textures = createWorldTextures({
      /** Supplies the available test tiers. */
      fetchVariants: () =>
        Promise.resolve(
          parseTextureVariants({
            classic: ['/textures/rock.webp'],
            ktx2: [],
            variants: {},
            version: 1
          })
        ),
      ktx
    });
    const rock = await textures.loadTexture(`${ROOT}textures/rock.webp`, {
      colorSpace: SRGBColorSpace
    });
    expect(rock.mipmaps).toEqual([]);
    expect(rock.generateMipmaps).toBe(true);
    expect(rock.minFilter).toBe(LinearMipmapLinearFilter);
    expect(rock.flipY).toBe(false);
  });

  test('a CPU-read data image loads only from its Classic raw RGBA KTX2', async () => {
    /** Provides the fixture variant index. */
    const index = () =>
      Promise.resolve(
        parseTextureVariants({
          classic: ['/textures/w_light.webp'],
          ktx2: ['/textures/lossy_light.webp'],
          variants: { '/textures/w_light.webp': ['ultra'] },
          version: 1
        })
      );
    const raw = stubKtx({ raw: true });
    const textures = createWorldTextures({
      fetchVariants: index,
      ktx: raw.ktx,
      /** Starts the fixture at Ultra quality. */
      readQuality: () => 'ultra'
    });
    const light = await textures.loadData(`${ROOT}textures/w_light.webp`);
    // Never the tier: the lumels are the original's.
    expect(raw.decoded).toEqual([`${ROOT}textures/w_light.classic.ktx2`]);
    expect(light.image.data).toBeInstanceOf(Uint8Array);
    expect(light.colorSpace).toBe(NoColorSpace);
    expect(light.flipY).toBe(false);
    expect(textures.dataUrl(`${ROOT}textures/w_light.webp`)).toBe(
      `${ROOT}textures/w_light.classic.ktx2`
    );

    // A compressed (Basis) file has no pixels a CPU can read, and a route with no KTX2 is refused.
    const compressed = createWorldTextures({
      fetchVariants: index,
      ktx: stubKtx().ktx
    });
    for (const route of ['textures/lossy_light.webp', 'textures/none.webp']) {
      let caught: unknown;
      try {
        await compressed.loadData(`${ROOT}${route}`);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(WorldTextureError);
    }
  });

  test('a glTF with a texture lacking KHR_texture_basisu is refused', async () => {
    const { ktx } = stubKtx();
    const textures = createWorldTextures({
      /** Provides an empty fixture index. */
      fetchVariants: () => Promise.resolve(NO_TEXTURE_VARIANTS),
      ktx
    });
    /** A glTF document's bytes. */
    const bytes = (json: unknown) =>
      new TextEncoder().encode(JSON.stringify(json)).buffer;
    const webp = bytes({
      asset: { version: '2.0' },
      extensionsUsed: ['EXT_texture_webp'],
      images: [{ uri: 'a.webp' }],
      textures: [{ extensions: { EXT_texture_webp: { source: 0 } } }]
    });
    let caught: unknown;
    try {
      await textures.parseGltf(webp, '/pack/');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(WorldTextureError);
    expect(textures.missingKtx2()).toEqual(['/pack/']);
    const empty = await textures.parseGltf(
      bytes({ asset: { version: '2.0' } }),
      '/pack/'
    );
    expect(empty.scenes).toEqual([]);
  });

  // spec: docs/specs/game/engine/scene-levers.md#generated-material-maps
  test("a scene view tags what it loads and binds its generated maps at the view's live quality", async () => {
    const { decoded, ktx } = stubKtx();
    let indexFetches = 0;
    const textures = createWorldTextures({
      /** Serves the fixture map index and counts the fetches. */
      fetchMaterialMaps: () => {
        indexFetches += 1;
        return Promise.resolve(
          parseMaterialMapIndex({
            loose: { 'textures/rock': 'data/terrains/rock.png' },
            sources: {
              'data/terrains/rock.png': {
                normal: {
                  classic: 'material-maps/rock.c.ktx2',
                  high: 'material-maps/rock.h.ktx2'
                },
                roughness: { classic: 'material-maps/rock.r.ktx2' }
              }
            },
            version: 1
          })
        );
      },
      /** Provides an empty fixture index. */
      fetchVariants: () => Promise.resolve(NO_TEXTURE_VARIANTS),
      ktx,
      materialMapSettings: {
        /** Only the normal channel is on. */
        read: () => ({ ...MATERIAL_MAPS_OFF, normal: true }),
        /** The fixture's toggles never change. */
        subscribe: () => () => undefined
      }
    });
    expect(indexFetches).toBe(0);
    const view = textures.scene();
    const rock = await view.loadTexture(`${ROOT}textures/rock.ktx2`);
    expect(materialSourceTag(rock)).toEqual({ route: 'textures/rock' });
    const binder = view.materialMaps;
    if (binder === undefined) throw new Error('no binder on a scene view');
    const applied: unknown[] = [];
    binder.bind({
      /** Records each binding. */
      applyMaterialMaps: (layers) => applied.push(layers?.[0]?.normal),
      /** The fixture authors nothing. */
      authoredMapChannels: () => new Set(),
      /** The tagged rock. */
      materialMapBases: () => [rock]
    });
    await binder.idle();
    expect(indexFetches).toBe(1);
    expect(decoded.filter((url) => url.includes('material-maps/'))).toEqual([
      `${ROOT}material-maps/rock.c.ktx2`
    ]);
    view.setQuality?.('high');
    await view.idle?.();
    await binder.idle();
    expect(decoded.filter((url) => url.includes('material-maps/'))).toEqual([
      `${ROOT}material-maps/rock.c.ktx2`,
      `${ROOT}material-maps/rock.h.ktx2`
    ]);
    expect(applied).toHaveLength(2);
    view.dispose();
    textures.dispose();
  });

  test('a failed index leaves every load on its classic route; dispose frees the transcoder once', async () => {
    const { decoded, disposed, ktx } = stubKtx();
    const textures = createWorldTextures({
      /** Fails, as an offline index would. */
      fetchVariants: () => Promise.reject(new Error('offline')),
      ktx,
      /** The highest quality. */
      readQuality: () => 'ultra'
    });
    await textures.loadTexture(`${ROOT}textures/rock.ktx2`);
    expect(decoded).toEqual([`${ROOT}textures/rock.ktx2`]);
    expect(textures.url(`${ROOT}environment/sky_01.webp`)).toBe(
      `${ROOT}environment/sky_01.webp`
    );
    textures.dispose();
    textures.dispose();
    expect(disposed()).toBe(1);
  });

  test('no index means no tiers', () => {
    expect(
      resolveTextureUrl(
        `${ROOT}environment/sky_01.webp`,
        'ultra',
        NO_TEXTURE_VARIANTS,
        ROOT
      )
    ).toBe(`${ROOT}environment/sky_01.webp`);
  });

  test('a scene view keeps the quality it was taken at and never frees the shared loader', async () => {
    const { decoded, disposed, ktx } = stubKtx();
    let quality: 'classic' | 'ultra' = 'ultra';
    const textures = createWorldTextures({
      /** One sky with an ultra tier. */
      fetchVariants: () =>
        Promise.resolve(
          parseTextureVariants({
            ktx2: [],
            variants: { '/environment/sky_01.webp': ['ultra'] },
            version: 1
          })
        ),
      ktx,
      /** The quality the test switches mid-load. */
      readQuality: () => quality
    });
    const scene = textures.scene();
    quality = 'classic';
    await scene.loadTexture(`${ROOT}environment/sky_01.webp`);
    expect(decoded).toEqual([`${ROOT}environment/sky_01.ultra.ktx2`]);
    expect(scene.quality()).toBe('ultra');
    expect(textures.quality()).toBe('classic');
    scene.dispose();
    expect(disposed()).toBe(0);
    textures.dispose();
    expect(disposed()).toBe(1);
  });

  test('a shape counts as KTX2 only when every texture has a KHR_texture_basisu source', () => {
    /** Constructs a parser fixture with the given texture declarations. */
    const of = (textures: unknown[]) =>
      ({ parser: { json: { textures } } }) as unknown as Parameters<
        typeof imagesAreKtx2
      >[0];
    expect(imagesAreKtx2(of([]))).toBe(true);
    expect(
      imagesAreKtx2(
        of([{ extensions: { KHR_texture_basisu: { source: 1 } }, source: 0 }])
      )
    ).toBe(true);
    expect(
      imagesAreKtx2(of([{ extensions: { EXT_texture_webp: { source: 0 } } }]))
    ).toBe(false);
    expect(imagesAreKtx2(of([{ source: 0 }]))).toBe(false);
  });

  test('a non-KTX2 shape route loads its classic .ktx2.glb sibling', () => {
    const index = parseTextureVariants({
      ktx2: ['/interiors/pier.glb'],
      variants: {},
      version: 1
    });
    expect(
      resolveTextureUrl(`${ROOT}interiors/pier.glb`, 'classic', index, ROOT)
    ).toBe(`${ROOT}interiors/pier.ktx2.glb`);
    expect(() =>
      parseTextureVariants({ ktx2: ['/a.ktx2.glb'], variants: {}, version: 1 })
    ).toThrow();
  });
});
