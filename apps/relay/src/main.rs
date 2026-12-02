//! The relay binary: `botzin-relay [--host ADDRESS] [--port PORT] [--origin ORIGIN]... [--wt-cert CHAIN.pem --wt-key KEY.pem]`.
//!
//! It prints one line, `listening ws://ADDRESS:PORT`, once it accepts connections, so a launcher that asked for port
//! 0 can read the port. TLS is the deployment's job (a reverse proxy or the platform), as the clients insist on
//! `wss://` for anything but loopback (INV-NET-003).

use std::{
    io::Write,
    net::{IpAddr, Ipv4Addr, SocketAddr},
    process::ExitCode,
};

use botzin_relay::server::{Config, bind, serve};

/// Port used when `--port` is omitted.
const DEFAULT_PORT: u16 = 8787;

/// What the command line asked for.
struct Options {
    /// Address to listen on.
    host: IpAddr,
    /// Port to listen on; 0 picks a free one.
    port: u16,
    /// PEM certificate chain for the optional UDP listener.
    cert: Option<String>,
    /// PEM private key for the UDP listener.
    key: Option<String>,
    /// Allowed `Origin` headers.
    origins: Vec<String>,
}

/// Parses the arguments; the error is the message to print.
fn parse(args: impl IntoIterator<Item = String>) -> Result<Options, String> {
    let mut options = Options {
        cert: None,
        key: None,
        host: IpAddr::V4(Ipv4Addr::LOCALHOST),
        origins: Vec::new(),
        port: DEFAULT_PORT,
    };
    let mut args = args.into_iter();

    while let Some(flag) = args.next() {
        let value = args.next().ok_or_else(|| format!("{flag} needs a value"))?;

        match flag.as_str() {
            "--wt-cert" => options.cert = Some(value),
            "--wt-key" => options.key = Some(value),
            "--host" => options.host = value.parse().map_err(|_| format!("bad --host {value}"))?,
            "--port" => options.port = value.parse().map_err(|_| format!("bad --port {value}"))?,
            "--origin" => options.origins.push(value),
            _ => return Err(format!("unknown option {flag}")),
        }
    }

    if options.cert.is_some() != options.key.is_some() {
        return Err("--wt-cert and --wt-key must be supplied together".to_owned());
    }
    Ok(options)
}

#[tokio::main]
async fn main() -> ExitCode {
    let options = match parse(std::env::args().skip(1)) {
        Ok(options) => options,
        Err(message) => {
            let _ = writeln!(
                std::io::stderr(),
                "{message}\nusage: botzin-relay [--host ADDRESS] [--port PORT] [--origin ORIGIN]... [--wt-cert CHAIN.pem --wt-key KEY.pem]"
            );

            return ExitCode::from(2);
        }
    };
    let address = SocketAddr::new(options.host, options.port);
    let (listener, local) = match bind(address).await {
        Ok(bound) => bound,
        Err(error) => {
            let _ = writeln!(std::io::stderr(), "cannot listen on {address}: {error}");

            return ExitCode::FAILURE;
        }
    };

    let config = Config {
        allowed_origins: options.origins,
    };
    if let (Some(cert), Some(key)) = (options.cert, options.key) {
        let endpoint = match botzin_relay::webtransport::bind(local, &cert, &key).await {
            Ok(endpoint) => endpoint,
            Err(error) => {
                let _ = writeln!(std::io::stderr(), "WebTransport on {local}: {error}");
                return ExitCode::FAILURE;
            }
        };
        let hub = std::sync::Arc::new(botzin_relay::hub::Hub::new());
        let _ = writeln!(
            std::io::stdout(),
            "listening ws://{local} and WebTransport UDP {local}"
        );
        tokio::join!(
            botzin_relay::server::serve_shared(listener, config.clone(), hub.clone(), 512),
            botzin_relay::webtransport::serve(endpoint, config, hub)
        );
        return ExitCode::SUCCESS;
    }
    let _ = writeln!(std::io::stdout(), "listening ws://{local}");
    let _ = std::io::stdout().flush();
    serve(listener, config).await;

    ExitCode::SUCCESS
}
