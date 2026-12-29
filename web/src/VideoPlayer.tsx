import { rememberPosition } from "./offline-progress";
import { languageCode } from "./caption-tools";
import { Captions } from "./Captions";
import type Hls from "hls.js";
import type { MediaPlayerClass, Representation } from "dashjs";
import { ArrowLeft, Captions as CaptionsIcon, Maximize2, Pause, PictureInPicture2, Play, RotateCcw, RotateCw, SkipForward, Volume2, VolumeX, Loader2 } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useRef, useState } from "react";
import { animeKey, api } from "./api";
import { episodeLabel } from "./episode-label";
import type { PlayerContext } from "./types";

type QualityLevel = { index: number; label: string; id?: string };

export function VideoPlayer({ context, onClose, onSwitch, onNext, pending, language }: {
  context: PlayerContext;
  onClose: () => void;
  onSwitch: (position: number) => Promise<void>;
  onNext?: () => Promise<void>;
  pending: string | null;
  language: "english" | "vietnamese";
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const dashRef = useRef<MediaPlayerClass | null>(null);
  const qualityRef = useRef("auto");
  const savingAtRef = useRef(0);
  const controlsTimerRef = useRef<number | null>(null);
  const skipFeedbackTimerRef = useRef<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [quality, setQuality] = useState("auto");
  const [levels, setLevels] = useState<QualityLevel[]>([]);
  const [showControls, setShowControls] = useState(true);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(context.startTime);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [skipFeedback, setSkipFeedback] = useState<{ amount: number; id: number } | null>(null);
  const streamIsHls = context.playback.streamKind === "hls" || context.playback.originalUrl.toLowerCase().includes(".m3u8");
  const streamIsDash = context.playback.streamKind === "dash" || context.playback.originalUrl.toLowerCase().includes(".mpd");
  const subtitleTracks = context.playback.subtitles.filter((item) => item.url);
  const preferred = subtitleTracks.findIndex((track) => languageCode(track.language) === (language === "vietnamese" ? "vi" : "en"));
  const initialTrack = preferred >= 0 ? preferred : subtitleTracks.length ? 0 : -1;
  const [ccOpen,setCcOpen]=useState(false);
  const [mpvBusy, setMpvBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const resume = useRef(context.startTime);
  const [buffering, setBuffering] = useState(true);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let disposed = false;
    setBuffering(true);
    let deadline: number;
    function waiting() {
      setBuffering(true);
      window.clearTimeout(deadline);
      deadline = window.setTimeout(() => {
        if (!disposed) setError("Playback stalled. Retry or switch source.");
      }, 20000);
    }
    function ready() {
      window.clearTimeout(deadline);
      setBuffering(false);
      setError(null);
    }
    waiting();
    video.addEventListener("waiting", waiting);
    video.addEventListener("playing", ready);
    video.addEventListener("canplay", ready);
    let networkRetries = 0;
    let mediaRetries = 0;

    setError(null);
    setLevels([]);
    setQuality("auto");
    setCurrentTime(context.startTime);
    setDuration(0);
    qualityRef.current = "auto";
    hlsRef.current?.destroy();
    hlsRef.current = null;
    dashRef.current?.reset();
    dashRef.current = null;
    video.removeAttribute("src");
    video.load();

    const startPlayback = () => {
      if (disposed) return;
      try {
        if (resume.current > 0) video.currentTime = resume.current;
      } catch {
        // Some WebViews reject currentTime before metadata is ready.
      }
      void video.play().catch(() => undefined);
    };

    const handleNativeError = () => {
      if (!disposed) setError("This stream could not be decoded.");
    };

    video.addEventListener("error", handleNativeError);

    if (streamIsDash) {
      void import("dashjs").then((dashjs) => {
        if (disposed) return;
        const player = dashjs.MediaPlayer().create();
        dashRef.current = player;
        player.on(dashjs.MediaPlayer.events.STREAM_INITIALIZED, () => {
          if (disposed) return;
          const representations = player.getRepresentationsByType("video");
          setLevels(representations.map((representation, index) => ({
            index,
            id: representation.id,
            label: formatDashRepresentation(representation, index),
          })));
          applyDashQuality(player, representations, qualityRef.current);
          startPlayback();
        });
        player.on(dashjs.MediaPlayer.events.ERROR, (event) => {
          if (disposed) return;
          const message = "error" in event && event.error
            ? ` (${String(event.error)})`
            : "";
          setError(`The browser player failed to load this DASH stream${message}.`);
        });
        player.initialize(video, context.playback.playbackUrl, false, resume.current || undefined);
      }).catch((loadError) => {
        if (!disposed) setError(`The DASH player could not start (${String(loadError)}).`);
      });
    } else if (streamIsHls) {
      // Chromium plays HLS itself but hides embedded subtitles and quality levels.
      if (video.canPlayType("application/vnd.apple.mpegurl") && !("chrome" in window)) {
        video.src = context.playback.playbackUrl;
        video.addEventListener("loadedmetadata", startPlayback, { once: true });
        video.load();
      } else {
        void import("hls.js").then(({ default: HlsRuntime }) => {
          if (disposed) return;
          if (!HlsRuntime.isSupported()) {
            setError("This system WebView cannot play HLS streams.");
            return;
          }

          const hls = new HlsRuntime({ capLevelToPlayerSize: true, enableWorker: true });
          hlsRef.current = hls;
          hls.attachMedia(video);
          hls.loadSource(context.playback.playbackUrl);
          hls.on(HlsRuntime.Events.MANIFEST_PARSED, () => {
            if (disposed) return;
            setLevels(hls.levels.map((level, index) => ({ index, label: formatLevel(level, index) })));
            applyHlsQuality(hls, qualityRef.current);
            startPlayback();
          });
          hls.on(HlsRuntime.Events.ERROR, (_event, data) => {
            if (!data.fatal || disposed) return;
            if (data.type === HlsRuntime.ErrorTypes.MEDIA_ERROR && mediaRetries < 1) {
              mediaRetries += 1;
              hls.recoverMediaError();
            } else if (data.type === HlsRuntime.ErrorTypes.NETWORK_ERROR && networkRetries < 1) {
              networkRetries += 1;
              hls.startLoad();
            } else {
              const detail = data.details ? ` (${data.details})` : "";
              setError(`The browser player failed to load this HLS stream${detail}.`);
              hls.destroy();
            }
          });
        }).catch((loadError) => {
          if (!disposed) setError(`The HLS player could not start (${String(loadError)}).`);
        });
      }
    } else {
      video.src = context.playback.playbackUrl;
      video.addEventListener("loadedmetadata", startPlayback, { once: true });
      video.load();
    }

    return () => {
      disposed = true;
      window.clearTimeout(deadline);
      video.removeEventListener("waiting", waiting);
      video.removeEventListener("playing", ready);
      video.removeEventListener("canplay", ready);
      video.removeEventListener("error", handleNativeError);
      video.removeEventListener("loadedmetadata", startPlayback);
      hlsRef.current?.destroy();
      hlsRef.current = null;
      dashRef.current?.reset();
      dashRef.current = null;
      video.removeAttribute("src");
      video.load();
    };
  }, [context.playback.playbackUrl, context.playback.originalUrl, context.playback.streamKind, context.startTime, streamIsDash, streamIsHls, retry]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const syncState = () => {
      setCurrentTime(video.currentTime || 0);
      setDuration(Number.isFinite(video.duration) ? video.duration : 0);
      setVolume(video.volume);
      setMuted(video.muted);
      setIsPlaying(!video.paused);
    };

    video.addEventListener("timeupdate", syncState);
    video.addEventListener("loadedmetadata", syncState);
    video.addEventListener("play", syncState);
    video.addEventListener("pause", syncState);
    video.addEventListener("volumechange", syncState);
    return () => {
      video.removeEventListener("timeupdate", syncState);
      video.removeEventListener("loadedmetadata", syncState);
      video.removeEventListener("play", syncState);
      video.removeEventListener("pause", syncState);
      video.removeEventListener("volumechange", syncState);
    };
  }, []);

  useEffect(() => {
    const saveInterval = window.setInterval(() => {
      void saveProgress();
    }, 15000);

    return () => window.clearInterval(saveInterval);
  }, [context.anime.id, context.episode.id]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.tagName === "INPUT" || target?.tagName === "SELECT") return;

      if (event.key === " ") {
        event.preventDefault();
        togglePlay();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        seekBy(-10);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        seekBy(10);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setVideoVolume(Math.min(1, volume + 0.1));
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        setVideoVolume(Math.max(0, volume - 0.1));
      } else if (event.key.toLowerCase() === "m") {
        event.preventDefault();
        toggleMute();
      } else if (event.key.toLowerCase() === "n" && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        void playNext();
      } else if (event.key.toLowerCase() === "f") {
        event.preventDefault();
        void toggleFullscreen();
      } else if (event.key === "Escape") {
        event.preventDefault();
        if (ccOpen) setCcOpen(false);
        else void closePlayer();
      }
      revealControls();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [volume, muted, isPlaying, ccOpen, onNext, pending]);

  useEffect(() => {
    revealControls();
  }, [isPlaying]);

  useEffect(() => () => {
    if (skipFeedbackTimerRef.current) window.clearTimeout(skipFeedbackTimerRef.current);
    if (controlsTimerRef.current) window.clearTimeout(controlsTimerRef.current);
  }, []);

  function revealControls() {
    setShowControls(true);
    if (controlsTimerRef.current) window.clearTimeout(controlsTimerRef.current);
    if (videoRef.current && !videoRef.current.paused) {
      controlsTimerRef.current = window.setTimeout(() => setShowControls(false), 2600);
    }
  }

  function changeQuality(nextQuality: string) {
    qualityRef.current = nextQuality;
    setQuality(nextQuality);
    applyHlsQuality(hlsRef.current, nextQuality);
    if (dashRef.current) {
      applyDashQuality(
        dashRef.current,
        dashRef.current.getRepresentationsByType("video"),
        nextQuality,
      );
    }
  }

  async function saveProgress(force = false) {
    const video = videoRef.current;
    if (!video || video.readyState < 1 || !Number.isFinite(video.duration) || !video.duration) return;
    if (video.currentTime === 0 && resume.current > 0 && video.paused) return;
    if (video.currentTime > 0) resume.current = video.currentTime;
    const now = Date.now();
    if (!force && now - savingAtRef.current < 5000) return;
    savingAtRef.current = now;
    if (context.anime.provider === "Direct") {
      if (context.offline && context.downloadId) {
        rememberPosition(context.downloadId, video.ended ? 0 : video.currentTime);
      }
      return;
    }
    await api.saveProgress({
      animeId: animeKey(context.anime.provider, context.anime.id),
      catalogId: context.anime.catalogId ?? null,
      provider: context.anime.provider,
      title: context.anime.title,
      coverUrl: context.anime.coverUrl,
      episodeNumber: context.episode.number,
      episodeTitle: context.episode.title,
      positionSeconds: Math.floor(video.currentTime || 0),
      totalSeconds: Math.floor(Number.isFinite(video.duration) ? video.duration : 0),
    }).catch(() => undefined);
  }

  async function openMpv() {
    const current = Math.floor(videoRef.current?.currentTime || resume.current || 0);
    setMpvBusy(true);
    videoRef.current?.pause();
    try {
      await api.openInMpv(context.anime.provider, context.playback.sessionId, current);
    } catch (err) {
      setError((err as { message?: string })?.message || "Could not start mpv.");
    } finally {
      setMpvBusy(false);
    }
  }

  function togglePlay() {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play().catch(() => undefined);
    } else {
      video.pause();
      void saveProgress(true);
    }
  }

  function seekBy(seconds: number) {
    const video = videoRef.current;
    if (!video) return;
    const max = Number.isFinite(video.duration) ? video.duration : video.currentTime + seconds;
    video.currentTime = Math.max(0, Math.min(max, video.currentTime + seconds));
    setCurrentTime(video.currentTime);
    setSkipFeedback({ amount: seconds, id: Date.now() });
    if (skipFeedbackTimerRef.current) window.clearTimeout(skipFeedbackTimerRef.current);
    skipFeedbackTimerRef.current = window.setTimeout(() => setSkipFeedback(null), 850);
    void saveProgress(true);
  }

  function setVideoVolume(nextVolume: number) {
    const video = videoRef.current;
    if (!video) return;
    video.volume = nextVolume;
    if (nextVolume > 0) video.muted = false;
  }

  function toggleMute() {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
  }

  async function toggleFullscreen() {
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => undefined);
    } else {
      // The page outlives the player, so full screen survives a new episode.
      await document.documentElement.requestFullscreen().catch(() => undefined);
    }
  }

  async function togglePictureInPicture() {
    const video = videoRef.current;
    if (!video) return;
    const pipDocument = document as Document & {
      pictureInPictureElement?: Element | null;
      exitPictureInPicture?: () => Promise<void>;
    };
    const pipVideo = video as HTMLVideoElement & {
      requestPictureInPicture?: () => Promise<unknown>;
      webkitSetPresentationMode?: (mode: "inline" | "picture-in-picture") => void;
      webkitPresentationMode?: string;
    };

    if (pipDocument.pictureInPictureElement && pipDocument.exitPictureInPicture) {
      await pipDocument.exitPictureInPicture().catch(() => undefined);
    } else if (pipVideo.requestPictureInPicture) {
      await pipVideo.requestPictureInPicture().catch(() => undefined);
    } else if (pipVideo.webkitSetPresentationMode) {
      pipVideo.webkitSetPresentationMode(
        pipVideo.webkitPresentationMode === "picture-in-picture" ? "inline" : "picture-in-picture",
      );
    }
  }

  async function playNext() {
    if (!onNext || pending) return;
    videoRef.current?.pause();
    void saveProgress(true);
    await onNext().catch(() => setError("The next episode could not be opened."));
  }

  async function closePlayer() {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    void saveProgress(true);
    onClose();
  }

  const progress = duration > 0 ? (currentTime / duration) * 100 : 0;

  return (
    <motion.div
      className={ccOpen || showControls || error || pending ? "player-overlay controls-visible" : "player-overlay"}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
      onMouseMove={revealControls}
      onClick={revealControls}
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        crossOrigin="anonymous"
        onTimeUpdate={() => void saveProgress()}
        onPause={() => void saveProgress(true)}
        onEnded={() => void saveProgress(true)}
        onDoubleClick={() => void toggleFullscreen()}
      >
        {subtitleTracks.map((item, index) => (
          <track
            key={item.url}
            kind="subtitles"
            src={item.url}
            srcLang={languageCode(item.language)}
            label={item.language}
            default={index === initialTrack}
          />
        ))}
      </video>
      <Captions video={videoRef} offline={!!context.offline} preferred={language === "vietnamese" ? "vi" : "en"} open={ccOpen} close={()=>setCcOpen(false)} />

      {(pending || (buffering && !error)) && (
        <div className="playback-status" role="status"><Loader2 className="spin" size={18} />{pending || "Buffering…"}</div>
      )}
      <div className="player-top">
        <div className="player-leading-controls">
          <button onClick={() => void closePlayer()} aria-label="Back to episodes" title="Back to episodes">
            <ArrowLeft size={20} />
          </button>
          <button onClick={() => void togglePictureInPicture()} aria-label="Picture in Picture" title="Picture in Picture">
            <PictureInPicture2 size={20} />
          </button>
        </div>
      </div>

      <div className="player-volume-dock">
        <button onClick={toggleMute} aria-label={muted ? "Unmute" : "Mute"}>
          {muted || volume === 0 ? <VolumeX size={20} /> : <Volume2 size={20} />}
        </button>
        <input
          className="volume-slider"
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={muted ? 0 : volume}
          onChange={(event) => setVideoVolume(Number(event.target.value))}
          aria-label="Volume"
        />
      </div>

      <div className="player-center">
        <button onClick={() => seekBy(-10)} aria-label="Back 10 seconds">
          <RotateCcw size={28} />
        </button>
        <button className="play-ring" onClick={togglePlay} aria-label={isPlaying ? "Pause" : "Play"}>
          {isPlaying ? <Pause size={34} /> : <Play size={34} />}
        </button>
        <button onClick={() => seekBy(10)} aria-label="Forward 10 seconds">
          <RotateCw size={28} />
        </button>
        <AnimatePresence mode="wait">
          {skipFeedback ? (
            <motion.div
              key={skipFeedback.id}
              className="player-skip-feedback"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14 }}
              role="status"
              aria-live="polite"
            >
              {skipFeedback.amount > 0 ? "+" : "−"}{Math.abs(skipFeedback.amount)} seconds
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      <div className="player-bottom">
        {error && (
          <div className="player-error-fallback">
            <span>{error}</span>
            <button disabled={!!pending} onClick={() => setRetry((n) => n + 1)}>Retry</button>
            {!context.offline && context.anime.provider!=="Direct" && <button disabled={!!pending} onClick={() => {
              videoRef.current?.pause();
              void onSwitch(Math.floor(videoRef.current?.currentTime || resume.current))
                .catch(() => setError("No other source could play this episode."));
            }}>Switch source</button>}
          </div>
        )}
        <div className="player-control-row">
          <div className="player-now-playing">
            <span>{context.offline ? "Offline · " : ""}{context.anime.provider}</span>
            <strong>{context.anime.title}</strong>
            <small>{episodeLabel(context.episode.number, context.episode.title)}</small>
          </div>
          <div className="player-utility-pill">
            {onNext && <button className="player-next" disabled={!!pending} onClick={() => void playNext()} title="Next episode (N)"><SkipForward size={18} />Next episode</button>}
            {context.playback.canFallbackToMpv && <button disabled={mpvBusy || !!pending} onClick={() => void openMpv()} title="Continue in mpv">{mpvBusy ? "Opening…" : "mpv"}</button>}
            <button onClick={() => void toggleFullscreen()} aria-label="Toggle fullscreen" title="Toggle fullscreen">
              <Maximize2 size={18} />
            </button>
            <label title="Video quality">
              <span>Quality</span>
            <select value={quality} onChange={(event) => changeQuality(event.target.value)} disabled={(!streamIsHls && !streamIsDash) || !levels.length}>
              <option value="auto">Auto</option>
              {levels.map((level) => <option value={String(level.index)} key={level.index}>{level.label}</option>)}
            </select>
            </label>
            <button aria-label="Subtitles and translation" aria-expanded={ccOpen} onClick={()=>setCcOpen(!ccOpen)}><CaptionsIcon size={20} /></button>
          </div>
        </div>
        <div className="player-timeline">
          <span>{formatTime(currentTime)}</span>
          <input
            className="player-progress"
            type="range"
            min={0}
            max={duration || 0}
            step={1}
            value={Math.min(currentTime, duration || currentTime)}
            style={{ "--progress": `${progress}%` } as React.CSSProperties}
            onChange={(event) => {
              const video = videoRef.current;
              if (!video) return;
              video.currentTime = Number(event.target.value);
              setCurrentTime(video.currentTime);
            }}
            onMouseUp={() => void saveProgress(true)}
          />
          <span>-{formatTime(Math.max(0, duration - currentTime))}</span>
        </div>
      </div>
    </motion.div>
  );
}

function applyHlsQuality(hls: Hls | null, quality: string) {
  if (!hls) return;
  if (quality === "auto") {
    hls.currentLevel = -1;
    return;
  }
  const level = Number(quality);
  if (Number.isInteger(level)) hls.currentLevel = level;
}

function formatDashRepresentation(representation: Representation, index: number) {
  if (representation.height) return `${representation.height}p`;
  if (representation.bitrateInKbit) return `${Math.round(representation.bitrateInKbit)} kbps`;
  return `Quality ${index + 1}`;
}

function applyDashQuality(
  player: MediaPlayerClass | null,
  representations: Representation[],
  quality: string,
) {
  if (!player) return;
  if (quality === "auto") {
    player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: true } } } });
    return;
  }
  const representation = representations[Number(quality)];
  if (!representation) return;
  player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: false } } } });
  player.setRepresentationForTypeById("video", representation.id, true);
}

function formatLevel(level: { height?: number; bitrate?: number; name?: string }, index: number) {
  if (level.height) return `${level.height}p`;
  if (level.name) return level.name;
  if (level.bitrate) return `${Math.round(level.bitrate / 1000)} kbps`;
  return `Level ${index + 1}`;
}

export function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${minutes}:${String(secs).padStart(2, "0")}`;
}
