import { z } from 'zod';

// spec: docs/specs/networking/lobby.md#control-protocol
const id = z.uuid();
const label = z.string().trim().min(1).max(80);
const asset = z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/u);
const teamSize = z.union([z.literal(1), z.literal(2), z.literal(3)]);
const binary = z.instanceof(Uint8Array);
const publicKey = binary.refine(
  (bytes) => bytes.length === 65 && bytes[0] === 4
);
const proof = z.string().regex(/^[a-f0-9]{64}$/u);
const room = z.string().regex(/^[\w-]{22,128}$/u);
const appearance = z.object({
  bot: asset,
  pose: asset,
  weapon: asset.nullable()
});
const person = z.object({ id, nickname: label });
const member = person.extend({ appearance });
const versions = z.object({ assets: label, client: label, sim: label });
const activity = z.enum(['idle', 'queued', 'private', 'launching']);
const prefs = z.object({
  maps: z.array(asset).max(128),
  modes: z.array(teamSize).max(3)
});
const launchMember = person.extend({
  bot: asset,
  publicKey,
  slot: z.number().int().min(0).max(5),
  team: z.union([z.literal(0), z.literal(1)])
});
const plan = z
  .object({
    id,
    map: asset,
    relayUrl: z.string().nullable(),
    roster: z.array(launchMember).min(2).max(6),
    teamSize
  })
  .refine(
    ({ roster, teamSize: size }) =>
      roster.length === 2 * size &&
      new Set(roster.map((m) => m.id)).size === roster.length &&
      roster.every((m, i) => m.slot === i && m.team === Math.floor(i / size))
  );
const state = z.object({
  activity,
  invites: z.array(person),
  online: z.array(person),
  party: z.array(member).min(1).max(3),
  self: id
});
/** Bounded transport-control messages accepted on a single lobby connection. */
export const lobbyCommand = z.discriminatedUnion('kind', [
  z.object({
    appearance,
    kind: z.literal('hello'),
    nickname: label,
    publicKey,
    versions
  }),
  z.object({ appearance, kind: z.literal('appearance') }),
  z.object({ kind: z.literal('invite'), nickname: label }),
  z.object({ accept: z.boolean(), inviter: id, kind: z.literal('respond') }),
  z.object({ kind: z.literal('preferences'), prefs }),
  z.object({ kind: z.literal('queue'), prefs }),
  z.object({
    kind: z.literal('create'),
    map: asset,
    mode: teamSize,
    proof,
    room
  }),
  z.object({ kind: z.literal('join'), proof, room }),
  z.object({ kind: z.literal('leave') }),
  z.object({ kind: z.literal('cancel') }),
  z.object({
    bytes: binary.refine((b) => b.length === 60),
    kind: z.literal('share'),
    match: id,
    to: id
  }),
  z.object({ confirmation: proof, kind: z.literal('ready'), match: id })
]);
/** Validated server messages, including forwarded ciphertext during launch. */
export const lobbyEvent = z.discriminatedUnion('kind', [
  z.object({ error: label.nullable(), kind: z.literal('reservation'), room }),
  z.object({ kind: z.literal('state'), state }),
  z.object({ kind: z.literal('error'), message: label }),
  z.object({ kind: z.literal('offer'), plan }),
  z.object({
    bytes: binary.refine((b) => b.length === 60),
    from: id,
    kind: z.literal('share'),
    match: id
  }),
  z.object({ kind: z.literal('launch'), match: id })
]);
/** Appearance advertised to party members. */
export type LobbyAppearance = z.infer<typeof appearance>;
/** Wire command produced by the browser. */
export type LobbyCommand = z.infer<typeof lobbyCommand>;
/** Wire event produced by the service. */
export type LobbyEvent = z.infer<typeof lobbyEvent>;
/** Final match assignment, containing only match-relevant roster fields. */
export type LobbyLaunch = Omit<LobbyPlan, 'id' | 'roster'> & {
  roomId: string;
  roster: Omit<LobbyPlan['roster'][number], 'publicKey'>[];
  secret: string;
  slot: number;
};
/** Public launch proposal before key confirmation. */
export type LobbyPlan = z.infer<typeof plan>;
/** Snapshot scoped to the receiving connection. */
export type LobbyState = z.infer<typeof state>;
/** Match preferences for one intact party. */
export type Preferences = z.infer<typeof prefs>;
/** Supported team capacity. */
export type TeamSize = z.infer<typeof teamSize>;
