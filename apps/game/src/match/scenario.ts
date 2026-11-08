// Match scenarios (T-164): a dev override of the match's starting state, never a rule of the original. `?scenario=` carries
// compact JSON or the name of a file under `apps/game/scenarios/`; this module parses and validates it (a bad value is refused
// with a message, never clamped) and records the choice for `hotSeatSetup`, which puts it into the setup document. The sim
// applies it at match start (`packages/sim/src/scenario.rs`), so it is part of the hashed state, and the share URL keeps the
// query, so both peers of a relay match open the same scenario. Docs: `docs/architecture/scenarios.md`.

/** One bot's overrides (`BotScenario` in `scenario.rs`). */
export type BotScenario = {
  readonly ammo?: number;
  readonly client: number;
  readonly damage?: number;
  readonly lookAt?: readonly [number, number];
  readonly lookAtClient?: number;
  readonly pitch?: number;
  readonly position?: ScenarioPoint;
  readonly slot?: number;
  readonly yaw?: number;
};

/** A scenario (`Scenario` in `scenario.rs`); every value is optional. */
export type Scenario = {
  readonly bots?: readonly BotScenario[];
  readonly round?: number;
  readonly scores?: readonly {
    readonly client: number;
    readonly kills?: number;
    readonly score?: number;
  }[];
  readonly seed?: readonly [number, number];
  readonly turnClient?: number;
  readonly turnNum?: number;
  readonly wind?: {
    readonly direction: readonly [number, number];
    readonly fromTurn?: number;
    readonly speed: number;
  };
};

/** A point on the map: `[x, y]` (ground height plus 1 m) or `[x, y, z]`. */
export type ScenarioPoint =
  readonly [number, number, number] | readonly [number, number];

type Fields = Readonly<Record<string, unknown>>;

/** A scenario that was refused, with the reason and the path of the value. */
export class ScenarioError extends Error {
  /** Names the refused value in the message. */
  constructor(path: string, reason: string) {
    super(`scenario ${path}: ${reason}`);
    this.name = 'ScenarioError';
  }
}

/** Reads `value` as an object whose keys are all in `allowed`. */
const fieldsOf = (value: unknown, allowed: readonly string[], path: string) => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ScenarioError(path, 'must be an object');
  }

  const unknown = Object.keys(value).find((key) => !allowed.includes(key));

  if (unknown !== undefined) {
    throw new ScenarioError(path, `has an unknown key \`${unknown}\``);
  }

  return value as Fields;
};

/** A finite number, or undefined when absent. */
const numberAt = (fields: Fields, key: string, path: string) => {
  const value = fields[key];

  if (value === undefined) {
    return undefined;
  }

  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ScenarioError(`${path}.${key}`, 'must be a finite number');
  }

  return value;
};

/** An integer in `min..=max`, or undefined when absent. */
const integerAt = (
  fields: Fields,
  key: string,
  path: string,
  min: number,
  max: number
) => {
  const value = numberAt(fields, key, path);

  if (
    value !== undefined &&
    !(Number.isInteger(value) && value >= min && value <= max)
  ) {
    throw new ScenarioError(
      `${path}.${key}`,
      `must be a whole number from ${String(min)} to ${String(max)}`
    );
  }

  return value;
};

/** An array of `length` finite numbers in `lengths`, or undefined when absent. */
const tupleAt = (
  fields: Fields,
  key: string,
  path: string,
  lengths: readonly number[]
) => {
  const value = fields[key];

  if (value === undefined) {
    return undefined;
  }

  if (
    !Array.isArray(value) ||
    !lengths.includes(value.length) ||
    value.some((item) => typeof item !== 'number' || !Number.isFinite(item))
  ) {
    throw new ScenarioError(
      `${path}.${key}`,
      `must be ${lengths.join(' or ')} finite numbers`
    );
  }

  return value as number[];
};

/** Keeps only the defined entries, so the JSON the sim reads has no `null`s. */
const defined = <T extends object>(entries: T) =>
  Object.fromEntries(
    Object.entries(entries).filter(([, value]) => value !== undefined)
  ) as T;

/** Validates one bot entry. */
const parseBot = (value: unknown, path: string): BotScenario => {
  const fields = fieldsOf(
    value,
    [
      'ammo',
      'client',
      'damage',
      'lookAt',
      'lookAtClient',
      'pitch',
      'position',
      'slot',
      'yaw'
    ],
    path
  );
  const client = integerAt(fields, 'client', path, 0, 255);

  if (client === undefined) {
    throw new ScenarioError(`${path}.client`, 'is required');
  }

  const facings = ['yaw', 'lookAt', 'lookAtClient'].filter(
    (key) => fields[key] !== undefined
  );

  if (facings.length > 1) {
    throw new ScenarioError(
      path,
      `sets more than one of yaw, lookAt and lookAtClient (${facings.join(', ')})`
    );
  }

  const damage = numberAt(fields, 'damage', path);

  if (damage !== undefined && damage < 0) {
    throw new ScenarioError(`${path}.damage`, 'must not be negative');
  }

  return defined({
    ammo: integerAt(fields, 'ammo', path, 0, 65_535),
    client,
    damage,
    lookAt: tupleAt(fields, 'lookAt', path, [2]) as
      [number, number] | undefined,
    lookAtClient: integerAt(fields, 'lookAtClient', path, 0, 255),
    pitch: numberAt(fields, 'pitch', path),
    position: tupleAt(fields, 'position', path, [2, 3]) as
      ScenarioPoint | undefined,
    slot: integerAt(fields, 'slot', path, 0, 9),
    yaw: numberAt(fields, 'yaw', path)
  });
};

/** Validates the wind entry. */
const parseWind = (value: unknown): NonNullable<Scenario['wind']> => {
  const fields = fieldsOf(value, ['direction', 'fromTurn', 'speed'], 'wind');
  const direction = tupleAt(fields, 'direction', 'wind', [2]);
  const speed = integerAt(fields, 'speed', 'wind', 0, 255);

  if (direction === undefined || speed === undefined) {
    throw new ScenarioError('wind', 'needs direction and speed');
  }

  if (direction[0] === 0 && direction[1] === 0) {
    throw new ScenarioError('wind.direction', 'must not be [0, 0]');
  }

  return defined({
    direction: direction as [number, number],
    fromTurn: integerAt(fields, 'fromTurn', 'wind', 0, 4_294_967_295),
    speed
  });
};

/** Validates one score entry. */
const parseScore = (value: unknown, path: string) => {
  const fields = fieldsOf(value, ['client', 'kills', 'score'], path);
  const client = integerAt(fields, 'client', path, 0, 255);

  if (client === undefined) {
    throw new ScenarioError(`${path}.client`, 'is required');
  }

  return defined({
    client,
    kills: integerAt(fields, 'kills', path, 0, 4_294_967_295),
    score: integerAt(fields, 'score', path, -2_147_483_648, 2_147_483_647)
  });
};

/** Maps each entry of an optional array through `parse`. */
const listAt = <T>(
  fields: Fields,
  key: string,
  parse: (value: unknown, path: string) => T
) => {
  const value = fields[key];

  if (value === undefined) {
    return undefined;
  }

  if (!Array.isArray(value)) {
    throw new ScenarioError(key, 'must be an array');
  }

  return value.map((entry, index) => parse(entry, `${key}[${String(index)}]`));
};

/**
 * Validates a parsed scenario document. Unknown keys, non-finite numbers, fractions where a count is wanted, a zero round
 * or turn number, a zero wind direction and conflicting facings are refused with a message naming the value. Whether a
 * client exists, a position is on the map or a damage is below the bot's maximum is the sim's to refuse at match start
 * (it knows the content).
 */
export const validateScenario = (value: unknown): Scenario => {
  const fields = fieldsOf(
    value,
    ['bots', 'round', 'scores', 'seed', 'turnClient', 'turnNum', 'wind'],
    'document'
  );
  const seed = tupleAt(fields, 'seed', 'document', [2]);
  const round = integerAt(fields, 'round', 'document', 1, 4_294_967_295);
  const turnNum = integerAt(fields, 'turnNum', 'document', 1, 4_294_967_295);

  if (
    seed?.some(
      (word) => !Number.isInteger(word) || word < 0 || word > 4_294_967_295
    )
  ) {
    throw new ScenarioError(
      'document.seed',
      'must be two whole numbers from 0 to 4294967295'
    );
  }

  return defined({
    bots: listAt(fields, 'bots', parseBot),
    round,
    scores: listAt(fields, 'scores', parseScore),
    seed: seed as [number, number] | undefined,
    turnClient: integerAt(fields, 'turnClient', 'document', 0, 255),
    turnNum,
    wind: fields.wind === undefined ? undefined : parseWind(fields.wind)
  });
};

/** Parses scenario JSON text and validates it; a failure is the `ScenarioError`, returned. */
export const parseScenario = (text: string): Scenario | ScenarioError => {
  try {
    return validateScenario(JSON.parse(text));
  } catch (error) {
    return error instanceof ScenarioError
      ? error
      : new ScenarioError('document', 'is not JSON');
  }
};

/** A `?scenario=` value that is a file name under `apps/game/scenarios/`: letters, digits, `-` and `_` only. */
export const isScenarioName = (raw: string) => /^[\w-]+$/.test(raw);

/** The URL of a named scenario on the dev route (`astro.config.mjs`). */
export const scenarioUrl = (name: string) => `/__dev/scenarios/${name}.json`;

/** `?scenario=` as the compact JSON it holds, or the name of a file; null when absent. */
export const scenarioParam = (
  raw: null | string
): null | { readonly json: string } | { readonly name: string } => {
  const text = raw?.trim() ?? '';

  if (text === '') {
    return null;
  }

  return text.startsWith('{') ? { json: text } : { name: text };
};

let chosen: Scenario | undefined;

/** Records the scenario before the match starts (the shell reads the URL once); undefined clears it. */
export const chooseScenario = (scenario: Scenario | undefined) => {
  chosen = scenario;
};

/** The recorded scenario, which `hotSeatSetup` puts into the setup. */
export const chosenScenario = () => chosen;
