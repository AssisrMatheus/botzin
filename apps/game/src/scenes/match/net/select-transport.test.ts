import { InvalidRelayUrlError } from '@botzin/relay-transport/relay';
import { describe, expect, test } from 'bun:test';

import { configuredRelayUrl, planTransport } from './select-transport.ts';

const PAGE = 'http://localhost:4321/?match#r=a&s=b';

describe('transport selection', () => {
  test('peer to peer is the default', () => {
    expect(configuredRelayUrl(PAGE, undefined)).toBeUndefined();
    expect(
      planTransport(PAGE, '', '', 'wss://signal.example', '', '', '')
    ).toMatchObject({
      info: { iceMode: 'direct', transport: 'trystero', turnServers: 0 }
    });
  });

  test('TURN defaults to relay-only and invalid configuration fails before connecting', () => {
    const turn = JSON.stringify([
      { credential: 'p', urls: 'turn:turn.example:3478', username: 'u' }
    ]);
    expect(
      planTransport(
        PAGE,
        '',
        '',
        'wss://signal.example',
        'stun:stun.example',
        turn,
        ''
      )
    ).toMatchObject({
      info: { iceMode: 'relay-only', transport: 'trystero', turnServers: 1 }
    });
    expect(
      planTransport(PAGE, '', '', 'ws://signal.example', '', '', '')
    ).toBeInstanceOf(Error);
    expect(
      planTransport(PAGE, '', '', 'wss://signal.example', '', 'bad', '')
    ).toBeInstanceOf(Error);
    expect(planTransport(PAGE, '', '', '', '', '', '')).toBeInstanceOf(Error);
  });

  test('the query parameter or the build variable selects the relay; the query wins', () => {
    expect(
      configuredRelayUrl(
        'http://localhost:4321/?match&relay=ws://127.0.0.1:1#r=a&s=b',
        'wss://x.example'
      )
    ).toBe('ws://127.0.0.1:1');
    expect(configuredRelayUrl(PAGE, 'wss://x.example')).toBe('wss://x.example');
    expect(
      planTransport(
        `http://localhost/?match&relay=ws://127.0.0.1:9`,
        '',
        'ws://127.0.0.1:9'
      )
    ).toMatchObject({ info: { transport: 'relay' } });
  });

  test('only exact normalized configured URLs are allowed', () => {
    /** Constructs a page URL with the supplied relay. */
    const page = (value: string) =>
      `http://localhost/?match&relay=${encodeURIComponent(value)}`;

    expect(
      planTransport(
        page('wss://RELAY.example:443/path'),
        'wss://relay.example/path',
        ''
      )
    ).toMatchObject({ info: { transport: 'relay' } });
    expect(
      planTransport(
        page('wss://other.example/'),
        'wss://relay.example/',
        'wss://other.example/'
      )
    ).toMatchObject({ info: { transport: 'relay' } });
    expect(
      planTransport(page('wss://foreign.example/'), 'wss://relay.example/', '')
    ).toBeInstanceOf(Error);
    expect(
      planTransport(
        page('wss://relay.example/other'),
        'wss://relay.example/',
        ''
      )
    ).toBeInstanceOf(Error);
    expect(planTransport(page('not a url'), '', 'not a url')).toBeInstanceOf(
      InvalidRelayUrlError
    );
    expect(
      planTransport(page('wss://foreign.example/'), '', 'not a url')
    ).toBeInstanceOf(Error);
  });

  test('an unencrypted relay URL is an error value, before anything joins', () => {
    expect(
      planTransport(`http://localhost/?match&relay=ws://relay.example/`)
    ).toBeInstanceOf(InvalidRelayUrlError);
  });
});
