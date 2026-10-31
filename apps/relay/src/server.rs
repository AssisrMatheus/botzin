//! The `WebSocket` server: accepts connections, checks the first message, then pumps frames between the socket and
//! the hub.

use std::{io, net::SocketAddr, sync::Arc, time::Duration};

use futures_util::{SinkExt, StreamExt};
use tokio::net::{TcpListener, TcpStream};
use tokio_tungstenite::{
    accept_hdr_async_with_config,
    tungstenite::{
        Message,
        handshake::server::{Callback, ErrorResponse, Request, Response},
        protocol::WebSocketConfig,
    },
};

use crate::{
    hub::Hub,
    protocol::{
        ClientMessage, ErrorCode, MAX_MESSAGE_BYTES, ServerMessage, encode_server, parse_client,
    },
};

/// How long a connection may stay silent before its `join`.
const JOIN_TIMEOUT: Duration = Duration::from_secs(10);

/// What an operator configures.
#[derive(Clone, Debug, Default)]
pub struct Config {
    /// `Origin` values allowed to connect from a browser. Empty means any origin: the relay holds no secret and
    /// forwards ciphertext, so a foreign page gains nothing, but a deployment can still pin its own pages.
    pub allowed_origins: Vec<String>,
}

/// Accepts connections on `listener` until the task is dropped.
pub async fn serve(listener: TcpListener, config: Config) {
    let hub = Arc::new(Hub::new());
    let config = Arc::new(config);

    loop {
        let Ok((stream, _)) = listener.accept().await else {
            continue;
        };
        let hub = Arc::clone(&hub);
        let config = Arc::clone(&config);

        drop(tokio::spawn(async move {
            let _ = connection(stream, &hub, &config).await;
        }));
    }
}

/// Binds an address and reports where it listens (port 0 picks a free one).
///
/// # Errors
/// The I/O error from binding.
pub async fn bind(address: SocketAddr) -> io::Result<(TcpListener, SocketAddr)> {
    let listener = TcpListener::bind(address).await?;
    let local = listener.local_addr()?;

    Ok((listener, local))
}

/// Rejects a handshake whose `Origin` is not allowed.
struct OriginGuard<'a>(&'a Config);

impl Callback for OriginGuard<'_> {
    fn on_request(self, request: &Request, response: Response) -> Result<Response, ErrorResponse> {
        let origin = request
            .headers()
            .get("origin")
            .and_then(|value| value.to_str().ok());
        let allowed = self.0.allowed_origins.is_empty()
            || origin
                .is_some_and(|origin| self.0.allowed_origins.iter().any(|item| item == origin));

        if allowed {
            Ok(response)
        } else {
            let mut refusal = ErrorResponse::new(Some("origin not allowed".to_owned()));

            *refusal.status_mut() = tokio_tungstenite::tungstenite::http::StatusCode::FORBIDDEN;

            Err(refusal)
        }
    }
}

/// Runs one connection to its end.
async fn connection(stream: TcpStream, hub: &Hub, config: &Config) -> Result<(), ()> {
    let limits = WebSocketConfig::default()
        .max_message_size(Some(MAX_MESSAGE_BYTES))
        .max_frame_size(Some(MAX_MESSAGE_BYTES));
    let mut socket = accept_hdr_async_with_config(stream, OriginGuard(config), Some(limits))
        .await
        .map_err(|_| ())?;

    // The first message must be a join, soon after the handshake.
    let first = tokio::time::timeout(JOIN_TIMEOUT, socket.next())
        .await
        .map_err(|_| ())?;
    let Some(Ok(Message::Binary(first))) = first else {
        return refuse(&mut socket, ErrorCode::BadJoin).await;
    };
    let Ok(ClientMessage::Join { room, auth, id }) = parse_client(&first) else {
        return refuse(&mut socket, ErrorCode::BadJoin).await;
    };
    let joined = match hub.join(room, auth, &id) {
        Ok(joined) => joined,
        Err(code) => return refuse(&mut socket, code).await,
    };
    let (kick, mut queue) = (joined.kick, joined.queue);

    loop {
        tokio::select! {
            () = kick.notified() => break,
            outbound = queue.recv() => {
                let Some(bytes) = outbound else { break };

                if socket.send(Message::Binary(bytes.into())).await.is_err() {
                    break;
                }
            }
            inbound = socket.next() => {
                match inbound {
                    Some(Ok(Message::Binary(bytes))) => match parse_client(&bytes) {
                        Ok(ClientMessage::Data { to, channel, payload }) => {
                            hub.forward(&room, &id, &to, channel, &payload);
                        }
                        _ => break,
                    },
                    Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                    _ => break,
                }
            }
        }
    }

    hub.leave(&room, &id);

    Ok(())
}

/// Tells a client why it is refused, then closes.
async fn refuse(
    socket: &mut tokio_tungstenite::WebSocketStream<TcpStream>,
    code: ErrorCode,
) -> Result<(), ()> {
    if let Some(bytes) = encode_server(&ServerMessage::Error(code)) {
        let _ = socket.send(Message::Binary(bytes.into())).await;
    }

    let _ = socket.close(None).await;

    Ok(())
}
