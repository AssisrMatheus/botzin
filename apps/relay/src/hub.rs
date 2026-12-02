//! The rooms and their members. The hub holds no secret and no plaintext: a room is a hash, a member is an id and a
//! queue, and a frame is bytes it passes on.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex, PoisonError},
};

use tokio::sync::{Notify, OwnedSemaphorePermit, Semaphore, mpsc};

use crate::protocol::{Channel, DIGEST_BYTES, ErrorCode, ServerMessage, encode_server};

/// Transport connections per room, including spectators alongside the ten player seats.
pub const MAX_MEMBERS: usize = 32;
/// Encoded messages queued for one member before frames start being dropped.
pub const QUEUE_DEPTH: usize = 1024;
/// Total encoded bytes retained for one receiver, including a write in progress.
const QUEUE_BYTES: usize = 4 * 1024 * 1024;
/// Maximum simultaneously occupied rooms in one relay.
pub const MAX_ROOMS: usize = 256;

/// One encoded message waiting for a member's socket.
pub struct Outbound {
    /// Encoded relay message.
    pub bytes: Vec<u8>,
    /// Returns this frame's byte budget when written or dropped.
    _reservation: OwnedSemaphorePermit,
}

/// Attempts one nonblocking datagram. False means the envelope must use the ordered queue.
pub(crate) type DatagramSink = Box<dyn Fn(&[u8]) -> bool + Send + Sync>;

/// What the hub keeps for one connected member.
struct Member {
    /// A negotiated datagram path, independent of stream flow control.
    datagram: Option<DatagramSink>,
    /// Available outbound bytes.
    budget: Arc<Semaphore>,
    /// Set when the member's queue overflowed on a reliable frame: the connection must close.
    kick: Arc<Notify>,
    /// The member's outbound queue.
    queue: mpsc::Sender<Outbound>,
}

/// One room: the auth token the first member set and everyone present.
struct Room {
    /// Token derived from the room secret; later members must present the same one.
    auth: [u8; DIGEST_BYTES],
    /// Members by id.
    members: HashMap<String, Member>,
}

/// Rooms by key, shared by every connection.
#[derive(Default)]
pub struct Hub {
    /// Every open room.
    rooms: Mutex<HashMap<[u8; DIGEST_BYTES], Room>>,
}

/// What a connection gets when it joins: its queue and the signal that it must close.
pub struct Joined {
    /// Ids of the peers already in the room.
    pub peers: Vec<String>,
    /// Receives every message addressed to the member.
    pub queue: mpsc::Receiver<Outbound>,
    /// Fires when the hub gives up on the member.
    pub kick: Arc<Notify>,
}

/// Compares two tokens without stopping at the first difference.
fn same_token(left: &[u8; DIGEST_BYTES], right: &[u8; DIGEST_BYTES]) -> bool {
    left.iter()
        .zip(right)
        .fold(0_u8, |difference, (a, b)| difference | (a ^ b))
        == 0
}

impl Hub {
    /// Creates an empty hub.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Locks the room table. A panicked holder cannot leave it half-updated (every update is a single call), so a
    /// poisoned lock is still usable.
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<[u8; DIGEST_BYTES], Room>> {
        self.rooms.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Adds a member to a room, creating the room when it is new, and tells the others.
    ///
    /// # Errors
    /// [`ErrorCode::Auth`] when the room exists with another token, [`ErrorCode::RoomFull`] at [`MAX_MEMBERS`],
    /// [`ErrorCode::IdTaken`] when the id is in use.
    pub fn join(
        &self,
        key: [u8; DIGEST_BYTES],
        auth: [u8; DIGEST_BYTES],
        id: &str,
    ) -> Result<Joined, ErrorCode> {
        self.join_with_datagrams(key, auth, id, None)
    }

    /// Registers an optional datagram writer alongside this member's ordered queue.
    pub(crate) fn join_with_datagrams(
        &self,
        key: [u8; DIGEST_BYTES],
        auth: [u8; DIGEST_BYTES],
        id: &str,
        datagram: Option<DatagramSink>,
    ) -> Result<Joined, ErrorCode> {
        let mut rooms = self.lock();
        if rooms.len() >= MAX_ROOMS && !rooms.contains_key(&key) {
            return Err(ErrorCode::RoomFull);
        }
        let room = rooms.entry(key).or_insert_with(|| Room {
            auth,
            members: HashMap::new(),
        });

        if !same_token(&room.auth, &auth) {
            return Err(ErrorCode::Auth);
        }

        if room.members.len() >= MAX_MEMBERS {
            return Err(ErrorCode::RoomFull);
        }

        if room.members.contains_key(id) {
            return Err(ErrorCode::IdTaken);
        }

        let (queue, receiver) = mpsc::channel(QUEUE_DEPTH);
        let kick = Arc::new(Notify::new());
        let peers: Vec<String> = room.members.keys().cloned().collect();
        let welcome = encode_server(&ServerMessage::Welcome(&peers)).unwrap_or_default();
        let announce = encode_server(&ServerMessage::PeerJoin(id)).unwrap_or_default();

        // The welcome goes first, so the member sees the room before anything else. The queue is empty and bounded
        // above one message, so this cannot fail.
        let member = Member {
            datagram,
            budget: Arc::new(Semaphore::new(QUEUE_BYTES)),
            kick: Arc::clone(&kick),
            queue,
        };
        deliver(&member, welcome, Channel::Reliable);
        for other in room.members.values() {
            deliver(other, announce.clone(), Channel::Reliable);
        }
        let _ = room.members.insert(id.to_owned(), member);

        Ok(Joined {
            kick,
            peers,
            queue: receiver,
        })
    }

    /// Removes a member and tells the rest; an empty room disappears.
    pub fn leave(&self, key: &[u8; DIGEST_BYTES], id: &str) {
        let mut rooms = self.lock();
        let Some(room) = rooms.get_mut(key) else {
            return;
        };

        if room.members.remove(id).is_none() {
            return;
        }

        if room.members.is_empty() {
            let _ = rooms.remove(key);

            return;
        }

        let announce = encode_server(&ServerMessage::PeerLeave(id)).unwrap_or_default();

        for member in room.members.values() {
            deliver(member, announce.clone(), Channel::Reliable);
        }
    }

    /// Forwards a payload from one member to another. A recipient that is not in the room is ignored: it may have
    /// just left, and the sender learns that from the `peer-leave` it is about to get.
    pub fn forward(
        &self,
        key: &[u8; DIGEST_BYTES],
        from: &str,
        to: &str,
        channel: Channel,
        payload: &[u8],
    ) {
        let rooms = self.lock();
        let Some(target) = rooms.get(key).and_then(|room| room.members.get(to)) else {
            return;
        };
        let Some(bytes) = encode_server(&ServerMessage::Data {
            channel,
            from,
            payload,
        }) else {
            return;
        };

        deliver(target, bytes, channel);
    }

    /// The number of open rooms, for tests and diagnostics.
    #[must_use]
    pub fn room_count(&self) -> usize {
        self.lock().len()
    }
}

/// Queues a message for a member. A full queue drops an unreliable frame and disconnects a member that cannot keep up
/// with reliable ones, so one slow receiver never holds the relay's memory or reorders a reliable stream.
fn deliver(member: &Member, bytes: Vec<u8>, channel: Channel) {
    if channel == Channel::Unreliable && member.datagram.as_ref().is_some_and(|send| send(&bytes)) {
        return;
    }
    let reservation = u32::try_from(bytes.len())
        .ok()
        .and_then(|len| member.budget.clone().try_acquire_many_owned(len).ok());
    if let Some(permit) = reservation
        && member
            .queue
            .try_send(Outbound {
                bytes,
                _reservation: permit,
            })
            .is_ok()
    {
        return;
    }
    if channel == Channel::Reliable {
        member.kick.notify_one();
    }
}

#[cfg(test)]
mod tests {
    //! Hub behaviour without sockets.

    use super::*;

    /// Two peers join, talk, and leave; the room disappears with the last one.
    #[tokio::test]
    async fn rooms_forward_and_clean_up() {
        let hub = Hub::new();
        let key = [1; 32];
        let auth = [2; 32];
        let mut first = hub.join(key, auth, "aaaaaaaaaaaaaaaa").unwrap();
        let mut second = hub.join(key, auth, "bbbbbbbbbbbbbbbb").unwrap();

        assert_eq!(first.peers.len(), 0);
        assert_eq!(second.peers, vec!["aaaaaaaaaaaaaaaa".to_owned()]);
        assert!(first.queue.recv().await.is_some(), "welcome");
        assert!(first.queue.recv().await.is_some(), "peer-join");
        assert!(second.queue.recv().await.is_some(), "welcome");

        hub.forward(
            &key,
            "aaaaaaaaaaaaaaaa",
            "bbbbbbbbbbbbbbbb",
            Channel::Reliable,
            &[9],
        );
        assert!(second.queue.recv().await.is_some(), "data");

        hub.leave(&key, "aaaaaaaaaaaaaaaa");
        assert!(second.queue.recv().await.is_some(), "peer-leave");
        hub.leave(&key, "bbbbbbbbbbbbbbbb");
        assert_eq!(hub.room_count(), 0);
    }

    /// A wrong token, a duplicate id and a full room are refused.
    #[tokio::test]
    async fn refuses_wrong_auth_duplicate_ids_and_full_rooms() {
        let hub = Hub::new();
        let key = [1; 32];
        let _first = hub.join(key, [2; 32], "aaaaaaaaaaaaaaaa").unwrap();

        assert_eq!(
            hub.join(key, [3; 32], "bbbbbbbbbbbbbbbb").err(),
            Some(ErrorCode::Auth)
        );
        assert_eq!(
            hub.join(key, [2; 32], "aaaaaaaaaaaaaaaa").err(),
            Some(ErrorCode::IdTaken)
        );

        let mut kept = Vec::new();

        for index in 1..MAX_MEMBERS {
            kept.push(
                hub.join(key, [2; 32], &format!("member-{index:010}"))
                    .unwrap(),
            );
        }

        assert_eq!(
            hub.join(key, [2; 32], "zzzzzzzzzzzzzzzz").err(),
            Some(ErrorCode::RoomFull)
        );
    }

    /// Filling the room table still allows a peer into an existing room.
    #[test]
    fn room_limit_only_applies_to_new_rooms() {
        let hub = Hub::new();
        for index in 0..MAX_ROOMS {
            let mut key = [0; DIGEST_BYTES];
            key[..size_of::<usize>()].copy_from_slice(&index.to_be_bytes());
            let _room = hub.join(key, [1; DIGEST_BYTES], "first").unwrap();
        }
        assert_eq!(
            hub.join([255; DIGEST_BYTES], [1; DIGEST_BYTES], "first")
                .err(),
            Some(ErrorCode::RoomFull)
        );
        assert!(
            hub.join([0; DIGEST_BYTES], [1; DIGEST_BYTES], "second")
                .is_ok()
        );
    }

    /// A few large frames exhaust the byte budget well before the message-count limit.
    #[tokio::test]
    async fn queued_bytes_are_bounded() {
        let hub = Hub::new();
        let key = [0; DIGEST_BYTES];
        let mut member = hub.join(key, key, "receiver").unwrap();
        let payload = vec![0; crate::protocol::MAX_PAYLOAD_BYTES];
        for _ in 0..=QUEUE_BYTES / payload.len() {
            hub.forward(&key, "sender", "receiver", Channel::Reliable, &payload);
        }
        assert!(member.queue.len() < QUEUE_DEPTH);
        assert!(
            tokio::time::timeout(std::time::Duration::from_secs(1), member.kick.notified())
                .await
                .is_ok()
        );
        while member.queue.try_recv().is_ok() {}
        hub.forward(&key, "sender", "receiver", Channel::Reliable, &payload);
        assert!(member.queue.try_recv().is_ok());
    }

    /// A full reliable queue kicks the member; a full unreliable queue only drops.
    #[tokio::test]
    async fn a_slow_member_is_kicked_on_reliable_overflow() {
        let hub = Hub::new();
        let key = [1; 32];
        let _sender = hub.join(key, [2; 32], "aaaaaaaaaaaaaaaa").unwrap();
        let slow = hub.join(key, [2; 32], "bbbbbbbbbbbbbbbb").unwrap();

        for _ in 0..QUEUE_DEPTH + 10 {
            hub.forward(
                &key,
                "aaaaaaaaaaaaaaaa",
                "bbbbbbbbbbbbbbbb",
                Channel::Unreliable,
                &[1],
            );
        }

        let kicked =
            tokio::time::timeout(std::time::Duration::from_millis(20), slow.kick.notified()).await;

        assert!(kicked.is_err(), "unreliable overflow must not kick");

        for _ in 0..QUEUE_DEPTH + 10 {
            hub.forward(
                &key,
                "aaaaaaaaaaaaaaaa",
                "bbbbbbbbbbbbbbbb",
                Channel::Reliable,
                &[1],
            );
        }

        slow.kick.notified().await;
    }
}
