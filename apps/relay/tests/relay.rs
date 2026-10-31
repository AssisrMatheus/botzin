//! Socket-level tests of the relay: real `WebSocket` clients speaking the protocol against a server on a free port.

#![expect(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    reason = "an integration test fails by panicking, and its helpers are outside clippy's test-code detection"
)]
use std::time::Duration;

use botzin_codec_rs::{Value, decode, encode};
use botzin_relay::server::{Config, bind, serve};
use futures_util::{SinkExt, StreamExt};
use rmpv::Value as Wire;
use tokio_tungstenite::{
    MaybeTlsStream, WebSocketStream, connect_async,
    tungstenite::{Message, client::IntoClientRequest},
};

/// A client socket.
type Client = WebSocketStream<MaybeTlsStream<tokio::net::TcpStream>>;

/// Starts a relay on a free loopback port and returns its URL.
async fn start(config: Config) -> String {
    let (listener, address) = bind("127.0.0.1:0".parse().unwrap()).await.unwrap();

    drop(tokio::spawn(serve(listener, config)));

    format!("ws://{address}")
}

/// A plain integer element.
fn int(value: u8) -> Value {
    Value::Plain(Wire::from(value))
}

/// A binary element.
fn bin(bytes: Vec<u8>) -> Value {
    Value::Plain(Wire::Binary(bytes))
}

/// A string element.
fn text(value: &str) -> Value {
    Value::Plain(Wire::from(value))
}

/// Sends one protocol message.
async fn send(client: &mut Client, items: Vec<Value>) {
    let bytes = encode(&Value::Array(items)).unwrap();

    client.send(Message::Binary(bytes.into())).await.unwrap();
}

/// Joins a room and returns the connected client.
async fn join(url: &str, room: u8, auth: u8, id: &str) -> Client {
    let (mut client, _) = connect_async(url).await.unwrap();

    send(
        &mut client,
        vec![
            int(0),
            int(1),
            bin(vec![room; 32]),
            bin(vec![auth; 32]),
            text(id),
        ],
    )
    .await;

    client
}

/// Reads the next protocol message as its items.
async fn next(client: &mut Client) -> Vec<Value> {
    let message = tokio::time::timeout(Duration::from_secs(5), client.next())
        .await
        .expect("a message within 5 s")
        .expect("the socket is open")
        .expect("no socket error");
    let Message::Binary(bytes) = message else {
        panic!("expected a binary message, got {message:?}");
    };
    let Value::Array(items) = decode(&bytes).unwrap() else {
        panic!("expected an array");
    };

    items
}

#[tokio::test]
async fn two_peers_exchange_frames_and_see_each_other_leave() {
    let url = start(Config::default()).await;
    let mut alice = join(&url, 1, 7, "alice-alice-alice").await;

    assert_eq!(next(&mut alice).await, vec![int(0), Value::Array(vec![])]);

    let mut bob = join(&url, 1, 7, "bobbob-bobbob-bob").await;

    assert_eq!(
        next(&mut bob).await,
        vec![int(0), Value::Array(vec![text("alice-alice-alice")])]
    );
    assert_eq!(
        next(&mut alice).await,
        vec![int(1), text("bobbob-bobbob-bob")]
    );

    send(
        &mut alice,
        vec![
            int(1),
            text("bobbob-bobbob-bob"),
            int(0),
            bin(vec![1, 2, 3]),
        ],
    )
    .await;
    assert_eq!(
        next(&mut bob).await,
        vec![
            int(3),
            text("alice-alice-alice"),
            int(0),
            bin(vec![1, 2, 3])
        ]
    );

    // A room is its own universe: a peer in another room is unreachable.
    let mut stranger = join(&url, 2, 7, "stranger-stranger").await;

    assert_eq!(
        next(&mut stranger).await,
        vec![int(0), Value::Array(vec![])]
    );
    send(
        &mut alice,
        vec![int(1), text("stranger-stranger"), int(0), bin(vec![9])],
    )
    .await;
    send(
        &mut alice,
        vec![int(1), text("bobbob-bobbob-bob"), int(1), bin(vec![4])],
    )
    .await;
    assert_eq!(
        next(&mut bob).await,
        vec![int(3), text("alice-alice-alice"), int(1), bin(vec![4])],
        "the frame for the other room's peer never arrives and never blocks the next one"
    );

    bob.close(None).await.unwrap();
    assert_eq!(
        next(&mut alice).await,
        vec![int(2), text("bobbob-bobbob-bob")]
    );
}

#[tokio::test]
async fn a_wrong_auth_token_is_refused_and_a_garbage_first_message_closes() {
    let url = start(Config::default()).await;
    let mut alice = join(&url, 1, 7, "alice-alice-alice").await;

    drop(next(&mut alice).await);

    let mut mallory = join(&url, 1, 8, "mallory-mallory-m").await;

    assert_eq!(next(&mut mallory).await, vec![int(4), text("auth")]);

    let (mut rude, _) = connect_async(&url).await.unwrap();

    rude.send(Message::Binary(vec![0xc1].into())).await.unwrap();
    assert_eq!(next(&mut rude).await, vec![int(4), text("bad-join")]);
}

#[tokio::test]
async fn origins_can_be_pinned() {
    let url = start(Config {
        allowed_origins: vec!["https://botzin.example".to_owned()],
    })
    .await;
    let mut refused = url.as_str().into_client_request().unwrap();

    drop(
        refused
            .headers_mut()
            .insert("origin", "https://evil.example".parse().unwrap()),
    );
    assert!(connect_async(refused).await.is_err());

    let mut allowed = url.as_str().into_client_request().unwrap();

    drop(
        allowed
            .headers_mut()
            .insert("origin", "https://botzin.example".parse().unwrap()),
    );
    assert!(connect_async(allowed).await.is_ok());
}
