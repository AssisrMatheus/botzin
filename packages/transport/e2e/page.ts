// One browser page = one peer. It knows only the room URL and the `Transport` interface: which side drives the
// contract is decided by comparing peer ids, so both pages load the identical URL.
import { formatContractResult, runContract } from '../src/contract.ts';
import { parseRoomFragment } from '../src/room-url.ts';
import { createTrysteroTransport } from '../src/trystero.ts';

declare global {
  // eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- augmenting the DOM's Window needs declaration merging
  interface Window {
    botzin?: {
      error?: string;
      result?: Awaited<ReturnType<typeof runContract>>;
      state: 'done' | 'error' | 'running';
      text?: string;
    };
  }
}

const room = parseRoomFragment(location.hash);
const query = new URLSearchParams(location.search);

window.botzin = { state: 'running' };

if (!('ok' in room)) {
  window.botzin = { error: room.message, state: 'error' };
} else {
  // `wrong-secret` makes this page present a different secret, to prove admission rejects it (INV-NET-003).
  const secret = query.has('wrong-secret')
    ? `${room.secret.slice(1)}x`
    : room.secret;
  const transport = createTrysteroTransport({
    relayUrls: (query.get('signaling') ?? 'wss://nos.lol').split(','),
    roomId: room.roomId,
    secret,
    stunUrls: (query.get('stun') ?? 'stun:stun.l.google.com:19302').split(',')
  });

  runContract(transport, {
    count: Number(query.get('count') ?? 1000),
    intervalMs: Number(query.get('interval') ?? 2),
    stepTimeoutMs: Number(query.get('step-timeout') ?? 20_000)
  }).then(
    (result) => {
      window.botzin = {
        result,
        state: 'done',
        text: formatContractResult(result)
      };
    },
    (error: unknown) => {
      window.botzin = { error: String(error), state: 'error' };
    }
  );
}
