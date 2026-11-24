import type {
  LobbyAppearance,
  LobbyCommand,
  LobbyEvent,
  LobbyPlan,
  LobbyState,
  Preferences,
  TeamSize
} from '@botzin/transport/lobby';

import { botGeneration, type BotGeneration } from './bot-generation.ts';
import { findMatch, packTeams, type Ticket } from './matching.ts';

type Hello = Extract<LobbyCommand, { kind: 'hello' }>;
type Party = { activity: LobbyState['activity']; members: string[] };
type Peer = {
  hello: Hello;
  id: string;
  invites: Set<string>;
  party: Party;
  prefs?: Preferences;
  send: (event: LobbyEvent) => void;
};
type Pending = {
  plan: LobbyPlan;
  ready: Map<string, string>;
  timer: ReturnType<typeof setTimeout>;
};
type PrivateRoom = {
  generation: BotGeneration;
  map: string;
  mode: TeamSize;
  parties: Party[];
  proof: string;
};
type QueueEntry = { generation: BotGeneration; prefs: Preferences };

const mixedParty = 'Choose bots from the same generation to play together.';
const unknownBot = 'This bot is unavailable in the lobby content.';
const privateGenerationChanged =
  'Private reservation cancelled because a bot changed generation.';

/** Lobby mutations are serialized by one managed actor or local process. */
// spec: docs/specs/networking/lobby.md#control-protocol
export const createLobbyHub = (relayUrl: null | string) => {
  const peers = new Map<string, Peer>();
  const queue = new Map<Party, QueueEntry>();
  const rooms = new Map<string, PrivateRoom>();
  const matches = new Map<string, Pending>();
  /** Allocates a solo party for a newly connected or departing member. */
  const solo = (id: string): Party => ({ activity: 'idle', members: [id] });
  /** Projects a peer into public presence. */
  const person = (peer: Peer) => ({
    id: peer.id,
    nickname: peer.hello.nickname
  });
  /** Returns members still connected to an ordered party or team. */
  const members = (ids: readonly string[]) =>
    ids.flatMap((id) => peers.get(id) ?? []);
  /** Returns the shared generation of a party eligible for one match room. */
  const generationOf = (party: Party) => {
    const models = members(party.members).map((peer) =>
      botGeneration(peer.hello.appearance.bot)
    );
    const generation = models[0];
    return generation !== undefined &&
      models.every((model) => model === generation)
      ? generation
      : undefined;
  };
  /** Explains a reservation withdrawal to every affected member. */
  const notifyParty = (party: Party, message: string) => {
    for (const peer of members(party.members))
      peer.send({ kind: 'error', message });
  };
  /** Verifies build compatibility before forming a party or selecting opponents. */
  const compatible = (a: Peer, b: Peer) =>
    a.hello.versions.client === b.hello.versions.client &&
    a.hello.versions.assets === b.hello.versions.assets &&
    a.hello.versions.sim === b.hello.versions.sim;
  /** Publishes an atomic view to each participant and drops obsolete invitations. */
  const publish = () => {
    for (const p of peers.values()) {
      for (const id of p.invites) {
        const inviter = peers.get(id);
        if (
          inviter?.party.members[0] !== id ||
          inviter.party.members.length >= 3 ||
          inviter.party.activity !== 'idle' ||
          p.party.activity !== 'idle' ||
          p.party.members.length !== 1
        )
          p.invites.delete(id);
      }
      const visible = [...peers.values()].filter((other) =>
        compatible(p, other)
      );
      p.send({
        kind: 'state',
        state: {
          activity: p.party.activity,
          invites: members([...p.invites]).map(person),
          online: visible.map(person),
          party: members(p.party.members).map((m) => ({
            ...person(m),
            appearance: m.hello.appearance
          })),
          self: p.id
        }
      });
    }
  };
  /** Aborts the handshake for every participant when a peer leaves or times out. */
  const abort = (pending: Pending) => {
    clearTimeout(pending.timer);
    matches.delete(pending.plan.id);
    for (const member of pending.plan.roster) {
      const p = peers.get(member.id);
      if (p) {
        p.party.activity = 'idle';
        p.send({ kind: 'error', message: 'launch-cancelled' });
      }
    }
  };
  /** Removes a party's queue ticket, private reservation or pending assignment. */
  const cancel = (party: Party) => {
    queue.delete(party);
    for (const [id, room] of rooms) {
      if (!room.parties.includes(party)) continue;
      if (room.parties[0] === party) {
        for (const other of room.parties) other.activity = 'idle';
        rooms.delete(id);
      } else room.parties = room.parties.filter((p) => p !== party);
    }
    for (const pending of matches.values())
      if (pending.plan.roster.some((m) => party.members.includes(m.id)))
        abort(pending);
    party.activity = 'idle';
  };
  /** Withdraws reservations before changing party membership and promoting the next leader. */
  const leave = (peer: Peer) => {
    cancel(peer.party);
    peer.party.members = peer.party.members.filter((id) => id !== peer.id);
    peer.party = solo(peer.id);
  };
  /** Freezes teams and loadouts until every browser proves it derived the same room key. */
  const offer = (
    teams: [string[], string[]],
    teamSize: TeamSize,
    map: string
  ) => {
    const id = crypto.randomUUID();
    const roster = teams.flatMap((team, t) =>
      members(team).map((p, i) => ({
        ...person(p),
        bot: p.hello.appearance.bot,
        publicKey: p.hello.publicKey,
        slot: t * teamSize + i,
        team: t === 0 ? (0 as const) : (1 as const)
      }))
    );
    const plan = { id, map, relayUrl, roster, teamSize };
    const timer = setTimeout(() => {
      const pending = matches.get(id);
      if (pending) {
        abort(pending);
        publish();
      }
    }, 20_000);
    matches.set(id, { plan, ready: new Map(), timer });
    for (const p of members(teams.flat())) {
      queue.delete(p.party);
      p.party.activity = 'launching';
      p.send({ kind: 'offer', plan });
    }
  };
  /** Matches only tickets whose builds and room generation agree. */
  const matchQueue = (p: Peer, entry: QueueEntry) => {
    const tickets: Ticket[] = [];
    for (const [party, ticket] of queue) {
      if (ticket.generation !== entry.generation) continue;
      const leader = members(party.members)[0];
      if (leader && compatible(p, leader))
        tickets.push({ members: party.members, prefs: ticket.prefs });
    }
    const match = findMatch(tickets, entry.prefs);
    if (match) offer(match.teams, match.size, match.map);
  };
  /** Updates cosmetics and reconciles any reservation made for the previous bot generation. */
  const updateAppearance = (p: Peer, appearance: LobbyAppearance) => {
    if (p.party.activity === 'launching') return 'party-busy';
    const generation = botGeneration(appearance.bot);
    if (generation === undefined) return unknownBot;
    const previous = botGeneration(p.hello.appearance.bot);
    p.hello.appearance = appearance;
    if (previous === generation) return;

    const party = p.party;
    const entry = queue.get(party);
    if (entry) {
      queue.delete(party);
      if (generationOf(party) === undefined) {
        party.activity = 'idle';
        notifyParty(party, mixedParty);
      } else {
        const replacement = { generation, prefs: entry.prefs };
        queue.set(party, replacement);
        matchQueue(p, replacement);
      }
    }
    if (party.activity === 'private') {
      const room = [...rooms.values()].find((room) =>
        room.parties.includes(party)
      );
      const affected = room?.parties[0] === party ? room.parties : [party];
      cancel(party);
      for (const affectedParty of affected)
        notifyParty(affectedParty, privateGenerationChanged);
    }
    return;
  };
  /** Routes a ciphertext or confirmation only within the sender's pending launch. */
  const handshake = (
    p: Peer,
    c: Extract<LobbyCommand, { kind: 'ready' | 'share' }>
  ) => {
    const pending = matches.get(c.match);
    if (!pending?.plan.roster.some((m) => m.id === p.id))
      return 'unknown-match';
    if (c.kind === 'share') {
      if (c.to === p.id || !pending.plan.roster.some((m) => m.id === c.to))
        return 'unknown-peer';
      peers
        .get(c.to)
        ?.send({ bytes: c.bytes, from: p.id, kind: 'share', match: c.match });
    } else {
      pending.ready.set(p.id, c.confirmation);
      if (pending.ready.size === pending.plan.roster.length) {
        if (new Set(pending.ready.values()).size !== 1) {
          abort(pending);
          publish();
          return;
        }
        clearTimeout(pending.timer);
        matches.delete(c.match);
        for (const other of members(pending.plan.roster.map((m) => m.id))) {
          other.send({ kind: 'launch', match: c.match });
          other.party.activity = 'idle';
        }
        publish();
      }
    }
    return;
  };
  /** Applies an authenticated command to the sending peer's current party. */
  const apply = (
    p: Peer,
    c: Exclude<LobbyCommand, { kind: 'hello' | 'ready' | 'share' }>
  ) => {
    const party = p.party;
    if (c.kind === 'leave') {
      leave(p);
      return;
    }
    if (c.kind === 'cancel') {
      cancel(party);
      return;
    }
    if (c.kind === 'appearance') return updateAppearance(p, c.appearance);
    if (party.activity !== 'idle') return 'party-busy';
    if (c.kind === 'preferences') {
      p.prefs = c.prefs;
      return;
    }
    if (c.kind === 'respond') {
      if (!p.invites.delete(c.inviter)) return 'unknown-invite';
      const sender = peers.get(c.inviter);
      if (!c.accept) return;
      if (
        sender?.party.activity !== 'idle' ||
        sender.party.members.length >= 3 ||
        party.members.length !== 1
      )
        return 'unavailable';
      sender.party.members.push(p.id);
      p.party = sender.party;
      return;
    }
    if (party.members[0] !== p.id) return 'leader-required';
    if (c.kind === 'invite') {
      const target = [...peers.values()].find(
        (other) =>
          other.hello.nickname.toLowerCase() === c.nickname.toLowerCase()
      );
      if (
        !target ||
        !compatible(p, target) ||
        target === p ||
        target.party.members.length !== 1 ||
        target.party.activity !== 'idle' ||
        party.members.length >= 3
      )
        return 'unavailable';
      target.invites.add(p.id);
      return;
    }
    if (c.kind === 'queue') {
      const generation = generationOf(party);
      if (generation === undefined) return mixedParty;
      if (!c.prefs.modes.some((size) => size >= party.members.length))
        return 'party-too-large';
      p.prefs = c.prefs;
      const preferences = members(party.members).flatMap(
        (member) => member.prefs ?? []
      );
      const overlap = {
        maps: c.prefs.maps.filter((map) =>
          preferences.every((value) => value.maps.includes(map))
        ),
        modes: c.prefs.modes.filter(
          (size) =>
            size >= party.members.length &&
            preferences.every((value) => value.modes.includes(size))
        )
      };
      if (!overlap.modes.length || !overlap.maps.length)
        return 'incompatible-preferences';
      party.activity = 'queued';
      const entry = { generation, prefs: overlap };
      queue.set(party, entry);
      matchQueue(p, entry);
      return;
    }
    if (c.kind === 'create') {
      const generation = generationOf(party);
      if (generation === undefined) return mixedParty;
      if (rooms.has(c.room) || party.members.length > c.mode)
        return 'unavailable';
      rooms.set(c.room, {
        generation,
        map: c.map,
        mode: c.mode,
        parties: [party],
        proof: c.proof
      });
      party.activity = 'private';
      return;
    }
    const room = rooms.get(c.room);
    const host = members(room?.parties[0]?.members ?? [])[0];
    if (room?.proof !== c.proof || !host || !compatible(p, host))
      return 'unknown-room';
    const generation = generationOf(party);
    if (generation === undefined) return mixedParty;
    if (generation !== room.generation)
      return `Choose Generation ${String(room.generation)} bots to join this private room.`;
    const parties = [...room.parties, party];
    const packed = packTeams(parties, room.mode, true);
    if (packed.size === 0) return 'party-too-large';
    room.parties = parties;
    party.activity = 'private';
    const full = packed.get([room.mode, room.mode].join(','));
    if (full) {
      rooms.delete(c.room);
      offer(full, room.mode, room.map);
    }
    return;
  };
  /** Binds command identity to the connection and disconnect cleanup to the same session. */
  const connect = (send: (event: LobbyEvent) => void) => {
    const id = crypto.randomUUID();
    /** Accepts one validated command in wire order. */
    const receive = (c: LobbyCommand) => {
      const p = peers.get(id);
      if (!p && c.kind === 'hello') {
        if (botGeneration(c.appearance.bot) === undefined) {
          send({ kind: 'error', message: unknownBot });
          return;
        }
        if (
          [...peers.values()].some(
            (other) =>
              other.hello.nickname.toLowerCase() === c.nickname.toLowerCase()
          )
        ) {
          send({ kind: 'error', message: 'nickname-in-use' });
          return;
        }
        peers.set(id, {
          hello: c,
          id,
          invites: new Set(),
          party: solo(id),
          send
        });
        publish();
        return;
      }
      if (!p || c.kind === 'hello') {
        send({ kind: 'error', message: 'invalid-session' });
        return;
      }
      const keyExchange = c.kind === 'share' || c.kind === 'ready';
      const error = keyExchange ? handshake(p, c) : apply(p, c);
      if (c.kind === 'create' || c.kind === 'join')
        send({ error: error ?? null, kind: 'reservation', room: c.room });
      if (error) send({ kind: 'error', message: error });
      else if (!keyExchange) publish();
    };
    /** Drops this connection's reservations and live presence. */
    const disconnect = () => {
      const peer = peers.get(id);
      if (!peer) return;
      leave(peer);
      peers.delete(id);
      publish();
    };
    return { disconnect, receive };
  };
  return { connect };
};
