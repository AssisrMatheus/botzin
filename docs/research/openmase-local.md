# Local OpenMASE Setup for Proton v1.17

> **Status:** Built. Verified on 2026-11-24 against vendored `Botzin.OpenMASE` (`d28c7d8`) and Botzin!!! v1.17 under
> `GE-Proton10-34`.

This note documents how to run the vendored [`Botzin.OpenMASE`](openmase.md) server locally and connect the original
Botzin!!! v1.17 client under Proton as an optional launch mode, while keeping normal offline launches (`-mase none`) and
all files under `vendor/` untouched ([analysis safety rules](../architecture/reverse-engineering.md#safety)).

## How the v1.17 client selects MASE vs. offline mode

All server selection uses the original client's built-in CLI flags and config mechanism, with no binary or script
patches:

- `script:main.cs:161-177` parses `-mase <ip>` (or `-mase <ip>|<execrc>`). Passing `-mase none` sets `$OfflineMode = 1`
  (normal offline launch). Passing `-mase 127.0.0.1` sets `$MASEIP = "127.0.0.1"` with `$OfflineMode = 0`.
- `script:base/main.cs:132` sets `$pref::Master["0"] = "2:" @ $MASEIP @ ":28002"` (master/lobby server list, UDP).
- `script:base/mase.cs:101` connects `TCPClient` to `$MASEIP @ ":33600"` (MASE login, user boot, avatar, shop).
- `script:base/client/buddy.cs:57` connects `TCPBuddyClient` to `$MASEIP @ ":33650"` (buddy list and chat).
- `script:base/client/hb.cs:30` connects `HBUSTERTCPClient` to `"localhost:27999"` (HackBuster keepalive).
- `script:base/main.cs:254-264` parses `-prefs <path/script.cs>` to execute an optional preferences script (used here to
  pre-fill local test credentials without touching `base/prefs.cs`).

## Protocol & database detail observed on v1.17

- `script:base/mase.cs:295` sends `LoginRequest` as
  `char($LoginRequest) @ $EXECRC @ getStringMD5($Pref::Player::Pass) @ getStringMD5(strlwr($Pref::Player::Login)) @ %ClanTag`.
- Live capture (`work/openmase-local/evidence/openmase.log`) confirmed that v1.17 `getStringMD5()` produces **uppercase**
  32-character hexadecimal MD5 digests (for `"tester"`, `F5D1278E8109EDD94E1E4197E04873B9`).
- `vendor/Botzin.OpenMASE/src/authentication/login.go:16` queries `users` with `WHERE username_md5 = ?` and compares
  `password != packet.PasswordHash` case-sensitively. Seeded `users.username_md5` and `users.password_md5` values in
  `botzin.db` must therefore be uppercase hex.
- `vendor/Botzin.OpenMASE/src/.env.example` provides the matching v1.17 XTEA key (`ea818d6680d950355f25f0fef854373e`)
  and default ports (`MASE_PORT=33600`, `HB_PORT=27999`, `BUDDY_PORT=33650`, `SERVERLIST_PORT=28002`).

## Workspace layout (`work/openmase-local/`, git-ignored)

All build outputs, runtime state, working game copy, logs, and evidence live under `work/openmase-local/`, staged
reproducibly from a fresh checkout by `@botzin/openmase-local` ([`tooling/index.md`](../../tooling/index.md#openmase-local)):

| Path                                                   | Purpose                                                                         |
| ------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `work/openmase-local/bin/openmase` (`.exe` on Windows) | Go binary built from `vendor/Botzin.OpenMASE/src` (vendor tree untouched)       |
| `work/openmase-local/server/.env`                      | Copy of `vendor/Botzin.OpenMASE/src/.env.example`                               |
| `work/openmase-local/server/botzin.db`                 | SQLite DB with schema, 41 items from `sql/items.sql`, and seeded test users     |
| `work/openmase-local/game/`                            | Working copy of v1.17 `BOTZIN/` + `Install/patch_install/` (`botzin.patch.exe`) |
| `work/openmase-local/game/base/prefs-openmase.cs`      | Optional `-prefs` file pre-filling `tester` / `tester` and windowed 800x600     |
| `work/openmase-local/logs/openmase.log`                | Server stdout/stderr log                                                        |
| `work/openmase-local/server/openmase.pid`              | Recorded server PID                                                             |

## Reproducible commands (`@botzin/openmase-local`)

All staging, building, database seeding, server lifecycle and client launch steps are owned by the cross-platform Rust
tool `tooling/openmase-local` (`@botzin/openmase-local`, INV-STRUCTURE-006, INV-PLATFORM-005). It requires `go` and
`sqlite3` on `PATH` and reads only from `vendor/Botzin.OpenMASE/` and `vendor/Botzin!!!/` without modifying either
([analysis safety rules](../architecture/reverse-engineering.md#safety)). Every generated artifact stays under `work/` ([release asset staging](../specs/release/versions.md#static-release-staging)).

### 1. Stage runtime and build OpenMASE from a fresh checkout

```sh
# Idempotent: copies v1.17 + patch into work/openmase-local/game, writes base/prefs-openmase.cs,
# copies .env.example, initializes botzin.db (preserving existing data), and builds bin/openmase.
pnpm --filter @botzin/openmase-local start stage

# Read-only status of vendor inputs, staged artifacts, DB row counts and listening ports:
pnpm --filter @botzin/openmase-local start status
```

Individual steps are also available:

```sh
# Rebuild only the Go binary without modifying vendor/
pnpm --filter @botzin/openmase-local start build

# Initialize SQLite DB idempotently (pass --force only when you want to reset botzin.db)
pnpm --filter @botzin/openmase-local start init-db
```

### 2. Start and stop the local OpenMASE server

```sh
pnpm --filter @botzin/openmase-local start server start
pnpm --filter @botzin/openmase-local start server stop

# Foreground mode (useful on any OS or under an external supervisor):
pnpm --filter @botzin/openmase-local start server run
```

`server start` spawns `work/openmase-local/bin/openmase` (`.exe` on Windows) directly with `stdin=null` (so `readline`
exits cleanly without needing a TTY while listeners stay active), appends logs to `work/openmase-local/logs/openmase.log`,
records its PID in `work/openmase-local/server/openmase.pid`, and waits until TCP `33600`, `33650`, `27999` and UDP
`28002` are bound. The vendored server binds wildcard addresses; the client connects through loopback.

### 3. Launch Botzin!!! v1.17 (optional OpenMASE mode or preserved offline mode)

Client launching follows [analysis safety rules](../architecture/reverse-engineering.md#safety) and INV-PLATFORM-005:

- **Windows:** runs `work/openmase-local/game/botzin.patch.exe` directly.
- **Linux:** holds `work/.proton.lock` and runs under `umu-run` (Proton; discovers `PROTONPATH` from `--proton`,
  `$PROTONPATH`, or `$HOME/.steam/steam/compatibilitytools.d/GE-Proton*`).
- **macOS:** holds `work/.proton.lock` and runs under `wine`.

```sh
# Optional local OpenMASE launch (connects to 127.0.0.1; pre-fills tester/tester via -prefs base/prefs-openmase.cs)
pnpm --filter @botzin/openmase-local start launch --mode openmase --lang en-us

# Normal offline launch preserved (unchanged behavior: -mase none, no prefs override)
pnpm --filter @botzin/openmase-local start launch --mode offline --lang en-us

# Inspect the resolved platform command without launching a game window:
pnpm --filter @botzin/openmase-local start launch --mode openmase --dry-run
pnpm --filter @botzin/openmase-local start launch --mode offline --dry-run
```

### 4. Linux host scope (`botzin.slice`)

The Rust CLI stays portable and never calls `systemd-run` itself (INV-PLATFORM-005; `AGENTS.md` "Jobs"). On Linux hosts
configured with `botzin.slice`, wrap heavy invocations (`stage`, `build`, `server run`, `launch`) externally in the
host scope:

```sh
# Build / stage in the host slice
systemd-run --user --scope --collect -q --slice=botzin.slice \
  --unit=bz-openmase-stage -p RuntimeMaxSec=300 \
  pnpm --filter @botzin/openmase-local start stage

# Long-lived server as a transient user service in botzin.slice
systemd-run --user --collect -q --slice=botzin.slice \
  --unit=bz-openmase-server.service -p StandardInput=null \
  pnpm --filter @botzin/openmase-local start server run

# Proton client launch in the host slice (the CLI still holds work/.proton.lock)
systemd-run --user --scope --collect -q --slice=botzin.slice \
  --unit=bz-openmase-client -p RuntimeMaxSec=1800 \
  pnpm --filter @botzin/openmase-local start launch --mode openmase --lang en-us
```

## Verification evidence (2026-11-24)

1. **OpenMASE server (`work/openmase-local/evidence/openmase.log`):**
   - Bound all four listeners: MASE (`33600`), HB (`27999`), Buddy (`33650`), ServerList (`28002`).
   - Handled full v1.17 handshake for user `1` (`tester`): `Received Login Request`, `Received Login Answer`,
     `Received User Boot Request: 66 from User 1`, Buddy `Received Login Request`, `Received Boot Status: 66`,
     `Received Boot Buddy Request: 66`.
2. **v1.17 client in OpenMASE mode (`work/openmase-local/evidence/console-openmase.log`):**
   - `Mase IP set to 127.0.0.1`
   - `HB: Connected!`
   - `TCP - Connected!` -> `MASE: Login Ok!` -> `MASE: UserData Answer` -> `MASE: Attributes Load Success!` ->
     `MASE: Total Items: 5` -> `MASE: Initialize GUI Answer!`
   - `Connecting to BUDDY 127.0.0.1` -> `BUDDY - Connected!` -> `BUDDY: Login Ok!` -> `BUDDY: END OF STATUS LIST!` ->
     `BUDDY: END OF BUDDY LIST!` -> `BUDDY: Initialize GUI Answer!`
   - Visual proof (`work/openmase-local/evidence/openmase-03-main-menu.png`): authenticated `mainMenuGui` displaying
     `tester [1]`, `points 20`, `ranking 1/2`, `credits $ 500000/1000`, `200` stats, and the OpenMASE welcome broadcast.
3. **Normal offline launch preserved (`work/openmase-local/evidence/console-offline.log`, `offline-02-main-menu.png`):**
   - `Mase IP set to none`; clicking Login enters `mainMenuGui` offline (`Player [0]`, `$ 0/0`, no MASE/HB/Buddy
     connection attempts).
4. **Vendor integrity:**
   - `git -C vendor/Botzin.OpenMASE status --short` is clean (exit `0`, no changes or untracked files).
   - `vendor/Botzin!!!/` is untouched.
