//! Bounded application-to-audio command delivery for a prepared transport.
use crate::transport::{PlaybackStatus, Transport, TransportError};
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::Arc;

const IDLE: u8 = 0;
const PLAY: u8 = 1;
const PAUSE: u8 = 2;
const STOP: u8 = 3;
const APPLIED: u8 = 4;
const RESTART_REQUIRED: u8 = 5;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PlaybackCommand {
    Play,
    Pause,
    Stop,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PlaybackAck {
    Applied,
    RestartRequired,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Busy;

/// Single application owner. One request may be outstanding until its
/// acknowledgement is collected. No implicit overwrite, wait or retry.
/// Retain both endpoints until the audio callback has been stopped.
pub struct PlaybackController {
    mailbox: Arc<AtomicU8>,
}

/// Exclusive audio owner. Owns the prepared DSP transport and applies at
/// most one pending command per call, before generating any samples.
/// Move into the audio callback after preparation; retire off the callback.
pub struct PlaybackRenderer {
    mailbox: Arc<AtomicU8>,
    transport: Transport,
}

/// Allocate shared mailbox storage on the application thread, then transfer
/// the renderer to the audio owner. No clones of either endpoint are exposed.
/// Restart and teardown require a stopped callback and fresh preparation.
/// Acknowledgements describe command acceptance, not audible device position.
pub fn channel(transport: Transport) -> (PlaybackController, PlaybackRenderer) {
    let mailbox = Arc::new(AtomicU8::new(IDLE));
    (
        PlaybackController {
            mailbox: Arc::clone(&mailbox),
        },
        PlaybackRenderer { mailbox, transport },
    )
}

impl PlaybackController {
    /// Publish only into an idle mailbox. Busy means the caller must collect
    /// the previous acknowledgement and explicitly retry; no command is lost.
    pub fn submit(&mut self, command: PlaybackCommand) -> Result<(), Busy> {
        if self.mailbox.load(Ordering::Acquire) != IDLE {
            return Err(Busy);
        }
        let value = match command {
            PlaybackCommand::Play => PLAY,
            PlaybackCommand::Pause => PAUSE,
            PlaybackCommand::Stop => STOP,
        };
        self.mailbox.store(value, Ordering::Release);
        Ok(())
    }

    /// Nonblocking acknowledgement. Consume once to release the mailbox.
    /// None means no acknowledgement is ready; not a successful command.
    pub fn poll_ack(&mut self) -> Option<PlaybackAck> {
        let ack = match self.mailbox.load(Ordering::Acquire) {
            APPLIED => PlaybackAck::Applied,
            RESTART_REQUIRED => PlaybackAck::RestartRequired,
            _ => return None,
        };
        self.mailbox.store(IDLE, Ordering::Release);
        Some(ack)
    }
}

impl PlaybackRenderer {
    /// Audio-owner snapshot; callers must not access the renderer concurrently.
    pub fn status(&self) -> PlaybackStatus {
        self.transport.status()
    }

    /// Check the entire block before consuming a request. Apply one command
    /// at the next valid render boundary, even for an empty block, then render
    /// using the existing timeline. No heap operations, locks, spinning, IO,
    /// graph rebuild or string lookup. The controller may collect the ack
    /// while this block renders; a subsequent command waits for the next call.
    pub fn render(&mut self, output: &mut [f32]) -> Result<usize, TransportError> {
        if output.len() > self.transport.max_block_frames() {
            return Err(TransportError::BlockTooLarge);
        }
        let ack = match self.mailbox.load(Ordering::Acquire) {
            PLAY => Some(if self.transport.play().is_ok() {
                APPLIED
            } else {
                RESTART_REQUIRED
            }),
            PAUSE => {
                self.transport.pause();
                Some(APPLIED)
            }
            STOP => {
                self.transport.stop();
                Some(APPLIED)
            }
            _ => None,
        };
        if let Some(ack) = ack {
            self.mailbox.store(ack, Ordering::Release);
        }
        self.transport.render(output)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dsp::Engine;
    use crate::graph::Patch;
    use crate::timeline::Timeline;
    use crate::transport::PlaybackState;

    fn prepared() -> Transport {
        let engine = Engine::prepare(&Patch::default(), 48000.0, 4).unwrap();
        let timeline = Timeline::prepare(engine, &[]).unwrap();
        Transport::new(timeline, 12).unwrap()
    }

    #[test]
    fn bounded_command_delivery_and_acknowledgement() {
        let (mut control, mut audio) = channel(prepared());
        let mut block = [42.0; 4];
        assert_eq!(control.poll_ack(), None);
        control.submit(PlaybackCommand::Play).unwrap();
        assert_eq!(control.submit(PlaybackCommand::Pause), Err(Busy));
        assert_eq!(control.poll_ack(), None);
        let mut oversized = [42.0; 5];
        assert_eq!(
            audio.render(&mut oversized),
            Err(TransportError::BlockTooLarge)
        );
        assert_eq!(oversized, [42.0; 5]);
        assert_eq!(audio.status().state, PlaybackState::Ready);
        assert_eq!(control.poll_ack(), None);
        assert_eq!(audio.render(&mut block), Ok(4));
        assert_eq!(control.submit(PlaybackCommand::Pause), Err(Busy));
        assert_eq!(control.poll_ack(), Some(PlaybackAck::Applied));
        assert_eq!(control.poll_ack(), None);
        control.submit(PlaybackCommand::Pause).unwrap();
        assert_eq!(audio.render(&mut block), Ok(0));
        assert_eq!(block, [0.0; 4]);
        assert_eq!(audio.status().frame, 4);
        assert_eq!(control.poll_ack(), Some(PlaybackAck::Applied));
        control.submit(PlaybackCommand::Play).unwrap();
        assert_eq!(audio.render(&mut block), Ok(4));
        assert_eq!(audio.status().frame, 8);
        assert_eq!(control.poll_ack(), Some(PlaybackAck::Applied));
        control.submit(PlaybackCommand::Stop).unwrap();
        assert_eq!(audio.render(&mut block), Ok(0));
        assert_eq!(control.poll_ack(), Some(PlaybackAck::Applied));
        control.submit(PlaybackCommand::Play).unwrap();
        assert_eq!(audio.render(&mut block), Ok(0));
        assert_eq!(control.poll_ack(), Some(PlaybackAck::RestartRequired));
        assert_eq!(audio.status().state, PlaybackState::Stopped);
    }

    #[test]
    fn endpoints_transfer_across_threads_without_sharing_transport() {
        let (mut control, mut audio) = channel(prepared());
        control.submit(PlaybackCommand::Play).unwrap();
        let (mut audio, first) = std::thread::spawn(move || {
            let advanced = audio.render(&mut [0.0; 4]).unwrap();
            (audio, advanced)
        })
        .join()
        .unwrap();
        assert_eq!(first, 4);
        assert_eq!(control.poll_ack(), Some(PlaybackAck::Applied));
        control.submit(PlaybackCommand::Pause).unwrap();
        let audio = std::thread::spawn(move || {
            assert_eq!(audio.render(&mut [0.0; 4]), Ok(0));
            audio
        })
        .join()
        .unwrap();
        assert_eq!(audio.status().frame, 4);
        assert_eq!(control.poll_ack(), Some(PlaybackAck::Applied));
    }
}
