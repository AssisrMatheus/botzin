// spec: docs/specs/ui/pre-match.md#components-and-entries
// Shared typed contracts for the pure pre-match lobby UI components. Containers in `apps/game` bind these shapes
// directly without importing internal component files.

/** Supported matchmaking queue sizes. */
export const LOBBY_MATCH_MODES = ['1x1', '2x2', '3x3'] as const;

/** One matchmaking queue size. */
export type LobbyMatchMode = (typeof LOBBY_MATCH_MODES)[number];

/** Tabs inside the Match Modes dialog. */
export type LobbyModeTab = 'map-veto' | 'matchmaking' | 'private';

/** Lifecycle state of the matchmaking queue. */
export type LobbyQueueState =
  'connecting' | 'idle' | 'match-found' | 'searching';

/** Graphics quality presets exposed in the settings drawer. */
export const LOBBY_GRAPHICS_QUALITIES = [
  'low',
  'medium',
  'high',
  'ultra'
] as const;

/** One selectable option in bot, idle, or weapon customization. */
export type LobbyCustomizationOption = {
  /** Stable option identifier. */
  readonly id: string;
  /** Localized display label. */
  readonly label: string;
  /** Optional short subtitle (e.g. class or role). */
  readonly subtitle?: string;
};

/** Current bot customization selection for the 3D lineup. */
export type LobbyCustomizationValue = {
  /** Selected bot identifier. */
  readonly botId: string;
  /** Selected idle pose identifier. */
  readonly idleId: string;
  /** Optional showcase weapon identifier, or `null` for unarmed. */
  readonly weaponId?: null | string;
};

/** Active modal surface in the lobby overlay. */
export type LobbyDialogKind = 'customization' | 'invite' | 'modes' | null;

/** One graphics quality preset. */
export type LobbyGraphicsQuality = (typeof LOBBY_GRAPHICS_QUALITIES)[number];

/** One incoming party invite awaiting accept or decline. */
export type LobbyIncomingInvite = {
  /** Nickname of the inviting player. */
  readonly fromNickname: string;
  /** Stable invite identifier. */
  readonly id: string;
  /** Maximum party size, when known. */
  readonly maxPartySize?: number;
  /** Optional mode summary (e.g. `2x2`). */
  readonly modeLabel?: string;
  /** Current party size, when known. */
  readonly partySize?: number;
};

/** One map entry in the map veto grid. */
export type LobbyMapOption = {
  /** Stable map identifier. */
  readonly id: string;
  /** Map display name. */
  readonly name: string;
  /** Optional thumbnail URL supplied by the host's asset resolver. */
  readonly previewUrl?: string;
  /** Optional short environment or size tag. */
  readonly subtitle?: string;
};

/** Optional upper-left bulletin / message of the day. */
export type LobbyMotd = {
  /** Notice body text. */
  readonly body: string;
  /** Optional short heading; falls back to localized bulletin label. */
  readonly title?: string;
};

/** One online player shown in the invite dialog. */
export type LobbyOnlinePlayer = {
  /** Stable player identifier. */
  readonly id: string;
  /** Whether an invite was already sent to this player. */
  readonly invited?: boolean;
  /** Player display nickname. */
  readonly nickname: string;
  /** Live presence state. */
  readonly status: 'in-match' | 'in-party' | 'online';
};

/** One member currently in the local player's party. */
export type LobbyPartyMember = {
  /** Optional bot model name shown in the roster. */
  readonly botName?: string;
  /** Stable player identifier. */
  readonly id: string;
  /** Whether this member leads the party. */
  readonly isLeader?: boolean;
  /** Player display nickname. */
  readonly nickname: string;
  /** Whether the member is ready to queue. */
  readonly ready?: boolean;
};

/** Local player profile shown in the lower-left banner. */
export type LobbyPlayerProfile = {
  /** Player display nickname. */
  readonly nickname: string;
  /** Current rating or score points. */
  readonly points: number;
  /** Total ranked players, when known. */
  readonly rankTotal?: null | number;
  /** 1-based world rank, or `null` when unranked. */
  readonly worldRank: null | number;
};

/** Private room creation and join state bound by the parent container. */
export type LobbyPrivateRoomState = {
  /** Whether a create or join request is in flight. */
  readonly busy?: boolean;
  /** Active private room code created or joined, if any. */
  readonly code?: null | string;
  /** Real error message from the room backend, if any. */
  readonly error?: null | string;
};

/** Real matchmaking queue status bound by the parent container. */
export type LobbyQueueStatus = {
  /** Elapsed search time in whole seconds, when searching. */
  readonly elapsedSeconds?: number;
  /** Optional active region label. */
  readonly region?: string;
  /** Current queue lifecycle state. */
  readonly state: LobbyQueueState;
  /**
   * Where the status line leads: when set, the whole `statusText` is a link to it (the rejoin link of a match this
   * device can still return to).
   */
  readonly statusHref?: string;
  /** Optional live status line from the matchmaking backend. */
  readonly statusText?: string;
};

/** Graphics and audio values controlled by the settings drawer. */
export type LobbySettingsValue = {
  /** Whether the bots' legs bend so both feet rest on the ground (T-537). */
  readonly footIk: boolean;
  /** Graphics preset. */
  readonly graphicsQuality: LobbyGraphicsQuality;
  /** Master volume, 0 to 100. */
  readonly masterVolume: number;
  /** Music volume, 0 to 100. */
  readonly musicVolume: number;
  /** Whether the blimp engine loop fades with distance (T-554). */
  readonly positionalAudio: boolean;
  /** Whether post-processing effects are enabled. */
  readonly postProcessing: boolean;
  /** Sound effects volume, 0 to 100. */
  readonly sfxVolume: number;
  /** Whether dynamic shadows are enabled. */
  readonly shadows: boolean;
};
