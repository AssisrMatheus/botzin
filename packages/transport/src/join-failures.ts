import { createEmitter } from './emitter.ts';

/** Adapts Trystero's join failures without exposing room secrets or its error text. */
export const createJoinFailures = () => {
  const emitter = createEmitter<[string]>();
  let closed = false;

  /** Reports the failed peer only while the transport is open. */
  const report = ({ peerId }: { readonly peerId: string }) => {
    if (!closed) {
      emitter.emit(peerId);
    }
  };

  /** Prevents late callbacks from a closing room from reaching subscribers. */
  const close = () => {
    closed = true;
    emitter.clear();
  };

  return { close, report, subscribe: emitter.subscribe };
};
