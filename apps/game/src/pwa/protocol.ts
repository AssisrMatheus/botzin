// The messages between the offline worker and the pages. Pure: names and shapes only.

/** The message types. */
// spec: docs/specs/release/offline.md#the-worker
export const OFFLINE_MESSAGE = {
  /** Page → waiting worker: take over now (the player chose to apply the update). */
  activate: 'botzin-offline/activate',
  /** Worker → pages: this release's worker took over. */
  activated: 'botzin-offline/activated',
  /** Worker → pages: the site serves another release; this one cannot fetch more of its files. */
  releaseChanged: 'botzin-offline/release-changed'
} as const;

/** A message the worker sends to the pages. */
export type WorkerMessage =
  | {
      readonly id: string;
      readonly reason: string;
      readonly type: typeof OFFLINE_MESSAGE.releaseChanged;
    }
  | { readonly id: string; readonly type: typeof OFFLINE_MESSAGE.activated };

/** Whether a page message event's data is one of the worker's messages. */
export const isWorkerMessage = (data: unknown): data is WorkerMessage =>
  typeof data === 'object' &&
  data !== null &&
  'type' in data &&
  (data.type === OFFLINE_MESSAGE.activated ||
    data.type === OFFLINE_MESSAGE.releaseChanged);
