//! The adaptive input-delay controller of ADR 0010: delay is zero while every link is healthy, rises by one
//! tick at a time inside `0..=D_MAX` when latency or loss grows, and falls back slowly.
//!
//! It reads a monotonic clock that the caller passes in (`now_ms`); the simulation never sees it, because the
//! controller's only effect is which tick a local input is stamped for. Its state is plain data
//! (INV-DATA-001). The constants are the ADR's and live here, in one place.

use std::collections::{BTreeMap, VecDeque};

use super::message::{Echo, NetMessage};

/// Largest delay, in ticks (96 ms at 32 ms).
pub const D_MAX: u8 = 3;
/// Ticks of one-way latency that rollback absorbs before any delay is used (`P`).
pub const PREDICTION_BUDGET: u32 = 2;
/// The rollback window in saved states (`W`, ADR 0006).
pub const WINDOW: u32 = 8;
/// A rollback this deep or deeper counts as "deep" (`W - 2`).
pub const DEEP_ROLLBACK: u32 = WINDOW - 2;
/// The controller evaluates every this many ticks (512 ms at 32 ms).
pub const EVALUATE_EVERY: u32 = 16;
/// At most one delay change per this many ticks.
pub const CHANGE_SPACING: u32 = 32;
/// Consecutive evaluations that must ask for a rise before it happens.
const RISE_AFTER: u32 = 2;
/// Consecutive evaluations that must allow a fall before it happens (about 5 s).
const FALL_AFTER: u32 = 10;
/// Round-trip and loss samples older than this are dropped (ms).
const SIGNAL_WINDOW_MS: u32 = 2_000;
/// Half a tick, the hysteresis added to the fall estimate (ms, for a 32 ms tick).
const HYSTERESIS_MS: f64 = 16.0;
/// Loss that raises the rise target by one tick.
const RISE_LOSS: f64 = 0.05;
/// Loss that raises the fall target by one tick.
const FALL_LOSS: f64 = 0.02;
/// RFC 3550 jitter gain.
const JITTER_GAIN: f64 = 1.0 / 16.0;
/// Jitter margin in the latency estimate.
const JITTER_FACTOR: f64 = 2.0;

/// The newest targets a remote peer advertised, by its message sequence number.
#[derive(Clone, Copy, Debug)]
struct Advert {
    /// Sequence number of the message that carried it.
    seq: u32,
    /// The remote's `rise` target.
    rise: u8,
    /// The remote's `fall` target.
    fall: u8,
}

/// What one link has told us.
#[derive(Clone, Debug, Default)]
struct Link {
    /// `(arrival ms, round trip ms)` of recent samples.
    rtt: VecDeque<(u32, u32)>,
    /// The round trips of [`Link::rtt`], ascending: kept sorted as samples come and go, so the median is read without
    /// sorting a copy (T-305).
    sorted_rtt: Vec<u32>,
    /// RFC 3550 interarrival jitter on the one-way transit, ms.
    jitter: f64,
    /// The previous transit `arrival - sent`, for the jitter step.
    last_transit: Option<i64>,
    /// `(arrival ms, seq)` of recent messages, for the loss estimate.
    arrivals: VecDeque<(u32, u32)>,
    /// The newest advertised targets.
    advert: Option<Advert>,
    /// `(sent, arrival)` of the newest message received, echoed back in the next one.
    newest: Option<(u32, u32, u32)>,
}

impl Link {
    /// Records one received message.
    fn record(&mut self, now: u32, message: &NetMessage) {
        if let Some(echo) = message.echo {
            let rtt = now.saturating_sub(echo.sent).saturating_sub(echo.hold);

            self.rtt.push_back((now, rtt));
            let at = self.sorted_rtt.partition_point(|sample| *sample < rtt);

            self.sorted_rtt.insert(at, rtt);
        }
        let transit = i64::from(now) - i64::from(message.sent);

        if let Some(last) = self.last_transit {
            let step = f64::from(i32::try_from((transit - last).abs()).unwrap_or(i32::MAX));

            self.jitter += (step - self.jitter) * JITTER_GAIN;
        }
        self.last_transit = Some(transit);
        self.arrivals.push_back((now, message.seq));
        if self.advert.is_none_or(|advert| message.seq >= advert.seq) {
            self.advert = Some(Advert {
                seq: message.seq,
                rise: message.rise,
                fall: message.fall,
            });
        }
        if self.newest.is_none_or(|(_, _, seq)| message.seq >= seq) {
            self.newest = Some((message.sent, now, message.seq));
        }
        self.trim(now);
    }

    /// Drops samples older than the signal window.
    fn trim(&mut self, now: u32) {
        let floor = now.saturating_sub(SIGNAL_WINDOW_MS);

        while let Some((_, rtt)) = self.rtt.front().copied().filter(|(at, _)| *at < floor) {
            let _ = self.rtt.pop_front();
            if let Ok(at) = self.sorted_rtt.binary_search(&rtt) {
                let _ = self.sorted_rtt.remove(at);
            }
        }
        while self.arrivals.front().is_some_and(|(at, _)| *at < floor) {
            let _ = self.arrivals.pop_front();
        }
    }

    /// Median round trip of the window, ms, when there is a sample.
    fn median_rtt(&self) -> Option<f64> {
        let samples = &self.sorted_rtt;
        let middle = samples.len() / 2;

        if samples.is_empty() {
            return None;
        }
        let high = samples.get(middle).copied()?;

        if samples.len() % 2 == 1 {
            Some(f64::from(high))
        } else {
            let low = samples.get(middle.saturating_sub(1)).copied()?;

            Some(f64::from(low + high) / 2.0)
        }
    }

    /// Fraction of messages lost over the window: `1 - received / (max seq - min seq + 1)`.
    fn loss(&self) -> f64 {
        let (Some(min), Some(max)) = (
            self.arrivals.iter().map(|(_, seq)| *seq).min(),
            self.arrivals.iter().map(|(_, seq)| *seq).max(),
        ) else {
            return 0.0;
        };
        let span = f64::from(max - min) + 1.0;
        let received = f64::from(u32::try_from(self.arrivals.len()).unwrap_or(u32::MAX));

        (1.0 - received / span).max(0.0)
    }
}

/// The two targets one link implies.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Targets {
    /// The delay at which the link asks for a rise.
    pub rise: u8,
    /// The delay below which the link allows a fall.
    pub fall: u8,
}

/// The controller. One per session.
#[derive(Clone, Debug)]
pub struct DelayController {
    /// Milliseconds per tick of the content.
    tick_ms: u32,
    /// The current delay, in ticks.
    delay: u8,
    /// Per remote client.
    links: BTreeMap<u8, Link>,
    /// A stall happened since the previous evaluation.
    stalled: bool,
    /// A deep rollback happened since the previous evaluation.
    deep: bool,
    /// Consecutive evaluations that asked for a rise.
    rise_count: u32,
    /// Consecutive evaluations that allowed a fall.
    fall_count: u32,
    /// The tick of the last change, for the spacing rule.
    last_change: Option<u32>,
    /// The tick of the last evaluation.
    last_evaluated: u32,
}

impl DelayController {
    /// A controller at delay 0 for a tick of `tick_ms` milliseconds.
    #[must_use]
    pub fn new(tick_ms: u32) -> Self {
        Self {
            tick_ms: tick_ms.max(1),
            delay: 0,
            links: BTreeMap::new(),
            stalled: false,
            deep: false,
            rise_count: 0,
            fall_count: 0,
            last_change: None,
            last_evaluated: 0,
        }
    }

    /// The current delay, in ticks.
    #[must_use]
    pub const fn delay(&self) -> u8 {
        self.delay
    }

    /// Pins the delay (tests only: ADR 0010 allows it through the session's test harness, never through match
    /// configuration).
    #[cfg(test)]
    pub(crate) const fn pin(&mut self, delay: u8) {
        self.delay = delay;
    }

    /// Records a message from `peer`.
    pub fn on_message(&mut self, peer: u8, now: u32, message: &NetMessage) {
        self.links.entry(peer).or_default().record(now, message);
    }

    /// What to echo to `peer` in the next message.
    #[must_use]
    pub fn echo_for(&self, peer: u8, now: u32) -> Option<Echo> {
        self.links
            .get(&peer)?
            .newest
            .map(|(sent, arrived, _)| Echo {
                sent,
                hold: now.saturating_sub(arrived),
            })
    }

    /// The session could not advance because the window was full.
    pub const fn note_stall(&mut self) {
        self.stalled = true;
    }

    /// A rollback re-simulated `depth` ticks.
    pub const fn note_rollback(&mut self, depth: u32) {
        if depth >= DEEP_ROLLBACK {
            self.deep = true;
        }
    }

    /// Drops a departed peer's signals and advertised targets.
    pub fn drop_peer(&mut self, peer: u8) {
        let _ = self.links.remove(&peer);
    }

    /// Converts milliseconds to whole ticks, rounding up.
    fn ticks(&self, ms: f64) -> u32 {
        let ticks = (ms / f64::from(self.tick_ms)).ceil().max(0.0);

        // The cast is exact: the value is a small non-negative integer after `ceil`.
        #[expect(
            clippy::cast_possible_truncation,
            clippy::cast_sign_loss,
            reason = "the value is a non-negative whole number far below u32::MAX"
        )]
        let whole = ticks.min(f64::from(u32::MAX)) as u32;

        whole
    }

    /// The targets one link implies at `now` (`None` without a round-trip sample: nothing is known yet).
    fn link_targets(&self, link: &Link) -> Option<Targets> {
        let estimate = link.median_rtt()? / 2.0 + JITTER_FACTOR * link.jitter;
        let clamp =
            |ticks: u32| -> u8 { u8::try_from(ticks.min(u32::from(D_MAX))).unwrap_or(D_MAX) };
        let rise = self.ticks(estimate) + u32::from(link.loss() >= RISE_LOSS);
        let fall = self.ticks(estimate + HYSTERESIS_MS) + u32::from(link.loss() >= FALL_LOSS);

        Some(Targets {
            rise: clamp(rise.saturating_sub(PREDICTION_BUDGET)),
            fall: clamp(fall.saturating_sub(PREDICTION_BUDGET)),
        })
    }

    /// This peer's own targets over every link: the maximum, as GGPO takes the largest recommendation.
    #[must_use]
    pub fn own_targets(&self) -> Targets {
        self.links
            .values()
            .filter_map(|link| self.link_targets(link))
            .fold(Targets { rise: 0, fall: 0 }, |best, next| Targets {
                rise: best.rise.max(next.rise),
                fall: best.fall.max(next.fall),
            })
    }

    /// Own targets combined with every remote's advertised ones (`rise*`, `fall*`).
    fn combined(&self) -> Targets {
        self.links.values().filter_map(|link| link.advert).fold(
            self.own_targets(),
            |best, advert| Targets {
                rise: best.rise.max(advert.rise),
                fall: best.fall.max(advert.fall),
            },
        )
    }

    /// Whether `tick` is at or past the next evaluation.
    #[must_use]
    pub const fn due(&self, tick: u32) -> bool {
        tick >= self.last_evaluated + EVALUATE_EVERY
    }

    /// Evaluates the rise and fall rules at `tick` (call when [`Self::due`]); updates the delay by at most one.
    pub fn evaluate(&mut self, now: u32, tick: u32) {
        self.last_evaluated = tick - tick % EVALUATE_EVERY;
        for link in self.links.values_mut() {
            link.trim(now);
        }
        let targets = self.combined();
        // Pressure counts only on a link that is not healthy (`fall* >= 1`): on a healthy link a stall means a
        // peer stopped running, which delay cannot fix.
        let unhealthy = targets.fall >= 1;
        let pressure = (self.stalled || self.deep) && unhealthy;
        let stall_pressure = self.stalled && unhealthy;

        self.stalled = false;
        self.deep = false;
        if targets.rise > self.delay || pressure {
            self.rise_count += 1;
        } else {
            self.rise_count = 0;
        }
        if targets.fall < self.delay && !pressure {
            self.fall_count += 1;
        } else {
            self.fall_count = 0;
        }
        let spaced = self
            .last_change
            .is_none_or(|change| tick.saturating_sub(change) >= CHANGE_SPACING);

        if !spaced {
            return;
        }
        if self.delay < D_MAX && (self.rise_count >= RISE_AFTER || stall_pressure) {
            self.delay += 1;
            self.changed(tick);
        } else if self.delay > 0 && self.fall_count >= FALL_AFTER {
            self.delay -= 1;
            self.changed(tick);
        }
    }

    /// Bookkeeping after a change.
    const fn changed(&mut self, tick: u32) {
        self.last_change = Some(tick);
        self.rise_count = 0;
        self.fall_count = 0;
    }
}
