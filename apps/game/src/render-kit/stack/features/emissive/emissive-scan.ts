// The emissive pass's scan (T-463, emissives.md "The emissive pass", step 1): every candidate glowing source in the
// original's data, enumerated by machine, as rows `{ id, class, evidence, maps }`. It reads the decompiled scripts and
// missions (`work/scripts/decompiled/base/`) and the converted shapes' DTS material flags (`work/converted/data/shapes`,
// `extras.dts.dtsFlagNames`, copied by the converter from the DTS material flags), so it runs only where `work/` is
// present: in the Bun test beside it (`emissive-decisions.test.ts`), never in the app. A row the decisions file
// (`emissive-decisions.json`) does not decide fails that test.
// spec: docs/modern-rendering/emissives.md#emissive-pass-as-built-t-463
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/** The candidate classes of emissives.md step 1. */
export const SCAN_CLASSES = [
  'shape-material',
  'projectile-light',
  'explosion-light',
  'item-light',
  'liquid',
  'particle',
  'lightning',
  'sun-flare',
  'static-light',
  'interior',
  'terrain-material',
  // The weapons' effects (T-463, owner 2026-11-20: "the projectile and its particles are emissive; also for
  // explosions"): every projectile datablock, every explosion, every debris and every particle a projectile, an
  // explosion or a debris emits, whatever its blend.
  'projectile',
  'explosion',
  'debris',
  'effect-particle'
] as const;

/** One scan class. */
export type ScanClass = (typeof SCAN_CLASSES)[number];

/** One candidate source. */
export type ScanRow = Readonly<{
  class: ScanClass;
  /** `path:line` of the evidence (scripts relative to the decompiled base, shapes to the converted shapes). */
  evidence: string;
  /** Raw fields the decisions are derived from (datablock fields, material flags, mission fields). */
  fields: Readonly<Record<string, string>>;
  /** The row's id: `<class>:<name>`, stable across runs. */
  id: string;
  /** The maps that place it (missions), or `[]` for a datablock or shape any map may use. */
  maps: readonly string[];
}>;

/** One parsed `datablock Kind(Name : Parent) { ... };`, with its fields (parent fields merged in). */
type Datablock = {
  readonly evidence: string;
  readonly fields: Record<string, string>;
  readonly kind: string;
  readonly name: string;
};

/** Lists files under `dir` with `extension`, recursively, sorted. */
const filesUnder = (dir: string, extension: string): string[] => {
  if (!existsSync(dir)) return [];

  const out: string[] = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);

    if (entry.isDirectory()) out.push(...filesUnder(path, extension));
    else if (entry.name.endsWith(extension)) out.push(path);
  }

  return out.sort();
};

/** The `key = "value";` fields of a block body (keys lower-cased: TorqueScript field names ignore case). */
const fieldsOf = (body: string) => {
  const fields: Record<string, string> = {};

  // An indexed field is written `colors["0"]` or `emitter[0]`; both become `colors[0]` (T-463: the quoted form was
  // dropped, so no particle colour key and no explosion `emitter[n]` was read).
  for (const match of body.matchAll(
    /^\s*([A-Za-z_]\w*)(?:\[\s*"?(\w+)"?\s*\])?\s*=\s*"?([^";]*)"?\s*;/gmu
  )) {
    const [, name, index, value] = match;

    if (name !== undefined && value !== undefined) {
      fields[(index === undefined ? name : `${name}[${index}]`).toLowerCase()] =
        value.trim();
    }
  }

  return fields;
};

/** The 1-based line of `offset` in `text`. */
const lineOf = (text: string, offset: number) =>
  text.slice(0, offset).split('\n').length;

/** Every datablock of the server scripts, parents merged (a parent declared later is merged when found). */
export const readDatablocks = (base: string) => {
  const server = join(base, 'server');
  const blocks = new Map<string, Datablock & { parent?: string }>();

  for (const file of filesUnder(server, '.cs')) {
    const text = readFileSync(file, 'utf8');

    for (const match of text.matchAll(
      /datablock\s+(\w+)\s*\(\s*(\w+)\s*(?::\s*(\w+))?\s*\)\s*\{([\s\S]*?)\n\s*\};/gu
    )) {
      const [, kind, name, parent, body] = match;

      if (kind === undefined || name === undefined || body === undefined)
        continue;

      blocks.set(name.toLowerCase(), {
        evidence: `script:${relative(base, file)}:${String(lineOf(text, match.index))}`,
        fields: fieldsOf(body),
        kind,
        name,
        ...(parent === undefined ? {} : { parent: parent.toLowerCase() })
      });
    }
  }

  /** A block's fields with its parents' under them. */
  const resolved = (key: string, depth = 0): Record<string, string> => {
    const block = blocks.get(key);

    if (block === undefined || depth > 8) return {};

    return {
      ...(block.parent === undefined ? {} : resolved(block.parent, depth + 1)),
      ...block.fields
    };
  };

  return [...blocks.entries()].map(([key, block]) => ({
    evidence: block.evidence,
    fields: resolved(key),
    kind: block.kind,
    name: block.name
  }));
};

/** The `new Kind(Name) { ... };` objects of a mission, with their fields and line. */
const missionObjects = (text: string) => {
  // Objects nest (a `SimGroup` holds the rest), so an object's own fields are the lines between its header and the next
  // header or the next `};`, whichever comes first.
  const headers = [...text.matchAll(/new\s+(\w+)\s*\(\s*(\w*)\s*\)\s*\{/gu)];

  return headers.map((match, index) => {
    const start = match.index + match[0].length;
    const nextHeader = headers[index + 1]?.index ?? text.length;
    const close = text.indexOf('};', start);
    const end = Math.min(nextHeader, close === -1 ? text.length : close);

    return {
      fields: fieldsOf(text.slice(start, end)),
      kind: match[1] ?? '',
      line: lineOf(text, match.index),
      name: match[2] ?? ''
    };
  });
};

/** The JSON chunk of a binary glTF. */
const glbJson = (path: string) => {
  const bytes = readFileSync(path);
  const length = bytes.readUInt32LE(12);

  return JSON.parse(bytes.subarray(20, 20 + length).toString('utf8')) as {
    readonly materials?: readonly {
      readonly extras?: {
        readonly dts?: {
          readonly dtsFlagNames?: readonly string[];
          readonly texture?: string;
        };
      };
      readonly name?: string;
    }[];
    readonly meshes?: readonly {
      readonly primitives: readonly { readonly material?: number }[];
    }[];
  };
};

/** The terrain material names a `.ter` file's header lists (`base/data/terrains/hotrock`, ...). */
const terrainMaterials = (path: string) => {
  if (!existsSync(path)) return [];

  const text = readFileSync(path).toString('latin1');

  return [
    ...new Set(
      [...text.matchAll(/base\/data\/(?:terrains|textures)\/(\w+)/gu)].map(
        (match) => match[1] ?? ''
      )
    )
  ].filter((name) => name !== '');
};

/** Where the scan reads. */
export type ScanRoots = Readonly<{
  /** `work/assets/data/missions` (the `.ter` files). */
  assetsMissions: string;
  /** `work/scripts/decompiled/base`. */
  scripts: string;
  /** `work/converted/data/shapes`. */
  shapes: string;
}>;

/** The roots under a repository root. */
export const scanRootsOf = (root: string): ScanRoots => ({
  assetsMissions: join(root, 'work/assets/data/missions'),
  scripts: join(root, 'work/scripts/decompiled/base'),
  shapes: join(root, 'work/converted/data/shapes')
});

/** Whether the data the scan reads is present (it is git-ignored). */
export const scanDataPresent = (roots: ScanRoots) =>
  existsSync(join(roots.scripts, 'server/item.cs')) &&
  existsSync(join(roots.scripts, 'data/missions/world_4.mis')) &&
  existsSync(roots.shapes);

/** A number field, 0 when absent. */
const num = (fields: Readonly<Record<string, string>>, key: string) =>
  Number(fields[key] ?? 0) || 0;

/** The particle datablock names of an emitter's `particles` field (a tab- or space-separated list). */
const particleNames = (value: string | undefined) =>
  (value ?? '').split(/\s+/u).filter(Boolean);

/** The fields of a datablock that name the emitters, explosions and debris it starts. */
const REFERENCES = {
  debrisdata: ['emitters[0]', 'emitters[1]'],
  explosiondata: [
    'particleemitter',
    'emitter[0]',
    'emitter[1]',
    'emitter[2]',
    'emitter[3]',
    'debris',
    'subexplosion[0]',
    'subexplosion[1]',
    'subexplosion[2]',
    'subexplosion[3]',
    'subexplosion[4]'
  ],
  guidedprojectiledata: [
    'particleemitter',
    'particlewateremitter',
    'explosion',
    'waterexplosion'
  ],
  projectiledata: [
    'particleemitter',
    'particlewateremitter',
    'explosion',
    'waterexplosion'
  ]
} as const satisfies Record<string, readonly string[]>;

/**
 * The weapons' effect rows: `projectile:<ProjectileData>` (with `weapons`, the images that fire it), `explosion:`,
 * `debris:` and `effect-particle:<ParticleData>` for every particle a projectile, explosion or debris reaches through
 * its emitters (`ParticleEmitterData.particles`), sub-explosions and debris.
 */
const weaponEffectRows = (datablocks: readonly Datablock[]): ScanRow[] => {
  const byName = new Map(
    datablocks.map((block) => [block.name.toLowerCase(), block])
  );
  const rows: ScanRow[] = [];
  const weaponsOf = new Map<string, string[]>();

  for (const block of datablocks) {
    const projectile = block.fields.projectile;

    if (
      block.kind.toLowerCase() !== 'shapebaseimagedata' ||
      projectile === undefined
    )
      continue;

    const list = weaponsOf.get(projectile.toLowerCase()) ?? [];

    list.push(block.name.replace(/Image$/u, ''));
    weaponsOf.set(projectile.toLowerCase(), list);
  }

  const particles = new Set<string>();
  // The particles of a projectile's own trail emitters (`particleEmitter`, `particleWaterEmitter`).
  const trails = new Set<string>();

  for (const block of datablocks) {
    const kind = block.kind.toLowerCase();

    if (kind !== 'projectiledata' && kind !== 'guidedprojectiledata') continue;

    for (const field of ['particleemitter', 'particlewateremitter']) {
      const emitter = byName.get((block.fields[field] ?? '').toLowerCase());

      for (const particle of particleNames(emitter?.fields.particles)) {
        const found = byName.get(particle.toLowerCase());

        if (found !== undefined) trails.add(found.name);
      }
    }
  }

  /** Walks what a block starts, collecting the particles. */
  const walk = (name: string | undefined, seen: Set<string>) => {
    const block =
      name === undefined ? undefined : byName.get(name.toLowerCase());

    if (block === undefined || seen.has(block.name)) return;
    seen.add(block.name);

    const kind = block.kind.toLowerCase();

    if (kind === 'particleemitterdata') {
      for (const particle of particleNames(block.fields.particles)) {
        if (
          byName.get(particle.toLowerCase())?.kind.toLowerCase() ===
          'particledata'
        ) {
          particles.add(byName.get(particle.toLowerCase())?.name ?? particle);
        }
      }

      return;
    }

    for (const field of (
      REFERENCES as Record<string, readonly string[] | undefined>
    )[kind] ?? []) {
      walk(block.fields[field], seen);
    }
  };

  for (const block of datablocks) {
    const kind = block.kind.toLowerCase();
    /** Adds this block's row of `kindOf`. */
    const row = (
      kindOf: ScanClass,
      fields: Readonly<Record<string, string>>
    ) => {
      rows.push({
        class: kindOf,
        evidence: block.evidence,
        fields,
        id: `${kindOf}:${block.name}`,
        maps: []
      });
    };

    if (kind === 'projectiledata' || kind === 'guidedprojectiledata') {
      row('projectile', {
        ...block.fields,
        weapons: (weaponsOf.get(block.name.toLowerCase()) ?? [])
          .sort()
          .join(' ')
      });
      walk(block.name, new Set());
    } else if (kind === 'explosiondata') {
      row('explosion', block.fields);
      walk(block.name, new Set());
    } else if (kind === 'debrisdata') {
      row('debris', block.fields);
      walk(block.name, new Set());
    }
  }

  for (const name of particles) {
    const block = byName.get(name.toLowerCase());

    if (block !== undefined) {
      rows.push({
        class: 'effect-particle',
        evidence: block.evidence,
        fields: { ...block.fields, trail: trails.has(block.name) ? '1' : '0' },
        id: `effect-particle:${block.name}`,
        maps: []
      });
    }
  }

  return rows;
};

/** Runs the scan: every candidate row, sorted by id. */
// spec: docs/modern-rendering/emissives.md#emissive-pass-as-built-t-463
export const scanEmissives = (roots: ScanRoots): ScanRow[] => {
  const rows: ScanRow[] = [];

  // 1. Shape materials flagged self-illuminated or additive (the DTS flags the converter keeps).
  for (const file of filesUnder(roots.shapes, '.glb')) {
    if (file.endsWith('.ktx2.glb')) continue;

    const path = relative(roots.shapes, file);

    const { materials, meshes } = glbJson(file);
    // Count DTS material slots bound to geometry. An IFL's other GLB materials only supply replacement frames.
    const slots = new Set(
      meshes?.flatMap((mesh) => mesh.primitives.map(({ material }) => material))
    );
    for (const index of slots) {
      const material = index === undefined ? undefined : materials?.[index];
      if (material === undefined) continue;
      const flags = material.extras?.dts?.dtsFlagNames ?? [];

      if (!flags.includes('selfIlluminating') && !flags.includes('additive'))
        continue;

      rows.push({
        class: 'shape-material',
        evidence: `shapes:${path}#${material.name ?? ''}`,
        fields: {
          flags: flags.join(' '),
          texture: material.extras?.dts?.texture ?? ''
        },
        id: `shape-material:${path}#${material.name ?? ''}`,
        maps: []
      });
    }
  }

  const datablocks = readDatablocks(roots.scripts);

  // 2. Datablocks: projectile and explosion lights, item lights, additive particles.
  for (const block of datablocks) {
    const { fields } = block;
    const kind = block.kind.toLowerCase();

    if (
      kind === 'projectiledata' &&
      (fields.haslight === '1' || fields.haslight === 'true')
    ) {
      rows.push({
        class: 'projectile-light',
        evidence: block.evidence,
        fields,
        id: `projectile-light:${block.name}`,
        maps: []
      });
    } else if (
      kind === 'explosiondata' &&
      (num(fields, 'lightstartradius') > 0 || num(fields, 'lightendradius') > 0)
    ) {
      rows.push({
        class: 'explosion-light',
        evidence: block.evidence,
        fields,
        id: `explosion-light:${block.name}`,
        maps: []
      });
    } else if (
      kind === 'itemdata' &&
      fields.lighttype !== undefined &&
      fields.lighttype !== 'NoLight'
    ) {
      rows.push({
        class: 'item-light',
        evidence: block.evidence,
        fields,
        id: `item-light:${block.name}`,
        maps: []
      });
    } else if (kind === 'particledata' && fields.useinvalpha === '0') {
      rows.push({
        class: 'particle',
        evidence: block.evidence,
        fields,
        id: `particle:${block.name}`,
        maps: []
      });
    }
  }

  rows.push(...weaponEffectRows(datablocks));

  // 3. Mission objects: liquids other than water, lightning, sun flares, static lights, interiors; terrain materials.
  const missionsDir = join(roots.scripts, 'data/missions');
  const byId = new Map<
    string,
    {
      evidence: string;
      fields: Record<string, string>;
      kind: ScanClass;
      maps: Set<string>;
    }
  >();
  /** Adds a mission row, merging the maps of one id. */
  const add = (
    id: string,
    kind: ScanClass,
    evidence: string,
    fields: Record<string, string>,
    map: string
  ) => {
    const known = byId.get(id);

    if (known === undefined)
      byId.set(id, { evidence, fields, kind, maps: new Set([map]) });
    else known.maps.add(map);
  };

  for (const file of filesUnder(missionsDir, '.mis')) {
    const map = relative(missionsDir, file).replace(/\.mis$/u, '');
    const text = readFileSync(file, 'utf8');
    /** The evidence of a mission line. */
    const at = (line: number) =>
      `script:${relative(roots.scripts, file)}:${String(line)}`;

    for (const object of missionObjects(text)) {
      const kind = object.kind.toLowerCase();

      if (kind === 'waterblock') {
        add(
          `liquid:${object.fields.liquidtype ?? ''}:${object.fields.surfacetexture ?? ''}`,
          'liquid',
          at(object.line),
          object.fields,
          map
        );
      } else if (kind === 'lightning') {
        add(
          `lightning:${object.name}`,
          'lightning',
          at(object.line),
          object.fields,
          map
        );
      } else if (kind === 'fxsunlight') {
        add(
          'sun-flare:fxSunLight',
          'sun-flare',
          at(object.line),
          object.fields,
          map
        );
      } else if (kind === 'sguniversalstaticlight') {
        add(
          `static-light:${map}:${object.name}`,
          'static-light',
          at(object.line),
          object.fields,
          map
        );
      } else if (kind === 'interiorinstance') {
        const file = (object.fields.interiorfile ?? '').split('/').pop() ?? '';

        add(
          `interior:${file}`,
          'interior',
          at(object.line),
          object.fields,
          map
        );
      }
    }

    for (const material of terrainMaterials(
      join(roots.assetsMissions, `${map}.ter`)
    )) {
      add(
        `terrain-material:${material}`,
        'terrain-material',
        `assets:data/missions/${map}.ter`,
        {},
        map
      );
    }
  }

  for (const [id, row] of byId) {
    rows.push({
      class: row.kind,
      evidence: row.evidence,
      fields: row.fields,
      id,
      maps: [...row.maps].sort()
    });
  }

  return rows.sort((left, right) =>
    left.id < right.id ? -1 : left.id > right.id ? 1 : 0
  );
};

/** The ids of rows the decisions do not decide (the completeness check; a planted row must appear here). */
export const undecided = (
  rows: readonly ScanRow[],
  decided: Readonly<Record<string, unknown>>
) => rows.filter((row) => !Object.hasOwn(decided, row.id)).map((row) => row.id);

/** The colour keys of a `ParticleData` (`colors[0..3]`, r g b a), as the scan's fields hold them. */
const colourKeysOf = (fields: Readonly<Record<string, string>>) =>
  [0, 1, 2, 3]
    .map((index) => fields[`colors[${String(index)}]`])
    .filter((value): value is string => value !== undefined)
    .map((value) => value.split(/\s+/u).map(Number));

/**
 * A weapon effect particle's gain class, from its datablock (T-463): `trail` for a projectile's own trail particle; `fire`
 * when a colour key is a saturated, bright colour (saturation at least 0.6 and its largest channel at least 0.5: an
 * emitted flame, spark or glow); `smoke` otherwise (grey, white, dust and vapour ramps, lit by the explosion, not
 * self-lit). Read from the colour keys, never from a name or texture.
 */
// spec: docs/modern-rendering/emissives.md#weapons-projectiles-and-explosions-t-463
export const gainClassOf = (
  fields: Readonly<Record<string, string>>
): 'fire' | 'smoke' | 'trail' => {
  if (fields.trail === '1') return 'trail';

  const fire = colourKeysOf(fields).some(([r = 0, g = 0, b = 0]) => {
    const high = Math.max(r, g, b);
    const low = Math.min(r, g, b);

    return high >= 0.5 && (high - low) / high >= 0.6;
  });

  return fire ? 'fire' : 'smoke';
};
