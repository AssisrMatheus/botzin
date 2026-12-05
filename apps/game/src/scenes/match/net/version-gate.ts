// Holds a peer back until its versions fit ours (versions.md, "When versions do not fit"): a decorator over any
// `Transport`, so the match never learns of a peer that differs and its simulation never starts for one (before tick 0).
// A joiner on another client reloads into the match's client, which is T-366's mechanism (`decideBoot`, the published
// list, the URL with its query and `#` fragment); a peer that still differs is refused with a logged reason. No game
// rule is here (INV-STRUCTURE-005).
import { createLogger, type Logger } from '@botzin/log/logger';
import { createEmitter } from '@botzin/transport/emitter';
import {
  type Channel,
  type Transport,
  UnknownPeerError
} from '@botzin/transport/transport';

import type { Versions } from '../../../engine/versions/versions.ts';

import { decideBoot } from '../../../engine/versions/boot.ts';
import { parseClientReleases } from '../../../engine/versions/release-files.ts';
import { judgePeer } from './match-versions.ts';

const defaultLog = createLogger().scope('net');

/** The page's I/O the reload uses (the same shape as T-366's `BootIo`, so one page supplies both). */
export type GateIo = {
  readonly clientBase: string;
  /** Reads `<client base>/releases.json` (no-cache), or an error. */
  readonly fetchReleases: () => Promise<unknown>;
  readonly hash: string;
  /** Replaces the page with another URL (`location.replace`). */
  readonly reload: (url: string) => void;
  readonly search: string;
};

/** A URL without its `#` fragment (the room credentials), for a log call. */
const withoutFragment = (url: string) => {
  const at = url.indexOf('#');

  return at === -1 ? url : url.slice(0, at);
};

/**
 * Wraps `inner` so only peers whose declared versions equal `local` are announced. `joining` is true for the peer that
 * joined an existing room (it may reload into the host's client). `room` names the room in the reload decision. A
 * refused peer is reported once through `onConnectionFailed` with the reason logged; its frames are dropped and sends to
 * it fail as an unknown peer.
 */
// spec: docs/specs/release/versions.md#when-versions-do-not-fit
export const gateVersions = (
  inner: Transport,
  {
    io,
    joining,
    local,
    log = defaultLog,
    room
  }: {
    readonly io: GateIo;
    readonly joining: boolean;
    readonly local: Versions;
    /** Where the reason of a refusal is logged (a test seam; the `net` logger). */
    readonly log?: Logger;
    readonly room: string;
  }
): Transport => {
  const joinEmitter = createEmitter<[string]>();
  const leaveEmitter = createEmitter<[string]>();
  const failureEmitter = createEmitter<[string]>();
  const frameEmitter = createEmitter<[string, Channel, Uint8Array]>();
  const accepted = new Set<string>();
  const judged = new Set<string>();
  let closed = false;

  /** Reports a peer that cannot play with us, and keeps it out. */
  const refuse = (peer: string, reason: string) => {
    // An error, not a warning: the default filter shows errors, and the player must be able to read why no match began.
    log.error('peer refused before tick 0', { peer, reason });
    failureEmitter.emit(peer);
  };

  /** Reloads into the client the match requires, or refuses when that client cannot be loaded. */
  const reloadInto = async (peer: string, required: Versions) => {
    const releases = parseClientReleases(
      await io.fetchReleases().catch(() => undefined)
    );
    const published = releases instanceof Error ? undefined : releases.clients;
    const decision = decideBoot({
      clientBase: io.clientBase,
      hash: io.hash,
      // A joiner's own room, not a remembered one: no rejoin entry, so the clock is never read.
      now: 0,
      page: { client: local.client },
      published,
      record: { format: 1, room, versions: required },
      rejoin: undefined,
      search: io.search
    });

    if (closed) {
      return;
    }

    if (decision.kind === 'reload') {
      // The URL ends in the room fragment, which holds the room secret: it is never logged (INV-NET-003).
      log.info('reloading into the match client', {
        client: required.client,
        url: withoutFragment(decision.url)
      });
      io.reload(decision.url);

      return;
    }

    refuse(
      peer,
      decision.kind === 'cleared' || decision.kind === 'unavailable'
        ? decision.reason
        : `cannot reach client ${required.client}`
    );
  };

  const stopJoin = inner.onPeerJoin((peer) => {
    if (judged.has(peer) || closed) {
      return;
    }

    judged.add(peer);

    const verdict = judgePeer({
      joining,
      local,
      peer: inner.peerVersions?.(peer)
    });

    if (verdict.kind === 'ok') {
      accepted.add(peer);
      joinEmitter.emit(peer);
    } else if (verdict.kind === 'reload') {
      void reloadInto(peer, verdict.required);
    } else {
      refuse(peer, verdict.reason);
    }
  });
  const stopLeave = inner.onPeerLeave((peer) => {
    judged.delete(peer);

    if (accepted.delete(peer)) {
      leaveEmitter.emit(peer);
    }
  });
  const stopFrames = inner.onFrame((peer, channel, frame) => {
    if (accepted.has(peer)) {
      frameEmitter.emit(peer, channel, frame);
    }
  });
  const stopFailed = inner.onConnectionFailed?.((peer) => {
    failureEmitter.emit(peer);
  });

  /** Sends only to a peer that fits. */
  const send: Transport['send'] = (peer, channel, frame) =>
    accepted.has(peer)
      ? inner.send(peer, channel, frame)
      : new UnknownPeerError(peer);

  /** Drops the gate's listeners, then closes the inner transport. */
  const close = async () => {
    closed = true;
    stopJoin();
    stopLeave();
    stopFrames();
    stopFailed?.();
    joinEmitter.clear();
    leaveEmitter.clear();
    failureEmitter.clear();
    frameEmitter.clear();
    await inner.close();
  };

  return {
    /** Sends to every accepted peer; a refused peer is never in the result. */
    broadcast: (channel, frame) =>
      new Map(
        [...accepted].map((peer) => [peer, send(peer, channel, frame)] as const)
      ),
    close,
    localId: inner.localId,
    onConnectionFailed: failureEmitter.subscribe,
    onFrame: frameEmitter.subscribe,
    onPeerJoin: joinEmitter.subscribe,
    onPeerLeave: leaveEmitter.subscribe,
    /** Lists only the accepted peers. */
    peers: () => [...accepted],
    /** Hides the versions of a peer that was not accepted. */
    peerVersions: (peer) =>
      accepted.has(peer) ? inner.peerVersions?.(peer) : undefined,
    send,
    /** Reports the inner transport's counters. */
    stats: () => inner.stats()
  };
};
