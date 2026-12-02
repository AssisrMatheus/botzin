import type { Channel } from '@botzin/transport/transport';

/** Each delivery class retains its own bounded backlog while encryption and transport writes are pending. */
export const relayQueues = () => {
  const tail = { reliable: Promise.resolve(), unreliable: Promise.resolve() };
  const bytes = { reliable: 0, unreliable: 0 };
  return {
    bytes,
    /** Gives admitted frames time to leave without letting a blocked stream hold teardown forever. */
    drain: async (milliseconds: number) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          Promise.all([tail.reliable, tail.unreliable]),
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, milliseconds);
          })
        ]);
      } finally {
        clearTimeout(timer);
      }
    },
    /** Runs sends in channel order and releases their budget on every exit path. */
    send: (
      channel: Channel,
      length: number,
      write: () => Promise<void>,
      failed: (error: unknown) => void
    ) => {
      bytes[channel] += length;
      tail[channel] = tail[channel]
        .then(write)
        .catch(failed)
        .finally(() => {
          bytes[channel] -= length;
        });
    }
  };
};
