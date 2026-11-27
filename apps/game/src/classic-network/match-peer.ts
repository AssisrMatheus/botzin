/** The observer connection exists before the scene, which binds the receiver for its own lifetime. */
export type Observer = {
  readonly bind: (apply: ObserverReceiver) => () => void;
  readonly name: string;
};

export type ObserverReceiver = {
  readonly departure: (bytes: Uint8Array) => boolean;
  readonly frame: (bytes: Uint8Array, slot: number) => boolean;
  readonly resume: (bytes: Uint8Array) => boolean;
  readonly tick: () => number;
};

/** Trusted per-engine connection capability. Network setup messages cannot create a player role. */
export type SpectatorRole =
  | {
      readonly link: WatchLink;
      readonly role: 'player';
      readonly secret: string;
    }
  | { readonly observer: Observer; readonly role: 'spectator' };

// spec: docs/specs/networking/classic-directory.md#live-spectators
/** Public information needed to join the ordinary match transport. */
export type WatchLink = {
  key: string;
  relay?: string;
  round: string;
  sim?: string;
};
