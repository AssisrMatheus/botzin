//! HTTP/3 delivery for the same encrypted room hub as the WebSocket listener.
use std::{net::SocketAddr, sync::Arc};

use tokio::sync::Semaphore;
use wtransport::{
    Connection, Endpoint, Identity, RecvStream, SendStream, ServerConfig,
    endpoint::{IncomingSession, endpoint_side::Server},
};

use crate::{
    hub::Hub,
    protocol::{
        Channel, ClientMessage, ErrorCode, MAX_MESSAGE_BYTES, ServerMessage, encode_server,
        parse_client,
    },
    server::{Config, JOIN_TIMEOUT},
};

/// Loads a PEM certificate chain and private key, then binds the HTTP/3 endpoint on UDP.
///
/// # Errors
/// Returns an error for unreadable TLS credentials or an unavailable socket.
pub async fn bind(
    address: SocketAddr,
    cert: &str,
    key: &str,
) -> Result<Endpoint<Server>, Box<dyn std::error::Error>> {
    let identity = Identity::load_pemfiles(cert, key).await?;
    Ok(Endpoint::server(
        ServerConfig::builder()
            .with_bind_address(address)
            .with_identity(identity)
            .build(),
    )?)
}

/// Accepts a bounded number of sessions and joins each to the shared hub.
pub async fn serve(endpoint: Endpoint<Server>, config: Config, hub: Arc<Hub>) {
    let config = Arc::new(config);
    let capacity = Arc::new(Semaphore::new(512));
    loop {
        let incoming = endpoint.accept().await;
        let Ok(permit) = capacity.clone().try_acquire_owned() else {
            continue;
        };
        let config = config.clone();
        let hub = hub.clone();
        drop(tokio::spawn(async move {
            if let Ok(Some((connection, send, recv, first))) =
                tokio::time::timeout(JOIN_TIMEOUT, admit(incoming, &config)).await
            {
                run_session(&hub, &connection, send, recv, first).await;
            }
            drop(permit);
        }));
    }
}

/// Enforces the same join and rejection semantics on both listeners.
async fn run_session(
    hub: &Hub,
    connection: &Connection,
    mut send: SendStream,
    recv: RecvStream,
    first: ClientMessage,
) {
    let refusal = if let ClientMessage::Join { room, auth, id } = first {
        let sender = connection.clone();
        let datagram = Box::new(move |bytes: &[u8]| {
            if sender
                .max_datagram_size()
                .is_some_and(|max| bytes.len() <= max)
            {
                let _ = sender.send_datagram(bytes);
                true
            } else {
                false
            }
        });
        match hub.join_with_datagrams(room, auth, &id, Some(datagram)) {
            Ok(joined) => {
                tokio::select! {
                    () = joined.kick.notified() => {},
                    () = outbound(send, joined.queue) => {},
                    () = reliable(hub, &room, &id, recv) => {},
                    () = datagrams(hub, &room, &id, connection) => {},
                }
                hub.leave(&room, &id);
                return;
            }
            Err(code) => code,
        }
    } else {
        ErrorCode::BadJoin
    };
    if let Some(bytes) = encode_server(&ServerMessage::Error(refusal)) {
        let _ = tokio::time::timeout(JOIN_TIMEOUT, async {
            write(&mut send, &bytes).await?;
            send.finish().await.ok()
        })
        .await;
    }
}

/// Writes a complete reliable envelope with its network-order length prefix.
async fn write(send: &mut SendStream, bytes: &[u8]) -> Option<()> {
    let size = u32::try_from(bytes.len()).ok()?;
    send.write_all(&size.to_be_bytes()).await.ok()?;
    send.write_all(bytes).await.ok()
}

/// Checks the browser origin and reads the join from the single reliable stream.
async fn admit(
    incoming: IncomingSession,
    config: &Config,
) -> Option<(Connection, SendStream, RecvStream, ClientMessage)> {
    let request = incoming.await.ok()?;
    if !config.allowed_origins.is_empty()
        && !request
            .origin()
            .is_some_and(|origin| config.allowed_origins.iter().any(|o| o == origin))
    {
        request.forbidden().await;
        return None;
    }
    let connection = request.accept().await.ok()?;
    let (mut send, mut recv) = connection.accept_bi().await.ok()?;
    let mut protocol = [0];
    recv.read_exact(&mut protocol).await.ok()?;
    if protocol != [1] {
        return None;
    }
    send.write_all(&protocol).await.ok()?;
    let message = read(&mut recv).await?;
    Some((connection, send, recv, message))
}

/// Reads exactly one big-endian length-prefixed envelope without trusting its declared size.
async fn read(stream: &mut RecvStream) -> Option<ClientMessage> {
    let mut header = [0; 4];
    stream.read_exact(&mut header).await.ok()?;
    let size = u32::from_be_bytes(header) as usize;
    if size == 0 || size > MAX_MESSAGE_BYTES {
        return None;
    }
    let mut data = vec![0; size];
    stream.read_exact(&mut data).await.ok()?;
    parse_client(&data).ok()
}

/// Pumps the ordered stream continuously, preserving partial reads across datagram arrivals.
async fn reliable(hub: &Hub, room: &[u8; 32], id: &str, mut recv: RecvStream) {
    while let Some(ClientMessage::Data {
        to,
        channel,
        payload,
    }) = read(&mut recv).await
    {
        hub.forward(room, id, &to, channel, &payload);
    }
}

/// Only unreliable game envelopes are eligible for datagram delivery.
async fn datagrams(hub: &Hub, room: &[u8; 32], id: &str, connection: &Connection) {
    while let Ok(frame) = connection.receive_datagram().await {
        if let Ok(ClientMessage::Data {
            to,
            channel: Channel::Unreliable,
            payload,
        }) = parse_client(&frame)
        {
            hub.forward(room, id, &to, Channel::Unreliable, &payload);
        }
    }
}

/// Writes control, reliable and oversized envelopes from the ordered queue.
async fn outbound(
    mut send: SendStream,
    mut queue: tokio::sync::mpsc::Receiver<crate::hub::Outbound>,
) {
    while let Some(frame) = queue.recv().await {
        if write(&mut send, &frame.bytes).await.is_none() {
            break;
        }
    }
}
