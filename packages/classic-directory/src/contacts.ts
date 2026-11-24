import { guestName } from './nickname.ts';

/** Only the authenticated recipient can read the body. */
export type BuddyMessage = {
  id: string;
  nickname: string;
  sender: string;
  text: string;
};
/** The personal buddy list and undelivered guest requests, base/client/buddy.cs. */
export type BuddyView = {
  contacts: Contact[];
  found: Contact[];
  messages: BuddyMessage[];
  requests: Contact[];
};
// spec: docs/specs/ui/classic-menu.md#control-layout
/** The public part of a live browser guest. */
export type Contact = {
  id: string;
  nickname: string;
  online: boolean;
  playing: boolean;
};
/** One expiring guest mailbox in the directory. Never returned whole. */
export type Guest = {
  contacts: string[];
  id: string;
  messages: BuddyMessage[];
  nickname: string;
  playing?: boolean;
  requests: string[];
  seen: number;
  token: string;
  versions: string;
};

/** Executes the authenticated mailbox operation in the same transaction as guest presence. */
export function guestRequest(
  guests: Guest[],
  f: Record<string, unknown>,
  versions: string,
  now: number
): BuddyView {
  const { guest, op, target, token } = f;
  const nickname = guestName(f.nickname);
  if (
    typeof guest !== 'string' ||
    !/^[a-f0-9]{16}$/u.test(guest) ||
    typeof token !== 'string' ||
    !/^[a-f0-9]{64}$/u.test(token) ||
    !nickname
  )
    throw new Error('Invalid guest');
  for (let i = guests.length - 1; i >= 0; i--)
    if (now - (guests[i]?.seen ?? 0) > 7 * 86400000) guests.splice(i, 1);
  let self = guests.find((g) => g.id === guest);
  if (!self) {
    if (guests.length >= 512) throw new Error('Guest directory full');
    self = {
      contacts: [],
      id: guest,
      messages: [],
      nickname,
      requests: [],
      seen: now,
      token,
      versions
    };
    guests.push(self);
  }
  if (self.token !== token || self.versions !== versions)
    throw new Error('Invalid guest');
  self.seen = now;
  self.nickname = nickname;
  self.playing = f.playing === true;
  const peers = guests.filter((g) => g !== self && g.versions === versions);
  const peer = peers.find((g) => g.id === target);
  /** Expose only the name, public ID and presence of a guest. */
  const view = (g: Guest): Contact => ({
    id: g.id,
    nickname: g.nickname,
    online: now - g.seen < 90000,
    playing: g.playing === true && now - g.seen < 90000
  });
  let found: Contact[] = [];
  switch (op) {
    case 'buddyAccept':
    case 'buddyDecline':
      if (
        !peer ||
        !self.requests.includes(peer.id) ||
        (op === 'buddyAccept' &&
          (self.contacts.length >= 64 || peer.contacts.length >= 64))
      )
        throw new Error('Request expired');
      self.requests = self.requests.filter((id) => id !== peer.id);
      peer.requests = peer.requests.filter((id) => id !== guest);
      if (op === 'buddyAccept') {
        if (!self.contacts.includes(peer.id)) self.contacts.push(peer.id);
        if (!peer.contacts.includes(guest)) peer.contacts.push(guest);
      }
      break;
    case 'buddyAdd':
      if (
        !peer ||
        peer.requests.length >= 64 ||
        peer.contacts.length >= 64 ||
        self.contacts.length >= 64
      )
        throw new Error('Guest unavailable');
      if (!peer.requests.includes(guest) && !self.contacts.includes(peer.id))
        peer.requests.push(guest);
      break;
    case 'buddyFind': {
      const id = typeof f.searchId === 'string' ? f.searchId.trim() : '';
      const name =
        typeof f.searchName === 'string'
          ? f.searchName.trim().toLowerCase()
          : '';
      found = peers
        .filter(
          (g) =>
            now - g.seen < 90000 &&
            (id
              ? g.id === id
              : name.length >= 3 && g.nickname.toLowerCase().includes(name))
        )
        .map(view);
      break;
    }
    case 'buddyPoll':
      break;
    case 'buddyRead':
      self.messages = self.messages.filter((m) => m.id !== f.message);
      break;
    case 'buddyRemove':
      if (typeof target !== 'string') throw new Error('Missing contact');
      self.contacts = self.contacts.filter((id) => id !== target);
      if (peer) peer.contacts = peer.contacts.filter((id) => id !== guest);
      break;
    case 'buddySend':
      if (
        !peer ||
        !peer.contacts.includes(guest) ||
        now - peer.seen >= 90000 ||
        typeof f.text !== 'string' ||
        !f.text.trim() ||
        f.text.length > 240
      )
        throw new Error('Message unavailable');
      peer.messages.push({
        id: crypto.randomUUID(),
        nickname,
        sender: guest,
        text: f.text
      });
      if (peer.messages.length > 20) peer.messages.shift();
      break;
    default:
      throw new Error('Unknown buddy operation');
  }
  const { contacts, messages, requests } = self;
  return {
    contacts: peers.filter((g) => contacts.includes(g.id)).map(view),
    found,
    messages,
    requests: peers.filter((g) => requests.includes(g.id)).map(view)
  };
}
