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
pub(crate) const JOIN_TIMEOUT: Duration = Duration::from_secs(10);

/// What an operator configures.
#[derive(Clone, Debug, Default)]
pub struct Config {
    /// `Origin` values allowed to connect from a browser. Empty means any origin: the relay holds no secret and
    /// forwards ciphertext, so a foreign page gains nothing, but a deployment can still pin its own pages.
    pub allowed_origins: Vec<String>,
}

/// Accepts connections on `listener` until the task is dropped.
pub async fn serve(listener: TcpListener, config: Config) {
    serve_shared(listener, config, Arc::new(Hub::new()), 512).await;
}

/// Accepts connections until shutdown, dropping excess sockets before allocating a task.
pub async fn serve_shared(listener: TcpListener, config: Config, hub: Arc<Hub>, limit: usize) {
    let config = Arc::new(config);

    let capacity = Arc::new(tokio::sync::Semaphore::new(limit));
    loop {
        let Ok((stream, _)) = listener.accept().await else {
            continue;
        };
        let Ok(permit) = Arc::clone(&capacity).try_acquire_owned() else {
            continue;
        };
        let deadline = tokio::time::Instant::now() + JOIN_TIMEOUT;
        let hub = Arc::clone(&hub);
        let config = Arc::clone(&config);

        drop(tokio::spawn(async move {
            let _ = connection(stream, &hub, &config, deadline).await;
            drop(permit);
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
async fn connection(
    stream: TcpStream,
    hub: &Hub,
    config: &Config,
    deadline: tokio::time::Instant,
) -> Result<(), ()> {
    let limits = WebSocketConfig::default()
        .max_message_size(Some(MAX_MESSAGE_BYTES))
        .max_frame_size(Some(MAX_MESSAGE_BYTES));
    let mut socket = tokio::time::timeout_at(
        deadline,
        accept_hdr_async_with_config(stream, OriginGuard(config), Some(limits)),
    )
    .await
    .map_err(|_| ())?
    .map_err(|_| ())?;

    // The first message must be a join, soon after the handshake.
    let first = tokio::time::timeout_at(deadline, socket.next())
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
                let Some(frame) = outbound else { break };

                if !write_until_kicked(&kick, socket.send(Message::Binary(frame.bytes.into()))).await {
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

/// Interrupts a blocked write when reliable delivery has already failed.
async fn write_until_kicked<E>(
    kick: &tokio::sync::Notify,
    write: impl Future<Output = Result<(), E>>,
) -> bool {
    tokio::select! {
        biased;
        () = kick.notified() => false,
        result = write => result.is_ok(),
    }
}

/// Tells a client why it is refused, then closes.
async fn refuse(
    socket: &mut tokio_tungstenite::WebSocketStream<TcpStream>,
    code: ErrorCode,
) -> Result<(), ()> {
    if let Some(bytes) = encode_server(&ServerMessage::Error(code)) {
        let _ =
            tokio::time::timeout(JOIN_TIMEOUT, socket.send(Message::Binary(bytes.into()))).await;
    }

    let _ = tokio::time::timeout(JOIN_TIMEOUT, socket.close(None)).await;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A pending write is canceled as soon as reliable backpressure requests disconnect.
    #[tokio::test]
    async fn kick_interrupts_blocked_write() {
        let kick = tokio::sync::Notify::new();
        let write = write_until_kicked(&kick, std::future::pending::<Result<(), ()>>());
        let signal = async {
            tokio::task::yield_now().await;
            kick.notify_one();
        };
        let (sent, ()) = tokio::time::timeout(Duration::from_secs(1), async {
            tokio::join!(write, signal)
        })
        .await
        .unwrap();
        assert!(!sent);
    }

    /// The first unjoined connection occupies capacity until it closes.
    #[tokio::test]
    async fn excess_tcp_connections_are_dropped() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let task = tokio::spawn(serve_shared(
            listener,
            Config::default(),
            Arc::new(Hub::new()),
            1,
        ));
        let _first = TcpStream::connect(addr).await.unwrap();
        let second = TcpStream::connect(addr).await.unwrap();
        tokio::time::timeout(Duration::from_secs(1), second.readable())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(second.try_read(&mut [0; 1]).unwrap(), 0);
        task.abort();
    }

    /// A peer that sends no upgrade request times out at the admission deadline.
    #[tokio::test]
    async fn idle_tcp_handshake_expires() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let _client = TcpStream::connect(listener.local_addr().unwrap())
            .await
            .unwrap();
        let (stream, _) = listener.accept().await.unwrap();
        let deadline = tokio::time::Instant::now() + Duration::from_millis(10);
        assert!(
            tokio::time::timeout(
                Duration::from_secs(1),
                connection(stream, &Hub::new(), &Config::default(), deadline)
            )
            .await
            .unwrap()
            .is_err()
        );
    }
}
