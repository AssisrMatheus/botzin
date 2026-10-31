/** Creates a handler list; a throwing handler is rethrown asynchronously so it cannot break delivery to others. */
export const createEmitter = <TArgs extends unknown[]>() => {
  const handlers = new Set<(...args: TArgs) => void>();

  /** Adds a handler and returns its unsubscribe function. */
  const subscribe = (handler: (...args: TArgs) => void) => {
    handlers.add(handler);

    return () => {
      handlers.delete(handler);
    };
  };

  /** Calls every handler with the arguments. */
  const emit = (...args: TArgs) => {
    for (const handler of [...handlers]) {
      try {
        handler(...args);
      } catch (error: unknown) {
        queueMicrotask(() => {
          throw error;
        });
      }
    }
  };

  /** Drops every handler. */
  const clear = () => {
    handlers.clear();
  };

  return { clear, emit, subscribe };
};
