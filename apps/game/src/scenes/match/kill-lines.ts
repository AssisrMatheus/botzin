// The kill, death and suicide lines of the chat log (T-180), from the sim's `killed` events as
// `GameConnection::onDeath` sends them (`script:base/server/game.cs:866-946`, `serverMessageAll`). Strings are the
// language file's (`work/t-005/game/lang/en-us.lng:260-276`). A server message carries no colour code (the strings have
// none; `clientCmdServerMessage` -> `onServerMessage`, `script:base/client/message.cs:21-25`), so the line takes the
// log's default colour.
import type { EventView } from '@botzin/snapshot/types';

/** `MsgGame*` strings: `%1` is the first name, `%2` the second. */
const LINES = {
  deadAcid: "%1 is color blind and didn't notice that the water was green!",
  deadEscape: '%1 bravely runs away!',
  deadLava: '%1 jumped on lava!',
  deadSpace: '%1 dived into space!',
  deadTrap: '%1 received a greek gift!',
  deadWater: '%1 forgot that the pressure increases with depth!',
  killAcid: '%2 drank acid juice thanks to %1 !',
  killBullsEye: '%1 bulls eye on %2',
  killCommon: '%1 killed %2 with a blow.',
  killDual: '%1 overpowered but won against %2',
  killLava: '%1 throwed %2 into the fire!',
  killRadius: '%2 was shot down by %1',
  killSpace: '%1 sent %2 to space!',
  killWater: '%1 sent %2 to take a bath!',
  selfKill1: '%1 played with the wrong toys!',
  selfKill2: '%1 have no notion of power!',
  suicide: '%1 becomes bored with life!'
} as const;

/** The hazard damage types of `onDeath` and the line pair each picks (`game.cs:888-912`). */
const HAZARDS = {
  AcidWater: ['killAcid', 'deadAcid'],
  DeepSpace: ['killSpace', 'deadSpace'],
  DeepWater: ['killWater', 'deadWater'],
  Lava: ['killLava', 'deadLava']
} as const;

/** What `onDeath` reads of the death. */
export type Death = {
  /** `%obj.lastDmg[amount]`; with `radius` it picks the `Common` line below 20 (`game.cs:919`). */
  readonly amount: number;
  /** `%dmgType` (the first field of `lastDmg[type]`). */
  readonly damageType: string;
  /** The credited killer's name (`%dmgClient.nameBase`), null when none or when it is the victim (a self-kill). */
  readonly killer: null | string;
  /** `%dmgSubType $= "Radius"`; `false` when the frame does not carry it (`HYPOTHESIS`, see the T-180 task file). */
  readonly radius: boolean;
  /** The victim's `nameBase`. */
  readonly victim: string;
};

/** `%1`/`%2` substitution of a language string. */
const format = (text: string, first: string, second: string) =>
  text.replace('%1', first).replace('%2', second);

/** The line `onDeath` sends for one death (`game.cs:888-936`), or null for the self-kill and suicide lines. */
export const killLine = (death: Death) => {
  const { damageType, killer, victim } = death;
  const hazard = HAZARDS[damageType as keyof typeof HAZARDS] as
    readonly [keyof typeof LINES, keyof typeof LINES] | undefined;

  if (hazard !== undefined) {
    return killer === null
      ? format(LINES[hazard[1]], victim, '')
      : format(LINES[hazard[0]], killer, victim);
  }

  if (damageType === 'MissionArea') {
    return format(LINES.deadEscape, victim, '');
  }

  if (damageType === 'BoobyTrap') {
    return format(LINES.deadTrap, victim, '');
  }

  if (killer === null) {
    // No other client: the caller picks the self-kill or suicide line (`game.cs:937-946`, `selfLine`).
    return null;
  }

  if (death.amount < 20 && death.radius) {
    return format(LINES.killCommon, killer, victim);
  }

  if (damageType === 'DualCannonProjectile') {
    return format(LINES.killDual, killer, victim);
  }

  return format(
    death.radius ? LINES.killRadius : LINES.killBullsEye,
    killer,
    victim
  );
};

/** The self-kill and suicide lines (`game.cs:937-946`): `selfKilled` is `isObject(%dmgClient)` (the victim itself). */
export const selfLine = (victim: string, selfKilled: boolean, roll: number) =>
  format(
    selfKilled
      ? roll > 50
        ? LINES.selfKill1
        : LINES.selfKill2
      : LINES.suicide,
    victim,
    ''
  );

/** What the feed needs of the room: a client's `nameBase`, or undefined when it is not in the room. */
export type KillFeedRoom = {
  readonly clientName: (client: number) => string | undefined;
};

/**
 * The lines one tick's events make. A `killed` event pairs with the last `damaged` event of the same bot in the batch
 * (`lastDmg[type]`, `[amount]`, sub-type). A death whose victim client, killer name or killing hit the frame does not
 * name is not printed: nothing is guessed (T-180).
 */
export const killLines = (
  events: readonly EventView[],
  room: KillFeedRoom,
  roll: () => number
) => {
  const lines: string[] = [];

  for (const [index, { event }] of events.entries()) {
    if (event.kind !== 'killed' || event.victimClient === null) {
      continue;
    }

    const victim = room.clientName(event.victimClient);
    let hit: Extract<EventView['event'], { kind: 'damaged' }> | undefined;

    for (const earlier of events.slice(0, index).reverse()) {
      if (
        earlier.event.kind === 'damaged' &&
        earlier.event.botId === event.botId
      ) {
        hit = earlier.event;
        break;
      }
    }

    const killerClient = event.killerClient;
    const killer = killerClient === null ? null : room.clientName(killerClient);

    if (victim === undefined || hit === undefined || killer === undefined) {
      continue;
    }

    const self = killerClient === event.victimClient;
    // The hazard lines name the pusher (`%impulseClient`), every other line the killing hit's damager
    // (`%obj.lastDmg[client]`, `game.cs:880-881`, `:914`). An environment hit (a kill trigger, a liquid, the mission
    // area) has no source client, so outside the hazard types it is the suicide line even when someone pushed the bot:
    // the Islands kill trigger has no damage type (`Islands.mis:836-842`).
    const hazard = hit.damageType in HAZARDS;
    const line = killLine({
      amount: hit.amount,
      damageType: hit.damageType,
      killer:
        self || (!hazard && hit.damageKind === 'environment') ? null : killer,
      radius: hit.damageKind === 'radius',
      victim
    });

    lines.push(line ?? selfLine(victim, self, roll()));
  }

  return lines;
};
