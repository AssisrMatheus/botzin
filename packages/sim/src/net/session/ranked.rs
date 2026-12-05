//! The ranked-recovery side of the rollback session (T-555, `docs/research/replay-format.md#ranked-recovery-t-555`): the local seat's
//! input-prefix receipt signer, and the cut of a lost seat at the newest receipt the recorder holds for it, so the
//! inputs the session keeps for that seat are exactly the ones it signed.

use super::{Env, NetError, NetSession, Presence};
use crate::net::recovery::{EpochSigner, Receipt, ReceiptError};

/// The setup error of a recorder that refused to close a seat's epoch.
const fn close_error(error: ReceiptError) -> NetError {
    match error {
        ReceiptError::UnknownSeat => NetError::Setup("the lost seat is not a signing seat"),
        ReceiptError::NoEpoch | ReceiptError::Forged => {
            NetError::Setup("the lost seat has no open signing epoch")
        }
    }
}

impl NetSession {
    /// Arms the local seat's receipt signer for signing epoch `epoch` under `match_id`, with the seat's `secret` for
    /// that epoch, and returns the epoch's first tick. Epoch 0 starts at tick 1: arm it before the first stamp (the
    /// stamps already made are digested when the session still holds them all). A later epoch starts at the next
    /// tick this page stamps: arm it on a page rebuilt from a hand-over, right after the hand-over is merged and
    /// before the own tail is restored or the next step runs, so it signs only inputs this page stamps itself.
    ///
    /// # Errors
    ///
    /// [`NetError::Setup`] for an observer, or an epoch 0 whose first stamps are already gone.
    // INV-NET-007
    pub fn begin_epoch(
        &mut self,
        secret: &[u8; 32],
        match_id: [u8; 32],
        epoch: u32,
    ) -> Result<u32, NetError> {
        if self.is_observer() {
            return Err(NetError::Setup("an observer has no seat to sign for"));
        }
        let start = if epoch == 0 {
            1
        } else {
            self.stamped_through + 1
        };
        let mut signer = EpochSigner::new(secret, match_id, self.local, epoch, start);

        if epoch == 0 {
            for tick in 1..=self.stamped_through {
                let Some(input) = self.local_inputs.get(tick) else {
                    return Err(NetError::Setup(
                        "the receipts must start before the first stamps are acknowledged",
                    ));
                };

                signer.absorb(tick, input);
            }
        }
        // A page that records (it imported a survivor's proof) checks its own receipts too: they close its own
        // epochs in the replay it may report. A later epoch's key is the one this page signs with.
        if epoch != 0
            && let Some(recorder) = self.recorder.as_mut()
        {
            let _ = recorder.set_epoch_key(self.local, epoch, signer.public_key());
        }
        self.receipts = Some(signer);
        Ok(start)
    }

    /// The local seat's receipt at `tick` (0: the newest stamped tick), when the signer is armed, not poisoned, and the
    /// tick is in its epoch and still in its ring. A recording page also keeps it in its own recorder.
    pub fn sign_receipt(&mut self, tick: u32) -> Option<Receipt> {
        let receipt = self.receipts.as_mut()?.sign(tick)?;
        let local = self.local;

        // The page's own recorder keeps its own receipts like any seat's, checked against what it confirms: after a
        // recorder migration this page may be the one that reports its own return.
        if let Some(recorder) = self.recorder.as_mut() {
            let _ = recorder.add_receipt(local, receipt);
        }
        Some(receipt)
    }

    /// The local seat's receipt signer, when armed.
    #[must_use]
    pub const fn receipt_signer(&self) -> Option<&EpochSigner> {
        self.receipts.as_ref()
    }

    /// The client ids in simulation input order (ascending): the clients the match id is computed over.
    #[must_use]
    pub fn clients(&self) -> &[u8] {
        &self.order
    }

    /// The newest tick this page stamped for its own seat.
    #[must_use]
    pub const fn stamped_through(&self) -> u32 {
        self.stamped_through
    }

    /// Cuts live seat `id` at `boundary` (`confirmed <= boundary <= contiguous`): its inputs through `boundary` stay,
    /// every later one is neutral until a hand-over or its expiry, and the ticks simulated with dropped inputs run
    /// again. [`Self::departed`] is this cut at the seat's contiguous tick.
    ///
    /// # Errors
    ///
    /// [`NetError::Setup`] for an unknown or absent seat or a boundary outside the range; [`NetError::Sim`] when the
    /// re-simulation fails.
    pub fn lose_peer_at(&mut self, env: &Env<'_>, id: u8, boundary: u32) -> Result<(), NetError> {
        self.check_cut(id, boundary)?;
        let peer = self.peer_mut(id)?;

        peer.inputs.retain_through(boundary);
        peer.commands.retain(|(tick, _)| *tick <= boundary);
        peer.contiguous = boundary;
        peer.presence = Presence::Dropped(None);
        self.controller.drop_peer(id);
        self.reconcile(env)?;
        self.advance_confirmed();
        Ok(())
    }

    /// Whether live seat `id` may be cut at `boundary`.
    fn check_cut(&mut self, id: u8, boundary: u32) -> Result<(), NetError> {
        let confirmed = self.confirmed;
        let peer = self.peer_mut(id)?;

        if peer.presence != Presence::Here {
            return Err(NetError::Setup("the seat is not live"));
        }
        if boundary < confirmed || boundary > peer.contiguous {
            return Err(NetError::Setup(
                "a cut must keep every confirmed input and only received ones",
            ));
        }
        Ok(())
    }

    /// The ranked loss of live seat `id` (T-555): cuts it at the newest receipt of its open signing epoch the recorder
    /// holds inside `confirmed ..= contiguous`, closes that epoch there, and returns the cut tick `B` (the seat is
    /// absent from `B + 1`). Without such a receipt it is cut at its contiguous tick like [`Self::departed`], its epoch
    /// closes without a receipt, and `None` says its evidence is incomplete.
    ///
    /// # Errors
    ///
    /// [`NetError::Setup`] for an unknown or absent seat; [`NetError::Sim`] when the re-simulation fails.
    // spec: docs/specs/networking/match-validator.md#absence-and-recovery
    // INV-NET-007
    pub fn lose_ranked_peer(&mut self, env: &Env<'_>, id: u8) -> Result<Option<u32>, NetError> {
        let confirmed = self.confirmed;
        let contiguous = self.peer_contiguous(id).max(confirmed);
        let boundary = self
            .recorder
            .as_ref()
            .and_then(|recorder| recorder.receipt_boundary(id, confirmed, contiguous));
        let cut = boundary.unwrap_or(contiguous);

        self.check_cut(id, cut)?;
        // The epoch closes before the cut confirms any neutral tick, so none of them is digested into it.
        if let Some(recorder) = self.recorder.as_mut() {
            match recorder.close_epoch(id, cut) {
                Ok(()) => {}
                Err(_) if boundary.is_none() => {}
                Err(error) => return Err(close_error(error)),
            }
        }
        self.lose_peer_at(env, id, cut)?;
        Ok(boundary)
    }
}
