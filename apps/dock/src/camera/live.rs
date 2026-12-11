//! The camera window's live video: pictures from `muelle_rtsp` through
//! Windows' own H.264 decoder (Media Foundation, on the graphics card when
//! it can), shown by the compositor like any other brush. Nothing is drawn
//! by the Dock per picture.
//!
//! The stream's worker thread fills a `Feed`; the decoder takes from it
//! when it is ready for the next picture. A decoder that falls behind
//! skips to the next key frame rather than showing ever older pictures.

use crate::gfx::Gfx;
use anyhow::Result;
use muelle_rtsp::AccessUnit;
use std::{
    collections::VecDeque,
    sync::{Arc, Mutex, PoisonError},
};
use windows::{
    Foundation::{TimeSpan, TypedEventHandler},
    Media::{
        Core::{
            MediaSource, MediaStreamSample, MediaStreamSource, MediaStreamSourceSampleRequest,
            MediaStreamSourceSampleRequestDeferral, MediaStreamSourceSampleRequestedEventArgs,
            MediaStreamSourceStartingEventArgs, VideoStreamDescriptor,
        },
        MediaProperties::VideoEncodingProperties,
        Playback::{MediaPlayer, MediaPlayerFailedEventArgs, MediaPlayerSurface},
    },
    Storage::Streams::DataWriter,
    UI::Composition::{CompositionStretch, CompositionSurfaceBrush},
    core::Ref,
};

/// Pictures waiting for the decoder; a second's worth at 30 a second.
const BACKLOG: usize = 30;

/// What the decoder's side tells the app, through `Signal`.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum News {
    /// The first picture went to the decoder.
    Playing,
    /// The decoder or the player gave up.
    Failed,
}

/// Tells the app something; called from Windows' media threads.
pub type Signal = Arc<dyn Fn(News) + Send + Sync>;

struct Waiting {
    units: VecDeque<AccessUnit>,
    request: Option<(
        MediaStreamSourceSampleRequest,
        MediaStreamSourceSampleRequestDeferral,
    )>,
    ended: bool,
    skip_to_key: bool,
    /// The stream's time of the first picture given, which shows at 0.
    origin: Option<u64>,
    playing: bool,
}

/// Pictures between the stream's worker and the decoder.
pub struct Feed {
    waiting: Mutex<Waiting>,
    signal: Signal,
}

impl Feed {
    pub fn new(signal: Signal) -> Arc<Self> {
        Arc::new(Self {
            waiting: Mutex::new(Waiting {
                units: VecDeque::new(),
                request: None,
                ended: false,
                skip_to_key: false,
                origin: None,
                playing: false,
            }),
            signal,
        })
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Waiting> {
        self.waiting.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// A picture from the stream. False once the feed has ended: the
    /// stream is no longer wanted.
    pub fn push(&self, unit: AccessUnit) -> bool {
        let mut waiting = self.lock();
        if waiting.ended {
            return false;
        }
        if waiting.skip_to_key && !unit.key {
            return true;
        }
        waiting.skip_to_key = false;
        if let Some((request, deferral)) = waiting.request.take() {
            let first = !waiting.playing;
            waiting.playing = true;
            let time = since(&mut waiting.origin, unit.time);
            // Given outside the lock: completing may ask for the next one.
            drop(waiting);
            self.give(&request, &deferral, &unit, time, first);
            return true;
        }
        if waiting.units.len() >= BACKLOG {
            // The decoder isn't keeping up: what waits is stale.
            waiting.units.clear();
            if !unit.key {
                waiting.skip_to_key = true;
                return true;
            }
        }
        waiting.units.push_back(unit);
        true
    }

    /// No more pictures: a request waiting gets none, which ends the
    /// stream for the decoder.
    pub fn end(&self) {
        let mut waiting = self.lock();
        waiting.ended = true;
        waiting.units.clear();
        let request = waiting.request.take();
        drop(waiting);
        if let Some((_, deferral)) = request {
            let _ = deferral.Complete();
        }
    }

    /// The decoder asks for the next picture.
    fn requested(
        &self,
        args: &MediaStreamSourceSampleRequestedEventArgs,
    ) -> windows::core::Result<()> {
        let request = args.Request()?;
        let mut waiting = self.lock();
        if waiting.ended {
            // No sample: the end of the stream.
            return Ok(());
        }
        if let Some(unit) = waiting.units.pop_front() {
            let first = !waiting.playing;
            waiting.playing = true;
            let time = since(&mut waiting.origin, unit.time);
            drop(waiting);
            sample(&unit, time).and_then(|sample| request.SetSample(&sample))?;
            if first {
                (self.signal)(News::Playing);
            }
            return Ok(());
        }
        // Answered when the next picture comes (`push`).
        let deferral = request.GetDeferral()?;
        waiting.request = Some((request, deferral));
        Ok(())
    }

    fn give(
        &self,
        request: &MediaStreamSourceSampleRequest,
        deferral: &MediaStreamSourceSampleRequestDeferral,
        unit: &AccessUnit,
        time: u64,
        first: bool,
    ) {
        let given = sample(unit, time).and_then(|sample| request.SetSample(&sample));
        let _ = deferral.Complete();
        match given {
            Ok(()) if first => (self.signal)(News::Playing),
            Ok(()) => {}
            Err(error) => {
                muelle_shell::log::line(&format!("vídeo de la cámara: {error}"));
                (self.signal)(News::Failed);
            }
        }
    }
}

/// `time` from the first picture given, which shows at 0.
fn since(origin: &mut Option<u64>, time: u64) -> u64 {
    let origin = *origin.get_or_insert(time);
    time.saturating_sub(origin)
}

fn sample(unit: &AccessUnit, time: u64) -> windows::core::Result<MediaStreamSample> {
    let writer = DataWriter::new()?;
    writer.WriteBytes(&unit.data)?;
    let sample = MediaStreamSample::CreateFromBuffer(
        &writer.DetachBuffer()?,
        TimeSpan {
            Duration: i64::try_from(time).unwrap_or(i64::MAX),
        },
    )?;
    sample.SetKeyFrame(unit.key)?;
    Ok(sample)
}

/// The decoder and player for one stream, and the brush that shows it.
pub struct Player {
    player: MediaPlayer,
    /// Kept while shown: the compositor's picture of the player.
    surface: MediaPlayerSurface,
    source: MediaStreamSource,
    feed: Arc<Feed>,
    pub brush: CompositionSurfaceBrush,
}

impl Player {
    /// Plays what `feed` gets, a stream `width` by `height`.
    pub fn new(gfx: &Gfx, feed: Arc<Feed>, width: u32, height: u32) -> Result<Self> {
        let properties = VideoEncodingProperties::CreateH264()?;
        properties.SetWidth(width)?;
        properties.SetHeight(height)?;
        let source =
            MediaStreamSource::CreateFromDescriptor(&VideoStreamDescriptor::Create(&properties)?)?;
        source.SetCanSeek(false)?;
        // Shown as it comes, not buffered first.
        source.SetBufferTime(TimeSpan::default())?;
        source.SetIsLive(true)?;
        let fed = feed.clone();
        source.SampleRequested(&TypedEventHandler::new(
            move |_, args: Ref<MediaStreamSourceSampleRequestedEventArgs>| match args.as_ref() {
                Some(args) => fed.requested(args),
                None => Ok(()),
            },
        ))?;
        source.Starting(&TypedEventHandler::new(
            move |_, args: Ref<MediaStreamSourceStartingEventArgs>| {
                if let Some(args) = args.as_ref() {
                    args.Request()?
                        .SetActualStartPosition(TimeSpan::default())?;
                }
                Ok(())
            },
        ))?;
        let player = MediaPlayer::new()?;
        player.SetRealTimePlayback(true)?;
        player.SetIsMuted(true)?;
        player.SetAutoPlay(true)?;
        // Not in Windows' media controls: the Play/Pause key and the media
        // flyout stay with the user's music.
        player.CommandManager()?.SetIsEnabled(false)?;
        let signal = feed.signal.clone();
        player.MediaFailed(&TypedEventHandler::new(
            move |_, args: Ref<MediaPlayerFailedEventArgs>| {
                if let Some(args) = args.as_ref() {
                    muelle_shell::log::line(&format!(
                        "vídeo de la cámara: el reproductor falló ({:?}, {})",
                        args.Error().ok(),
                        args.ExtendedErrorCode()
                            .map(|code| code.0)
                            .unwrap_or_default()
                    ));
                }
                signal(News::Failed);
                Ok(())
            },
        ))?;
        player.SetSource(&MediaSource::CreateFromMediaStreamSource(&source)?)?;
        let surface = player.GetSurface(&gfx.compositor)?;
        let brush = gfx
            .compositor
            .CreateSurfaceBrushWithSurface(&surface.CompositionSurface()?)?;
        brush.SetStretch(CompositionStretch::UniformToFill)?;
        brush.SetHorizontalAlignmentRatio(0.5)?;
        brush.SetVerticalAlignmentRatio(0.5)?;
        player.Play()?;
        Ok(Self {
            player,
            surface,
            source,
            feed,
            brush,
        })
    }
}

impl Drop for Player {
    fn drop(&mut self) {
        // The decoder's waiting request ends first, so closing never waits
        // on it.
        self.feed.end();
        let _ = self.player.Pause();
        let _ = self
            .player
            .SetSource(None::<&windows::Media::Playback::IMediaPlaybackSource>);
        // The brush itself goes with its last holder: the window may still
        // show it for a moment, and closing it under the window would fail
        // the window's drawing.
        let _ = self.surface.Close();
        let _ = self.player.Close();
        let _ = &self.source;
    }
}
