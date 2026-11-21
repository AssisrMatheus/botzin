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

/** One row: how much the class reflects (scales the Fresnel term) and how blurred (the sky cube's mip fraction). */
export type ReflectiveRow = {
  readonly amount: number;
  /** Why: what the texture shows, which decides the value. */
  readonly reason: string;
  readonly roughness: number;
};

/**
 * The authored Modern table (look values, reviewed against the textures; not the original's data). Amounts multiply a
 * Schlick Fresnel at F0 0.04, so head-on a `painted-metal` surface adds under 1 % of the sky and at grazing angles 15 %:
 * nothing reads as chrome. T-467 retune (owner, 2026-11-20: reflections support the hand-painted look): plated metal
 * broad and rough (0.35, 0.55; was 0.30, 0.25), painted metal and the bots a soft sheen (0.15, 0.5; was 0.25, 0.35),
 * painted structures and the env-mapped hint duller (0.10, 0.65 and 0.15, 0.45); glass and worn metal unchanged. Every
 * term also takes 70 % of the albedo's hue (`reflections.albedoTint`), so a reflection keeps the paint's colour.
 */
// spec: docs/modern-rendering/reflections.md#reflective-materials
export const REFLECTIVE_TABLE: Readonly<
  Record<ReflectiveClass, ReflectiveRow>
> = {
  'env-mapped': {
    amount: 0.15,
    reason:
      'the original leaves environment mapping on (no NeverEnvMap): the whale skin and one bot debris skin; a wet or painted sheen',
    roughness: 0.45
  },
  glass: {
    amount: 0.6,
    reason:
      'window panes drawn in the interiors (WIND-OW*, WINDOWS_METAL_GREEN): smooth glass, transparency untouched',
    roughness: 0.05
  },
  matte: {
    amount: 0,
    reason:
      'rock, wood, bones, foliage, brick, concrete, terrain and effects: hand-painted diffuse',
    roughness: 1
  },
  'painted-metal': {
    amount: 0.15,
    reason:
      'the bots, their weapons, drones and pickups: clean painted metal panels with bare metal trim (BTZ01 sheet, botg2 sheet)',
    roughness: 0.5
  },
  'painted-structure': {
    amount: 0.1,
    reason:
      'painted pipes, platforms and containers: dull paint over metal, scuffed',
    roughness: 0.65
  },
  'plated-metal': {
    amount: 0.35,
    reason:
      'station panels and floor or wall plates (metalplate*, MET*WALL*, station): smooth plates, rivets',
    roughness: 0.55
  },
  'worn-metal': {
    amount: 0.02,
    reason:
      'rusted or weathered metal (ironbridge, steelship, RUSTY_PLATES, CRUSTDOOR2, metal rods): matte but for a faint, rough sky tint (owner: worn metal matte or nearly so)',
    roughness: 0.95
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
