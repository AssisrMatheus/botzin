import type { Channel } from '@botzin/transport/transport';

/** One encrypted relay envelope, with the same maximum as the Rust relay. */
const MAX_MESSAGE = 256 * 1024 + 320;
/** A short negotiation keeps a TCP-only relay reachable on networks that block UDP. */
const NEGOTIATION_MS = 1500;

/** Callbacks for one relay connection, regardless of its delivery API. */
type Events = {
  close: () => void;
  message: (bytes: Uint8Array, datagram: boolean) => void;
  open: () => void;
};

/** Parses incrementally, including split headers and several records within one chunk. */
export const relayFrames = (receive: (frame: Uint8Array) => void) => {
  const header = new Uint8Array(4);
  let offset = 0;
  let payload: Uint8Array | undefined;
  return (chunk: Uint8Array) => {
    let cursor = 0;
    while (cursor < chunk.length) {
      const target = payload ?? header;
      const count = Math.min(target.length - offset, chunk.length - cursor);
      target.set(chunk.subarray(cursor, cursor + count), offset);
      offset += count;
      cursor += count;
      if (offset !== target.length) continue;
      offset = 0;
      if (payload) {
        receive(payload);
        payload = undefined;
      } else {
        const size = new DataView(header.buffer).getUint32(0);
        if (!size || size > MAX_MESSAGE)
          throw new Error('Invalid relay frame size');
        payload = new Uint8Array(size);
      }
    }
  };
};

/** Consumes a session-owned readable until the peer closes it or the session ends. */
const pump = async (
  stream: ReadableStream<Uint8Array>,
  receive: (bytes: Uint8Array) => void
) => {
  const reader = stream.getReader();
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return;
      receive(chunk.value);
    }
  } finally {
    reader.releaseLock();
  }
};

/** Prefers HTTP/3 for secure relay endpoints. Negotiation carries no room credentials. */
export const relayLink = (url: string, events: Events) => {
  let closed = false;
  let opened = false;
  let socket: undefined | WebSocket;
  let session: undefined | WebTransport;
  let stream: undefined | WritableStreamDefaultWriter<Uint8Array<ArrayBuffer>>;
  let datagrams:
    undefined | WritableStreamDefaultWriter<Uint8Array<ArrayBuffer>>;

  /** Releases both transports once and reports the terminal event. */
  const close = () => {
    if (closed) return;
    closed = true;
    session?.close();
    socket?.close();
    events.close();
  };

  /** Starts a WebSocket at the exact allowlisted relay address. */
  const websocket = () => {
    const ws = new WebSocket(url);
    socket = ws;
    ws.binaryType = 'arraybuffer';
    /** Introduces the peer only after TCP negotiation. */
    ws.onopen = () => {
      if (closed) return;
      opened = true;
      events.open();
    };
    /** Delivers complete WebSocket envelopes. */
    ws.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (!closed && data instanceof ArrayBuffer)
        events.message(new Uint8Array(data), false);
    };
    ws.onclose = close;
  };

  /** Negotiates protocol version one, then reads ordered and unordered envelopes independently. */
  const connect = async () => {
    if (!url.startsWith('wss:') || typeof WebTransport !== 'function') {
      websocket();
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const target = new URL(url);
      target.protocol = 'https:';
      const wt = new WebTransport(target.href);
      session = wt;
      void wt.closed.catch(() => undefined);
      timer = setTimeout(() => {
        wt.close();
      }, NEGOTIATION_MS);
      await wt.ready;
      const bi = await wt.createBidirectionalStream();
      stream = bi.writable.getWriter();
      await stream.write(Uint8Array.of(1));
      const reliable = bi.readable as ReadableStream<Uint8Array>;
      const unreliable = wt.datagrams.readable as ReadableStream<Uint8Array>;
      const reader = reliable.getReader();
      const ack = await reader.read();
      reader.releaseLock();
      if (ack.done || ack.value.length !== 1 || ack.value[0] !== 1)
        throw new Error('Unknown relay protocol');
      if (closed) return;
      datagrams = wt.datagrams.writable.getWriter();
      opened = true;
      void wt.closed.then(close, close);
      void pump(
        reliable,
        relayFrames((bytes) => {
          events.message(bytes, false);
        })
      ).then(close, close);
      void pump(unreliable, (bytes) => {
        events.message(bytes, true);
      }).catch(close);
      events.open();
    } catch {
      session?.close();
      session = undefined;
      stream = undefined;
      if (!closed && !opened) websocket();
      else close();
    } finally {
      clearTimeout(timer);
    }
  };
  void connect().catch(close);

  return {
    /** Bytes awaiting transport delivery. */
    get bufferedAmount() {
      return socket?.bufferedAmount ?? 0;
    },
    close,
    /** Whether the negotiated link accepts frames. */
    get open() {
      return opened && !closed;
    },
    /** Uses datagrams for small lossy frames, or the ordered stream when a frame exceeds the negotiated MTU. */
    send: async (
      bytes: Uint8Array<ArrayBuffer>,
      channel: Channel = 'reliable'
    ) => {
      if (closed) return;
      if (socket) {
        socket.send(bytes);
        return;
      }
      if (!session || !stream || !datagrams) return;
      try {
        if (
          channel === 'unreliable' &&
          bytes.length <= session.datagrams.maxDatagramSize
        ) {
          await datagrams.write(bytes);
        } else {
          const framed = new Uint8Array(4 + bytes.length);
          new DataView(framed.buffer).setUint32(0, bytes.length);
          framed.set(bytes, 4);
          await stream.write(framed);
        }
      } catch {
        close();
      }
    }
  };
};
