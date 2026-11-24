import { decode, encode } from '@botzin/codec/msgpack';
import {
  type LobbyAppearance,
  lobbyCommand,
  type LobbyCommand,
  lobbyEvent,
  type LobbyEvent,
  type LobbyLaunch,
  type LobbyPlan,
  type LobbyState,
  type TeamSize
} from '@botzin/transport/lobby';
import {
  createRoomCredentials,
  formatRoomFragment,
  parseRoomFragment
} from '@botzin/transport/room-url';

import { deriveRoom } from './crypto.ts';
import { hex, lobbyKeys, startAgreement } from './lobby-keys.ts';
import { checkRelayUrl } from './relay.ts';

export type {
  LobbyAppearance,
  LobbyLaunch,
  LobbyState,
  TeamSize
} from '@botzin/transport/lobby';

/** Browser I/O callbacks and release identity supplied by the lobby shell. */
export type LobbyOptions = {
  appearance: LobbyAppearance;
  nickname: string;
  onClose: () => void;
  onError: (message: string) => void;
  onLaunch: (launch: LobbyLaunch) => void;
  onState: (state: LobbyState) => void;
  url: string;
  versions: Extract<LobbyCommand, { kind: 'hello' }>['versions'];
};

/** Connects the live lobby client and resolves once the service accepts its nickname. */
// spec: docs/specs/networking/lobby.md#control-protocol
export const connectLobby = async (options: LobbyOptions) => {
  const checked = checkRelayUrl(options.url);
  if (checked instanceof Error) throw checked;
  const keys = await lobbyKeys();
  const hello = lobbyCommand.safeParse({
    appearance: options.appearance,
    kind: 'hello',
    nickname: options.nickname,
    publicKey: keys.publicKey,
    versions: options.versions
  });
  if (!hello.success) throw new Error('invalid-lobby-profile');
  const socket = new WebSocket(checked.url);
  socket.binaryType = 'arraybuffer';
  const welcome = Promise.withResolvers<undefined>();
  const offers = new Set<string>();
  const reservations = new Map<
    string,
    ReturnType<typeof Promise.withResolvers<undefined>>
  >();
  let self = '';
  let current: null | {
    agreement: Awaited<ReturnType<typeof startAgreement>>;
    plan: LobbyPlan;
    secret?: string;
  } = null;
  let inbound = Promise.resolve();
  /** Writes one MessagePack control envelope. */
  const send = (command: LobbyCommand) => {
    if (socket.readyState !== WebSocket.OPEN)
      throw new Error('lobby-disconnected');
    const parsed = lobbyCommand.safeParse(command);
    if (!parsed.success) throw new Error('invalid-lobby-command');
    socket.send(encode(parsed.data));
  };
  /** Drives the peer handshake in receive order before releasing the match to its caller. */
  const receive = async (event: LobbyEvent) => {
    if (event.kind === 'reservation') {
      const request = reservations.get(event.room);
      reservations.delete(event.room);
      if (event.error) request?.reject(new Error(event.error));
      else request?.resolve(undefined);
      return;
    }
    if (event.kind === 'error') {
      if (!self) {
        welcome.reject(new Error(event.message));
        socket.close();
      }
      options.onError(event.message);
      return;
    }
    if (event.kind === 'state') {
      self = event.state.self;
      if (event.state.activity !== 'launching') current = null;
      options.onState(event.state);
      welcome.resolve(undefined);
      return;
    }
    if (event.kind === 'offer') {
      const { plan } = event;
      if (
        current ||
        offers.has(plan.id) ||
        (plan.relayUrl !== null &&
          checkRelayUrl(plan.relayUrl) instanceof Error) ||
        !plan.roster.some((m) => m.id === self)
      )
        throw new Error('invalid-offer');
      offers.add(plan.id);
      const agreement = await startAgreement(plan, self, keys.privateKey);
      current = { agreement, plan };
      for (const pair of agreement.pairs)
        send({ bytes: pair.bytes, kind: 'share', match: plan.id, to: pair.id });
      return;
    }
    if (current?.plan.id !== event.match) return;
    if (event.kind === 'share') {
      const result = await current.agreement.accept(event.from, event.bytes);
      if (result) {
        current.secret = result.secret;
        send({
          confirmation: result.confirmation,
          kind: 'ready',
          match: event.match
        });
      }
      return;
    }
    const { plan, secret } = current;
    const local = plan.roster.find((m) => m.id === self);
    if (!secret || !local) throw new Error('incomplete-launch');
    current = null;
    options.onLaunch({
      map: plan.map,
      relayUrl: plan.relayUrl,
      roomId: plan.id,
      roster: plan.roster.map(({ bot, id, nickname, slot, team }) => ({
        bot,
        id,
        nickname,
        slot,
        team
      })),
      secret,
      slot: local.slot,
      teamSize: plan.teamSize
    });
  };
  /** Registers the public key and local appearance. */
  socket.onopen = () => {
    send(hello.data);
  };
  /** Serializes asynchronous key exchange in delivery order. */
  socket.onmessage = (event) => {
    const frame: unknown = event.data;
    inbound = inbound
      .then(async () => {
        if (socket.readyState !== WebSocket.OPEN) return;
        if (!(frame instanceof ArrayBuffer))
          throw new Error('invalid-lobby-frame');
        const unpacked = decode(frame);
        if (!('ok' in unpacked)) throw unpacked;
        await receive(lobbyEvent.parse(unpacked.value));
      })
      .catch(() => {
        options.onError('invalid-lobby-frame');
        socket.close();
      });
  };
  /** Settles pending requests and releases presence. */
  socket.onclose = () => {
    current = null;
    for (const request of reservations.values())
      request.reject(new Error('lobby-disconnected'));
    reservations.clear();
    welcome.reject(new Error('lobby-disconnected'));
    options.onClose();
  };
  /** Rejects the initial connection on a socket error. */
  socket.onerror = () => {
    welcome.reject(new Error('lobby-unavailable'));
  };
  const timeout = setTimeout(() => {
    welcome.reject(new Error('lobby-timeout'));
    socket.close();
  }, 10_000);
  try {
    await welcome.promise;
  } finally {
    clearTimeout(timeout);
  }
  /** Resolves only after the service confirms the private reservation. */
  const reserve = async (
    command: Extract<LobbyCommand, { kind: 'create' | 'join' }>
  ) => {
    if (reservations.has(command.room)) throw new Error('reservation-pending');
    const result = Promise.withResolvers<undefined>();
    send(command);
    reservations.set(command.room, result);
    const timeout = setTimeout(() => {
      result.reject(new Error('lobby-timeout'));
    }, 10_000);
    try {
      await result.promise;
    } finally {
      clearTimeout(timeout);
      reservations.delete(command.room);
    }
  };
  /** Creates an unguessable invite fragment and registers only its derived verifier. */
  const createPrivate = async (mode: TeamSize, map: string) => {
    const credentials = createRoomCredentials();
    const { auth } = await deriveRoom(credentials.roomId, credentials.secret);
    await reserve({
      kind: 'create',
      map,
      mode,
      proof: hex(auth),
      room: credentials.roomId
    });
    return formatRoomFragment(credentials);
  };
  /** Opens an opaque invite entirely on the client before sending its verifier. */
  const joinPrivate = async (fragment: string) => {
    const credentials = parseRoomFragment(fragment);
    if (credentials instanceof Error) throw credentials;
    const { auth } = await deriveRoom(credentials.roomId, credentials.secret);
    await reserve({ kind: 'join', proof: hex(auth), room: credentials.roomId });
  };
  return {
    /** Withdraws the party from the current search or room. */
    cancel: () => {
      send({ kind: 'cancel' });
    },
    /** Ends presence and all reservations owned by this session. */
    close: () => {
      socket.close();
    },
    createPrivate,
    /** Invites the selected online nickname. */
    invite: (nickname: string) => {
      send({ kind: 'invite', nickname });
    },
    joinPrivate,
    /** Leaves the party and any pending reservation. */
    leave: () => {
      send({ kind: 'leave' });
    },
    /** Enqueues the party with its selected modes and maps left after vetoes. */
    queue: (modes: TeamSize[], maps: string[]) => {
      send({ kind: 'queue', prefs: { maps, modes } });
    },
    /** Accepts or declines one invitation from the current inbox. */
    respond: (inviter: string, accept: boolean) => {
      send({ accept, inviter, kind: 'respond' });
    },
    /** Publishes this member's selected modes and maps remaining after vetoes. */
    setPreferences: (modes: TeamSize[], maps: string[]) => {
      send({ kind: 'preferences', prefs: { maps, modes } });
    },
    /** Changes only this player's lobby appearance. */
    updateAppearance: (appearance: LobbyAppearance) => {
      send({ appearance, kind: 'appearance' });
    }
  };
};
