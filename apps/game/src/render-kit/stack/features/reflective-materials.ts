// Which shape and interior materials reflect under the Modern Reflection quality levels, and how much (T-459, owner
// addition 2026-11-20; reflections.md "Reflective materials"). The original says almost nothing: of the 138 DTS
// materials the converted shapes carry, 136 set `NeverEnvMap` (flag bit 64, `extras.dts.dtsFlags`; T-459 scan of
// `work/converted/data/shapes`), and the interiors carry no environment-map field at all. So the original's flag is a
// hint, not the gate: an authored table names each surface class by what its texture shows (painted or plated metal,
// worn metal, glass, wet skin), with an amount and a blur. These are this port's Modern look values, not facts about
// the original; the `reflections` levers tune every class. Classic draws none of it. Pure data: no three.js.
// spec: docs/modern-rendering/reflections.md#reflective-materials

/** The surface classes of the authored table. */
export const REFLECTIVE_CLASSES = [
  'painted-metal',
  'plated-metal',
  'painted-structure',
  'worn-metal',
  'glass',
  'env-mapped',
  'matte'
] as const;

/** One class. */
export type ReflectiveClass = (typeof REFLECTIVE_CLASSES)[number];

/** One row: environment reflection amount/roughness and stylized direct sun specular parameters. */
export type ReflectiveRow = {
  readonly amount: number;
  /** Why: what the texture shows, which decides the value. */
  readonly reason: string;
  readonly roughness: number;
  /** Roughness of the stylized direct sun highlight (T-517); unused when `specStrength === 0`. */
  readonly specRoughness: number;
  /** Peak direct sun highlight strength (T-517); > 0 on metal classes and glass only. */
  readonly specStrength: number;
};

/**
 * The authored Modern table (look values, reviewed against the textures; not the original's data). T-517 retune:
 * paired with Lagarde roughness-attenuated Fresnel, albedo cavity occlusion and specular AO/shadow occlusion so
 * hand-painted albedo dominates and scuffed plates or bots never read as chrome or plastic. Direct sun specular is
 * gated strictly to the metal classes (`plated-metal`, `painted-metal`, `painted-structure`) and `glass`; screen-space
 * reflections at `ultra` run only on classes at or below {@link SSR_MAX_ROUGHNESS} (`glass`).
 */
// spec: docs/modern-rendering/reflections.md#reflective-materials
export const REFLECTIVE_TABLE: Readonly<
  Record<ReflectiveClass, ReflectiveRow>
> = {
  'env-mapped': {
    amount: 0.06,
    reason:
      'the original leaves environment mapping on (no NeverEnvMap): the whale skin and one bot debris skin; subtle rough sheen',
    roughness: 0.6,
    specRoughness: 1,
    specStrength: 0
  },
  glass: {
    amount: 0.3,
    reason:
      'window panes drawn in the interiors (WIND-OW*, WINDOWS_METAL_GREEN): smooth glass, transparency untouched, only SSR class at ultra',
    roughness: 0.15,
    specRoughness: 0.12,
    specStrength: 0.3
  },
  matte: {
    amount: 0,
    reason:
      'rock, wood, bones, foliage, brick, concrete, terrain and effects: hand-painted diffuse',
    roughness: 1,
    specRoughness: 1,
    specStrength: 0
  },
  'painted-metal': {
    amount: 0.06,
    reason:
      'the bots, their weapons, drones and pickups: painted metal panels with restrained satin highlight and soft sky tint (T-517)',
    roughness: 0.75,
    specRoughness: 0.55,
    specStrength: 0.08
  },
  'painted-structure': {
    amount: 0.03,
    reason:
      'painted pipes, platforms and containers: dull scuffed paint over metal with a whisper of sun highlight (T-517)',
    roughness: 0.85,
    specRoughness: 0.75,
    specStrength: 0.03
  },
  'plated-metal': {
    amount: 0.55,
    reason:
      'station panels and floor or wall plates (metalplate*, MET*WALL*, station): scuffed steel plates, cavity-masked rough satin, no SSR (T-517)',
    roughness: 0.6,
    specRoughness: 0.5,
    specStrength: 0.1
  },
  'worn-metal': {
    amount: 0.01,
    reason:
      'rusted or weathered metal (ironbridge, steelship, RUSTY_PLATES, CRUSTDOOR2, metal rods): matte but for a faint rough sky tint (T-517)',
    roughness: 0.95,
    specRoughness: 1,
    specStrength: 0
  }
};

/** Material names by class (lower case, file extension and path dropped). */
const NAMES: Readonly<
  Record<Exclude<ReflectiveClass, 'env-mapped' | 'matte'>, readonly string[]>
> = {
  glass: ['wind-owa', 'wind-owb', 'windows_metal_green'],
  'painted-metal': [
    'player',
    'bot_g202',
    'ammopack',
    'assaultrifle',
    'decoysystem',
    'dirigible',
    'dualcannon',
    'flak',
    'flakcannon',
    'flack_projectile',
    'flack_subprojectile',
    'gluepistol',
    'grenadelauncher',
    'guidedmissile',
    'healthpack',
    'itempack',
    'itempack_g2',
    'lightdualcannon',
    'lightflak',
    'lightflakcannon',
    'lightrocketlauncher',
    'lightrollinggrenade',
    'lightsniperrifle',
    'lightvulcan',
    'machinegun',
    'novagun',
    'pistol',
    'repairdrone',
    'rocketlauncher',
    'rollinggrenade',
    'shielddrone',
    'singlecannon',
    'sniperrifle',
    'teleport_g2',
    'teleportgun',
    'vulcan',
    'wallpistol'
  ],
  'painted-structure': ['chimney', 'container_brown', 'pipe1', 'platform'],
  'plated-metal': [
    'ground_grid',
    'ground_metal_01',
    'm_barrelside',
    'metal_platedark',
    'metal_stitch',
    'metalplate1',
    'metalplate3',
    'metalplate4',
    'metalplate5',
    'metsup01',
    'metwall02a',
    'metwall02b',
    'metwall02y',
    'mrc_metwall01',
    'mrc_metwall02',
    'mrc_metwall02a',
    'mrc_metwall02b',
    'rivetbox',
    'station',
    'wall_metal_grey'
  ],
  'worn-metal': [
    'crustdoor2',
    'debris',
    'ironbridge',
    'metalplate2',
    'metalrods',
    'oldpaint1',
    'rusty_plates',
    'steelship'
  ]
};

/** Name to class, built once. */
const BY_NAME = new Map<string, ReflectiveClass>(
  Object.entries(NAMES).flatMap(([cls, names]) =>
    names.map((name) => [name, cls as ReflectiveClass] as const)
  )
);

/** DTS material flags that never reflect: translucent, additive, subtractive, self-illuminating (effects and glows). */
const EFFECT_FLAGS = 4 | 8 | 16 | 32;

/** `NeverEnvMap` (Torque `TSMaterialList::NeverEnvMap`, bit 6). */
export const NEVER_ENV_MAP = 64;

/** A material's name as the table keys it: lower case, no directory, no `.png`. */
export const tableName = (name: string) =>
  (name.split(/[\\/]/u).pop() ?? name)
    .toLowerCase()
    .replace(/\.(png|jpg|bmp)$/u, '');

/**
 * The class of a material from its name and, for a DTS shape, its flags (`undefined` for interiors and plain meshes):
 * effects never reflect; a named surface takes its row; an unnamed DTS material the original leaves env-mapped takes
 * `env-mapped`; everything else is matte.
 */
// spec: docs/modern-rendering/reflections.md#reflective-materials
export const reflectiveClassOf = (
  name: string,
  dtsFlags: number | undefined
): ReflectiveClass => {
  if (dtsFlags !== undefined && (dtsFlags & EFFECT_FLAGS) !== 0) return 'matte';

  const named = BY_NAME.get(tableName(name));

  if (named !== undefined) return named;
  if (dtsFlags !== undefined && (dtsFlags & NEVER_ENV_MAP) === 0)
    return 'env-mapped';

  return 'matte';
};

/** The Fresnel F0 of the reflective materials (dielectric paint and glass: 0.04). */
export const MATERIAL_F0 = 0.04;

/** Maximum class roughness that takes screen-space reflections at `ultra` (T-517: glass only, never rough plates or bots). */
// spec: docs/modern-rendering/reflections.md#reflective-materials
export const SSR_MAX_ROUGHNESS = 0.2;

/** Whether a reflective material class takes screen-space reflections at `ultra` (`roughness <= SSR_MAX_ROUGHNESS`). */
// spec: docs/modern-rendering/reflections.md#reflective-materials
export const classMarchesScreen = (cls: ReflectiveClass) =>
  cls !== 'matte' && REFLECTIVE_TABLE[cls].roughness <= SSR_MAX_ROUGHNESS;

/** Whether a reflective material class applies the albedo-luminance cavity mask (`glass` keeps dark tinted panes reflective). */
// spec: docs/modern-rendering/reflections.md#reflective-materials
export const classCavityMasked = (cls: ReflectiveClass) =>
  cls !== 'matte' && cls !== 'glass';

/** Bot body material names (`tableName` form) that take the subtle lit-side sky-tinted rim (T-517). */
const BOT_MATERIALS: ReadonlySet<string> = new Set(['bot_g202', 'player']);

/** Whether a material belongs to a bot body (`player`, `bot_g202`; T-517). */
// spec: docs/modern-rendering/lighting-shadows.md#stylized-direct-lighting-t-517
export const isBotMaterial = (name: string) =>
  BOT_MATERIALS.has(tableName(name));
