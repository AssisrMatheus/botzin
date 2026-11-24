import type { Guest } from '@botzin/classic-directory/contacts';

import {
  type Channels,
  directoryRequest,
  type Room
} from '@botzin/classic-directory/directory';

/** Minimal namespace surface used by the Worker entry point. */
type Namespace = {
  get(id: unknown): { fetch(request: Request): Promise<Response> };
  idFromName(name: string): unknown;
};
/** Durable Object storage methods used by the shard. */
type Store = {
  delete(key: string): Promise<boolean>;
  get<T>(key: string): Promise<T | undefined>;
  list<T>(options: { prefix: string }): Promise<Map<string, T>>;
  put(key: string, value: Channels[number] | Guest | Room): Promise<void>;
};
/** One bounded directory shared by all independent browsers on this origin. */
export class ClassicDirectory {
  /** Binds the managed shard storage. */
  constructor(
    private readonly state: {
      storage: { transaction<T>(work: (tx: Store) => Promise<T>): Promise<T> };
    }
  ) {}
  /** Commits room membership and ready transitions together. */
  fetch(request: Request) {
    return directoryRequest(request, (change) =>
      this.state.storage.transaction(async (tx) => {
        const stored = await tx.list<Room>({ prefix: 'room/' });
        const chats = await tx.list<Channels[number]>({ prefix: 'chat/' });
        const mail = await tx.list<Guest>({ prefix: 'guest/' });
        const guests = [...mail.values()];
        const rooms = [...stored.values()];
        const channels = Array.from(
          { length: 4 },
          (_, index) => chats.get('chat/' + String(index)) ?? []
        );
        // Bounded keys fit individually within Durable Object storage's per-value limit.
        const previous = new Map(
          [...stored, ...chats, ...mail].map(([key, value]) => [
            key,
            JSON.stringify(value)
          ])
        );
        const result = change(rooms, channels, guests);
        const current = new Map<string, Channels[number] | Guest | Room>(
          rooms.map((room) => ['room/' + room.id, room])
        );
        for (const guest of guests) current.set('guest/' + guest.id, guest);
        for (const [index, lines] of channels.entries())
          if (lines.length) current.set('chat/' + String(index), lines);
        for (const [key, value] of current)
          if (previous.get(key) !== JSON.stringify(value))
            await tx.put(key, value);
        for (const key of previous.keys())
          if (!current.has(key)) await tx.delete(key);
        return result;
      })
    );
  }
}
export default {
  /** Routes a same-origin directory request to the serialized shard. */
  fetch(request: Request, env: { DIRECTORY: Namespace }) {
    return env.DIRECTORY.get(env.DIRECTORY.idFromName('classic')).fetch(
      request
    );
  }
};
