// TypeScript shell bridge for `@botzin/classic-menu` (ADR 0007, INV-STRUCTURE-005).
// Instantiates the Rust/WASM module, dispatches numeric menu/shop/lobby actions, and reads typed snapshots.
// spec: docs/specs/game/classic-menu.md#wasm-c-abi-and-typescript-bridge

/** Top-level screen IDs matching Rust `MenuScreen`. */
export const MenuScreen = {
  Avatar: 3,
  Credits: 5,
  GameLobby: 2,
  Help: 6,
  InMatch: 7,
  Login: 8,
  MainMenu: 0,
  Options: 4,
  ServerList: 1
} as const;

/** Union of numeric `MenuScreen` values. */
export type MenuScreen = (typeof MenuScreen)[keyof typeof MenuScreen];

/** Modal overlay IDs matching Rust `MenuOverlay`. */
export const MenuOverlay = {
  CreateGame: 1,
  EndGame: 4,
  InGameEscape: 2,
  InGameOptions: 3,
  None: 0
} as const;

/** Union of numeric `MenuOverlay` values. */
export type MenuOverlay = (typeof MenuOverlay)[keyof typeof MenuOverlay];

/** Room level values matching Rust `RoomLevel`. */
export const RoomLevel = {
  ChampionshipG2: 888,
  Expert: 3,
  Rookie: 1,
  Veteran: 2
} as const;

/** Union of numeric `RoomLevel` values. */
export type RoomLevel = (typeof RoomLevel)[keyof typeof RoomLevel];

/** Item category values matching Rust `ItemCategory` (`$ItemType::*`). */
export const ItemCategory = {
  Bot: 2,
  Drone: 5,
  Engineering: 4,
  Item: 3,
  Weapon: 1
} as const;

/** Union of numeric `ItemCategory` values. */
export type ItemCategory = (typeof ItemCategory)[keyof typeof ItemCategory];

/** Avatar attribute indices matching Rust `StatKind`. */
export const StatKind = {
  Dx: 1,
  Ht: 3,
  Iq: 2,
  St: 0
} as const;

/** Union of numeric `StatKind` values. */
export type StatKind = (typeof StatKind)[keyof typeof StatKind];

/** Numeric action IDs matching Rust `MenuAction`. */
export const MenuAction = {
  AvatarChangeAttr: 35,
  AvatarCycleBot: 33,
  AvatarSelectBot: 32,
  AvatarToggleEquip: 34,
  Back: 6,
  ContinueAsGuest: 40,
  HostGame: 8,
  JoinGame: 9,
  LeaveLobby: 11,
  LobbyChangeBot: 17,
  LobbyChangeTeam: 16,
  LobbySelectMission: 12,
  LobbySelectNumBotz: 14,
  LobbySelectTurnTime: 13,
  LobbyStartMission: 20,
  LobbyToggleItem: 18,
  LobbyToggleReady: 19,
  LobbyToggleWind: 15,
  MatchCloseOverlay: 22,
  MatchLaunchConfirmed: 37,
  MatchLeaveToMainMenu: 26,
  MatchLeaveToServerList: 25,
  MatchOpenEscape: 21,
  MatchReturnToLobby: 24,
  MatchShowEndGame: 23,
  OpenAvatar: 2,
  OpenCreateGame: 7,
  OpenCredits: 4,
  OpenHelp: 5,
  OpenLogin: 39,
  OpenOptions: 3,
  OpenServerList: 1,
  OptionsSelectTab: 36,
  PrepareRoomKit: 38,
  QuickPlayLobby: 10,
  ShopBuyItem: 30,
  ShopSelectBuyItem: 28,
  ShopSelectSellItem: 29,
  ShopSelectTab: 27,
  ShopSellItem: 31
} as const;

/** Union of numeric `MenuAction` values. */
export type MenuAction = (typeof MenuAction)[keyof typeof MenuAction];

/** Action result codes matching Rust `ActionStatus`. */
export const ActionStatus = {
  AlreadyOwned: 4,
  CannotSell: 6,
  CannotStart: 13,
  InsufficientCredits: 7,
  InsufficientGold: 8,
  InvalidArg: 2,
  InvalidItem: 3,
  InvalidLoadout: 11,
  InvalidTransition: 1,
  LevelRestricted: 15,
  LockedWhileReady: 10,
  NeedsG2Bot: 16,
  NotAdmin: 12,
  NotOwned: 5,
  NoXpRemaining: 18,
  Ok: 0,
  RoomNameTooShort: 14,
  StatAtBound: 17,
  UnplacedPoints: 19,
  WrongGeneration: 9
} as const;

/** Union of numeric `ActionStatus` values. */
export type ActionStatus = (typeof ActionStatus)[keyof typeof ActionStatus];

/** Bitmask flags for `InfoGui` top bar buttons. */
export const TopBarFlag = {
  Avatar: 1 << 0,
  Buddy: 1 << 1,
  Credits: 1 << 3,
  Exit: 1 << 5,
  Help: 1 << 4,
  Options: 1 << 2,
  Visible: 1 << 6
} as const;

/** Static catalog item decoded from WASM. */
export type CatalogItem = {
  readonly canSell: boolean;
  readonly category: ItemCategory;
  readonly className: string;
  readonly credits: number;
  readonly dx: number;
  readonly generation: number;
  readonly gold: number;
  readonly ht: number;
  readonly id: number;
  readonly iq: number;
  readonly mount: number;
  readonly payload: number;
  readonly shapeDir: string;
  readonly st: number;
};

/** Live controller wrapping one Rust `MenuState` handle. */
export type ClassicMenuController = {
  /** Adds a signed profile score adjustment with saturating Rust arithmetic. */
  addPoints: (delta: number) => void;
  /**
   * Reads the player's four attribute totals (50..=200 each, summing to 400 once every point is placed).
   * spec: docs/specs/game/player-attributes.md#avatar-screen
   */
  attributes: () => { dx: number; ht: number; iq: number; st: number };
  /** Dispatches a numeric action and returns its `ActionStatus` code. */
  dispatch: (action: MenuAction, arg0?: number, arg1?: number) => ActionStatus;
  /** Releases the underlying Rust handle; idempotent. */
  dispose: () => void;
  /** Encodes durable values as versioned JSON for browser storage. */
  exportProfile: () => string;
  /** Restores a durable profile atomically and returns whether Rust accepted it. */
  importProfile: (json: string) => boolean;
  /** Reads the player's channel level. */
  profileLevel: () => number;
  /** Reads the player's saved points, distinct from spendable XP. */
  profilePoints: () => number;
  /**
   * Applies the account's committed points and level from the account service (ADR 0062); returns whether the
   * standing was accepted (level 1..3). The level only greys room buttons; the room directory enforces the gate.
   */
  setStanding: (points: number, level: number) => boolean;
  /** Reads a fresh immutable snapshot of the current menu state. */
  snapshot: () => MenuSnapshot;
};

/** Loaded `@botzin/classic-menu` WebAssembly module API. */
export type ClassicMenuWasm = {
  /** All 41 static catalog items from `base/main.cs`. */
  readonly catalog: readonly CatalogItem[];
  /** Creates a new menu controller (`freeShop` defaults to `true`). */
  createMenu: (options?: {
    readonly freeShop?: boolean;
  }) => ClassicMenuController;
  /** All 10 static missions from `base/missionList.cs`. */
  readonly missions: readonly MissionInfo[];
  /** Discriminant for caller error narrowing. */
  readonly ok: true;
  /** Steps gamma, volume, or sensitivity in integer percent. */
  stepOption: (kind: 0 | 1 | 2, value: number, increase: boolean) => number;
};

/** Full immutable snapshot of the classic menu state machine. */
export type MenuSnapshot = {
  readonly avatar: {
    readonly credits: number;
    readonly freeShop: boolean;
    readonly gold: number;
    readonly selectedBotId: number;
    readonly selectedBuyItem: number;
    readonly selectedSellItem: number;
    readonly shopTab: number;
    readonly stats: {
      readonly dx: StatValue;
      readonly ht: StatValue;
      readonly iq: StatValue;
      readonly st: StatValue;
    };
    readonly xpRemaining: number;
  };
  readonly equippedItemIds: readonly number[];
  readonly lastStatus: ActionStatus;
  readonly lobby: {
    readonly canStart: boolean;
    readonly curPayload: number;
    readonly isAdmin: boolean;
    readonly loadoutValid: boolean;
    readonly maxPayload: number;
    readonly missionIndex: number;
    readonly playersPerClient: number;
    readonly ready: boolean;
    readonly team: number;
    readonly turnTimePos: number;
    readonly turnTimeSecs: number;
    readonly usedSlots: number;
    readonly windEnabled: boolean;
  };
  readonly optionsTab: number;
  readonly overlay: MenuOverlay;
  readonly ownedItemIds: readonly number[];
  readonly roomLevel: RoomLevel;
  readonly screen: MenuScreen;
  readonly topBar: TopBarState;
};

/** Static mission entry decoded from WASM. */
export type MissionInfo = {
  readonly generation: number;
  readonly index: number;
  readonly stem: string;
};

/** Decoded avatar attribute triplet (`base` floor of 50, `bonus` points placed above it, `total` the attribute). */
export type StatValue = {
  readonly base: number;
  readonly bonus: number;
  readonly total: number;
};

/** Decoded `InfoGui` top-bar state. */
export type TopBarState = {
  readonly avatar: boolean;
  readonly buddy: boolean;
  readonly credits: boolean;
  readonly exit: boolean;
  readonly help: boolean;
  readonly mask: number;
  readonly options: boolean;
  readonly visible: boolean;
};

/** Indicates that a WASM export returned something other than a number. */
export class BadReturnError extends Error {
  readonly code = 'bad-return' as const;
  readonly name = 'BadReturnError';

  /** Creates the failure for one export name. */
  constructor(readonly exportName: string) {
    super(`WebAssembly export ${exportName} did not return a number`);
  }
}

/** Indicates that the module lacks an export the shell needs, or has the wrong kind. */
export class MissingExportError extends Error {
  readonly code = 'missing-export' as const;
  readonly name = 'MissingExportError';

  /** Creates the failure for one export name. */
  constructor(readonly exportName: string) {
    super(`WebAssembly export ${exportName} is missing or has the wrong kind`);
  }
}

/** Narrows an export to a numeric WASM function. */
const isWasmFunction = (
  value: unknown
): value is (...args: number[]) => unknown => typeof value === 'function';

/** Calls one numeric export and verifies it returned a number. */
const callNumber = (
  exports: WebAssembly.Exports,
  name: string,
  ...args: number[]
): BadReturnError | MissingExportError | number => {
  const exported = exports[name];

  if (!isWasmFunction(exported)) {
    return new MissingExportError(name);
  }

  const result = exported(...args);

  return typeof result === 'number' ? result : new BadReturnError(name);
};

/** Decodes a static UTF-8 slice out of linear memory. */
const readUtf8 = (
  memory: WebAssembly.Memory,
  pointer: number,
  length: number
): string => {
  if (pointer === 0 || length === 0) {
    return '';
  }

  return new TextDecoder().decode(
    new Uint8Array(memory.buffer, pointer, length)
  );
};

/** Instantiates `@botzin/classic-menu` WASM from bytes and returns its typed API. */
export const loadClassicMenuWasm = async (
  bytes: BufferSource
): Promise<BadReturnError | ClassicMenuWasm | MissingExportError> => {
  const instance: WebAssembly.Instance = await WebAssembly.instantiate(
    await WebAssembly.compile(bytes)
  );
  const { exports } = instance;
  const { memory } = exports;

  if (!(memory instanceof WebAssembly.Memory)) {
    return new MissingExportError('memory');
  }

  /** Calls a numeric export or throws its typed error for the outer `try`. */
  const must = (name: string, ...args: number[]): number => {
    const result = callNumber(exports, name, ...args);

    if (typeof result !== 'number') {
      throw result;
    }

    return result;
  };

  try {
    const catalogCount = must('botzin_classic_menu_catalog_count');
    const catalog: CatalogItem[] = [];

    for (let index = 0; index < catalogCount; index += 1) {
      const id = must('botzin_classic_menu_catalog_item_id', index);
      const className = readUtf8(
        memory,
        must('botzin_classic_menu_catalog_item_class_ptr', id),
        must('botzin_classic_menu_catalog_item_class_len', id)
      );
      const shapeDir = readUtf8(
        memory,
        must('botzin_classic_menu_catalog_item_shape_dir_ptr', id),
        must('botzin_classic_menu_catalog_item_shape_dir_len', id)
      );

      catalog.push({
        canSell: must('botzin_classic_menu_catalog_item_field', id, 9) !== 0,
        category: must(
          'botzin_classic_menu_catalog_item_field',
          id,
          0
        ) as ItemCategory,
        className,
        credits: must('botzin_classic_menu_catalog_item_field', id, 7),
        dx: must('botzin_classic_menu_catalog_item_field', id, 3),
        generation: must('botzin_classic_menu_catalog_item_field', id, 10),
        gold: must('botzin_classic_menu_catalog_item_field', id, 8),
        ht: must('botzin_classic_menu_catalog_item_field', id, 5),
        id,
        iq: must('botzin_classic_menu_catalog_item_field', id, 4),
        mount: must('botzin_classic_menu_catalog_item_field', id, 6),
        payload: must('botzin_classic_menu_catalog_item_field', id, 1),
        shapeDir,
        st: must('botzin_classic_menu_catalog_item_field', id, 2)
      });
    }

    const missionCount = must('botzin_classic_menu_mission_count');
    const missions: MissionInfo[] = [];

    for (let index = 0; index < missionCount; index += 1) {
      missions.push({
        generation: must('botzin_classic_menu_mission_generation', index),
        index,
        stem: readUtf8(
          memory,
          must('botzin_classic_menu_mission_stem_ptr', index),
          must('botzin_classic_menu_mission_stem_len', index)
        )
      });
    }

    /** Creates one live menu controller backed by a Rust handle. */
    const createMenu = (options?: {
      readonly freeShop?: boolean;
    }): ClassicMenuController => {
      const freeShop = options?.freeShop ?? true;
      let handle = must(
        'botzin_classic_menu_create_with_mode',
        freeShop ? 1 : 0
      );

      /** Reads one stat triplet from linear memory via C-ABI getters. */
      const readStat = (stat: StatKind): StatValue => ({
        base: must('botzin_classic_menu_stat_base', handle, stat),
        bonus: must('botzin_classic_menu_stat_bonus', handle, stat),
        total: must('botzin_classic_menu_stat_total', handle, stat)
      });

      return {
        /** Applies a signed score adjustment within the ABI's representable range. */
        addPoints: (delta) => {
          if (
            Number.isInteger(delta) &&
            delta >= -2147483648 &&
            delta <= 2147483647
          )
            must('botzin_classic_menu_add_points', handle, delta);
        },
        /** Reads the four attribute totals the match uses. */
        attributes: () => ({
          dx: must('botzin_classic_menu_stat_total', handle, StatKind.Dx),
          ht: must('botzin_classic_menu_stat_total', handle, StatKind.Ht),
          iq: must('botzin_classic_menu_stat_total', handle, StatKind.Iq),
          st: must('botzin_classic_menu_stat_total', handle, StatKind.St)
        }),
        /** Dispatches a numeric action to Rust and returns its status code. */
        dispatch: (action, arg0 = 0, arg1 = 0) => {
          if (handle === 0) {
            return ActionStatus.InvalidArg;
          }

          return must(
            'botzin_classic_menu_dispatch',
            handle,
            action,
            arg0,
            arg1
          ) as ActionStatus;
        },
        /** Frees the Rust handle once. */
        dispose: () => {
          if (handle !== 0) {
            const current = handle;

            handle = 0;
            callNumber(exports, 'botzin_classic_menu_free', current);
          }
        },
        /** Copies the Rust save document out of the synchronous transfer buffer. */
        exportProfile: () => {
          const length = must('botzin_classic_menu_export_profile', handle);
          return readUtf8(
            memory,
            must('botzin_classic_menu_profile_buffer', length),
            length
          );
        },
        /** Stages the bounded document in linear memory, then lets Rust validate and commit it. */
        importProfile: (json) => {
          if (!json || !must('botzin_classic_menu_profile_buffer', json.length))
            return false;
          const bytes = new TextEncoder().encode(json);
          const pointer = must(
            'botzin_classic_menu_profile_buffer',
            bytes.length
          );
          if (!pointer) return false;
          new Uint8Array(memory.buffer, pointer, bytes.length).set(bytes);
          return (
            must('botzin_classic_menu_import_profile', handle, bytes.length) ===
            1
          );
        },
        /** Reads the committed player level. */
        profileLevel: () => must('botzin_classic_menu_profile_level', handle),
        /** Reads the committed profile points. */
        profilePoints: () => must('botzin_classic_menu_profile_points', handle),
        /** Applies a committed standing within the ABI's representable range. */
        setStanding: (points, level) =>
          Number.isInteger(points) &&
          points >= -2147483648 &&
          points <= 2147483647 &&
          Number.isInteger(level) &&
          level >= 1 &&
          level <= 3 &&
          must('botzin_classic_menu_set_standing', handle, points, level) === 1,
        /** Reads a complete immutable snapshot of the state machine. */
        snapshot: () => {
          const mask = must('botzin_classic_menu_top_bar_mask', handle);
          const ownedItemIds: number[] = [];
          const equippedItemIds: number[] = [];

          for (const item of catalog) {
            if (must('botzin_classic_menu_is_owned', handle, item.id) !== 0) {
              ownedItemIds.push(item.id);
            }

            if (
              must('botzin_classic_menu_is_equipped', handle, item.id) !== 0
            ) {
              equippedItemIds.push(item.id);
            }
          }

          return {
            avatar: {
              credits: must('botzin_classic_menu_credits', handle),
              freeShop: must('botzin_classic_menu_free_shop', handle) !== 0,
              gold: must('botzin_classic_menu_gold', handle),
              selectedBotId: must(
                'botzin_classic_menu_selected_bot_id',
                handle
              ),
              selectedBuyItem: must(
                'botzin_classic_menu_selected_buy_item',
                handle
              ),
              selectedSellItem: must(
                'botzin_classic_menu_selected_sell_item',
                handle
              ),
              shopTab: must('botzin_classic_menu_shop_tab', handle),
              stats: {
                dx: readStat(StatKind.Dx),
                ht: readStat(StatKind.Ht),
                iq: readStat(StatKind.Iq),
                st: readStat(StatKind.St)
              },
              xpRemaining: must('botzin_classic_menu_xp_remaining', handle)
            },
            equippedItemIds,
            lastStatus: must(
              'botzin_classic_menu_last_status',
              handle
            ) as ActionStatus,
            lobby: {
              canStart: must('botzin_classic_menu_can_start', handle) !== 0,
              curPayload: must('botzin_classic_menu_cur_payload', handle),
              isAdmin: must('botzin_classic_menu_is_admin', handle) !== 0,
              loadoutValid:
                must('botzin_classic_menu_loadout_valid', handle) !== 0,
              maxPayload: must('botzin_classic_menu_max_payload', handle),
              missionIndex: must('botzin_classic_menu_mission_index', handle),
              playersPerClient: must(
                'botzin_classic_menu_players_per_client',
                handle
              ),
              ready: must('botzin_classic_menu_lobby_ready', handle) !== 0,
              team: must('botzin_classic_menu_team', handle),
              turnTimePos: must('botzin_classic_menu_turn_time_pos', handle),
              turnTimeSecs: must('botzin_classic_menu_turn_time_secs', handle),
              usedSlots: must('botzin_classic_menu_used_slots', handle),
              windEnabled:
                must('botzin_classic_menu_wind_enabled', handle) !== 0
            },
            optionsTab: must('botzin_classic_menu_options_tab', handle),
            overlay: must('botzin_classic_menu_overlay', handle) as MenuOverlay,
            ownedItemIds,
            roomLevel: must(
              'botzin_classic_menu_room_level',
              handle
            ) as RoomLevel,
            screen: must('botzin_classic_menu_screen', handle) as MenuScreen,
            topBar: {
              avatar: (mask & TopBarFlag.Avatar) !== 0,
              buddy: (mask & TopBarFlag.Buddy) !== 0,
              credits: (mask & TopBarFlag.Credits) !== 0,
              exit: (mask & TopBarFlag.Exit) !== 0,
              help: (mask & TopBarFlag.Help) !== 0,
              mask,
              options: (mask & TopBarFlag.Options) !== 0,
              visible: (mask & TopBarFlag.Visible) !== 0
            }
          };
        }
      };
    };

    return {
      catalog,
      createMenu,
      missions,
      ok: true as const,
      /** Adjusts one device slider using its original option step and limits. */
      stepOption: (kind, value, increase) =>
        must('botzin_classic_menu_step_option', kind, value, Number(increase))
    };
  } catch (error) {
    if (
      error instanceof BadReturnError ||
      error instanceof MissingExportError
    ) {
      return error;
    }

    throw error;
  }
};
