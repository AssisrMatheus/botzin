import { InvalidRelayUrlError } from '@botzin/relay-transport/relay';
import { describe, expect, test } from 'bun:test';

import { CLIENT_BASE } from '../../../engine/versions/build-versions.ts';
import {
  configuredRelayUrl,
  gateIoOf,
  planTransport
} from './select-transport.ts';

const PAGE = 'http://localhost:4321/?match#r=a&s=b';

/** What the page reads of a URL for the plan (the page does this once; the plan itself reads no URL). */
const source = (href: string) => {
  const url = new URL(href);

  return { joining: url.hash.length > 1, relay: url.searchParams.get('relay') };
};

// spec: docs/specs/release/versions.md#when-versions-do-not-fit
describe('gateIoOf', () => {
  test('the gate reloads through the page: its query, its fragment, its replace and the build client base', () => {
    const replaced: string[] = [];
    const io = gateIoOf({
      hash: '#r=room&s=secret',
      /** Records where the page would go. */
      replace: (url) => {
        replaced.push(url);
      },
      search: '?match&debug'
    });

    expect(io.hash).toBe('#r=room&s=secret');
    expect(io.search).toBe('?match&debug');
    expect(io.clientBase).toBe(CLIENT_BASE);
    expect(io.clientBase).not.toBe('');
    io.reload('https://cdn.test/client/2026-11-18-9.0.1/?match&debug');
    expect(replaced).toEqual([
      'https://cdn.test/client/2026-11-18-9.0.1/?match&debug'
    ]);
    expect(typeof io.fetchReleases).toBe('function');
  });
});

describe('transport selection', () => {
  test('peer to peer is the default', () => {
    expect(configuredRelayUrl(source(PAGE), undefined)).toBeUndefined();
    expect(
      planTransport(source(PAGE), '', '', 'wss://signal.example', '', '', '')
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
        source(PAGE),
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
      planTransport(source(PAGE), '', '', 'ws://signal.example', '', '', '')
    ).toBeInstanceOf(Error);
    expect(
      planTransport(source(PAGE), '', '', 'wss://signal.example', '', 'bad', '')
    ).toBeInstanceOf(Error);
    expect(planTransport(source(PAGE), '', '', '', '', '', '')).toBeInstanceOf(
      Error
    );
  });

  test('the query parameter or the build variable selects the relay; the query wins', () => {
    expect(
      configuredRelayUrl(
        source('http://localhost:4321/?match&relay=ws://127.0.0.1:1#r=a&s=b'),
        'wss://x.example'
      )
    ).toBe('ws://127.0.0.1:1');
    expect(configuredRelayUrl(source(PAGE), 'wss://x.example')).toBe(
      'wss://x.example'
    );
    expect(
      planTransport(
        source(`http://localhost/?match&relay=ws://127.0.0.1:9`),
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
        source(page('wss://RELAY.example:443/path')),
        'wss://relay.example/path',
        ''
      )
    ).toMatchObject({ info: { transport: 'relay' } });
    expect(
      planTransport(
        source(page('wss://other.example/')),
        'wss://relay.example/',
        'wss://other.example/'
      )
    ).toMatchObject({ info: { transport: 'relay' } });
    expect(
      planTransport(
        source(page('wss://foreign.example/')),
        'wss://relay.example/',
        ''
      )
    ).toBeInstanceOf(Error);
    expect(
      planTransport(
        source(page('wss://relay.example/other')),
        'wss://relay.example/',
        ''
      )
    ).toBeInstanceOf(Error);
    expect(
      planTransport(source(page('not a url')), '', 'not a url')
    ).toBeInstanceOf(InvalidRelayUrlError);
    expect(
      planTransport(source(page('wss://foreign.example/')), '', 'not a url')
    ).toBeInstanceOf(Error);
  });

  test('an unencrypted relay URL is an error value, before anything joins', () => {
    expect(
      planTransport(source(`http://localhost/?match&relay=ws://relay.example/`))
    ).toBeInstanceOf(InvalidRelayUrlError);
  });
});
