// The kill, death and suicide lines of the chat log (T-180), from the sim's `killed` events as
// `GameConnection::onDeath` sends them (`script:base/server/game.cs:866-946`, `serverMessageAll`). Strings are the
// language file's (`work/t-005/game/lang/en-us.lng:260-276`). A server message carries no colour code (the strings have
// none; `clientCmdServerMessage` -> `onServerMessage`, `script:base/client/message.cs:21-25`), so the line takes the
// log's default colour.
import type { EventView } from '@botzin/snapshot/types';

import type { m } from '../../../__generated__/paraglide/messages.js';

/** Language-neutral announcement selected by onDeath, formatted by each client's HUD. */
// spec: docs/specs/game/i18n.md#messages
type KillMessage = {
  readonly key: Extract<
    keyof typeof m,
    `MsgGame${'Dead' | 'Kill' | 'SelfKill' | 'Suicide'}${string}`
  >;
  readonly name: string;
  readonly target: string;
};

/** Keeps player names separate from the language template until the line enters the HUD. */
const message = (
  key: KillMessage['key'],
  name: string,
  target = ''
): KillMessage => ({
  key,
  name,
  target
});

/** The hazard damage types of `onDeath` and the line pair each picks (`game.cs:888-912`). */
const HAZARDS: Readonly<
  Record<string, readonly [KillMessage['key'], KillMessage['key']]>
> = {
  AcidWater: ['MsgGameKillAcidMsg', 'MsgGameDeadAcidMsg'],
  DeepSpace: ['MsgGameKillSpaceMsg', 'MsgGameDeadSpaceMsg'],
  DeepWater: ['MsgGameKillWaterMsg', 'MsgGameDeadWaterMsg'],
  Lava: ['MsgGameKillLavaMsg', 'MsgGameDeadLavaMsg']
};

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

/** The line `onDeath` sends for one death (`game.cs:888-936`), or null for the self-kill and suicide lines. */
export const killLine = (death: Death) => {
  const { damageType, killer, victim } = death;
  const hazard = Object.hasOwn(HAZARDS, damageType)
    ? HAZARDS[damageType]
    : undefined;

  if (hazard !== undefined) {
    return killer === null
      ? message(hazard[1], victim)
      : message(hazard[0], killer, victim);
  }

  if (damageType === 'MissionArea') {
    return message('MsgGameDeadEscapeMsg', victim);
  }

  if (damageType === 'BoobyTrap') {
    return message('MsgGameDeadTrapMsg', victim);
  }

  if (killer === null) {
    // No other client: the caller picks the self-kill or suicide line (`game.cs:937-946`, `selfLine`).
    return null;
  }

  if (death.amount < 20 && death.radius) {
    return message('MsgGameKillCommonMsg', killer, victim);
  }

  if (damageType === 'DualCannonProjectile') {
    return message('MsgGameKillDualMsg', killer, victim);
  }

  return message(
    death.radius ? 'MsgGameKillRadiusMsg' : 'MsgGameKillBullsEyeMsg',
    killer,
    victim
  );
};

/** The self-kill and suicide lines (`game.cs:937-946`): `selfKilled` is `isObject(%dmgClient)` (the victim itself). */
export const selfLine = (victim: string, selfKilled: boolean, roll: number) =>
  message(
    selfKilled
      ? roll > 50
        ? 'MsgGameSelfKillMsg1'
        : 'MsgGameSelfKillMsg2'
      : 'MsgGameSuicideMsg',
    victim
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
  const lines: KillMessage[] = [];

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
    const hazard = Object.hasOwn(HAZARDS, hit.damageType);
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
