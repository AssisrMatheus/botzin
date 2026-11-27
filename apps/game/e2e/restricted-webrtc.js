// spec: docs/specs/networking/classic-directory.md#live-spectators
// Model a browser that exposes the WebRTC API but blocks direct peer connections.
globalThis.RTCPeerConnection = new Proxy(globalThis.RTCPeerConnection, {
  /** Rejects direct connections before ICE can open a network path. */
  construct() {
    throw new globalThis.DOMException(
      'WebRTC restricted in this session',
      'NotAllowedError'
    );
  }
});
