// The typed per-scene event bus: created per transition, handed to the scene through its context, disposed with the
// scope. Events are discrete and never carry per-frame values; they never cross scenes.

/** Any event: a closed union discriminated by a literal `type`. */
export type BusEvent = { readonly type: string };

/**
 * Refuses a widened event type: `{ type: string }` would let any event through, so a bus over it resolves to `never`
 * and fails to typecheck where it is created.
 */
export type ClosedUnion<Event extends BusEvent> = string extends Event['type']
  ? never
  : Event;

/** The bus a scene holds. */
// spec: docs/specs/game/engine/scene-management.md#the-scene-event-bus
export type EventBus<Event extends BusEvent> = {
  /** Removes every listener; later emits and subscriptions do nothing. Idempotent. */
  readonly dispose: () => void;
  /** Delivers `event` to the listeners of its type, in subscription order, from a stable snapshot. */
  readonly emit: (event: Event) => void;
  /** How many listeners are subscribed (for leak checks in tests). */
  readonly listenerCount: () => number;
  /** Subscribes to one event type, narrowed; returns the unsubscribe function. */
  readonly on: <Type extends Event['type']>(
    type: Type,
    listener: (event: Extract<Event, { readonly type: Type }>) => void
  ) => () => void;
};

type Channel<Event> = {
  readonly listeners: Set<Listener<Event>>;
  /** The delivery snapshot, rebuilt on the first emit after the set changed (action path), never per emit. */
  order: Listener<Event>[] | undefined;
};

type Listener<Event> = (event: Event) => void;

/** Creates an empty bus for the closed union `Event`. */
// spec: docs/specs/game/engine/scene-management.md#the-scene-event-bus
export const createEventBus = <Event extends BusEvent>(): EventBus<
  ClosedUnion<Event>
> => {
  const channels = new Map<string, Channel<Event>>();
  let disposed = false;

  /** Delivers an event to its type's listeners from the snapshot. */
  const emit = (event: Event) => {
    if (disposed) {
      return;
    }

    const channel = channels.get(event.type);

    if (channel === undefined) {
      return;
    }

    channel.order ??= [...channel.listeners];

    const snapshot = channel.order;

    // eslint-disable-next-line @typescript-eslint/prefer-for-of -- an indexed loop makes no iterator
    for (let index = 0; index < snapshot.length; index += 1) {
      snapshot[index]?.(event);
    }
  };

  /** Adds a listener to one type's channel; returns its unsubscribe. */
  const on = (type: string, listener: Listener<Event>) => {
    if (disposed) {
      return () => undefined;
    }

    let channel = channels.get(type);

    if (channel === undefined) {
      channel = { listeners: new Set(), order: undefined };
      channels.set(type, channel);
    }

    const owner = channel;

    owner.listeners.add(listener);
    owner.order = undefined;

    return () => {
      if (owner.listeners.delete(listener)) {
        owner.order = undefined;
      }
    };
  };

  /** Counts the subscribed listeners of every type. */
  const listenerCount = () => {
    let count = 0;

    for (const channel of channels.values()) {
      count += channel.listeners.size;
    }

    return count;
  };

  /** Drops every channel; the bus is inert after. */
  const dispose = () => {
    disposed = true;
    channels.clear();
  };

  return {
    dispose,
    emit,
    listenerCount,
    on
  } as unknown as EventBus<ClosedUnion<Event>>;
};
