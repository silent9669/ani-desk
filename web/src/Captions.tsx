import { useEffect, useRef, useState, type RefObject } from "react";
import { invoke } from "@tauri-apps/api/core";
import { FilePlus2, X } from "lucide-react";
import {
  asVtt,
  bestTrack,
  cueBatch,
  languageCode,
  translationEndpoint,
} from "./caption-tools";
import { isNativeRuntime } from "./api";
import { readSetting, saveSetting } from "./shelf";

const languages: Record<string, string> = {
  vi: "Tiếng Việt",
  en: "English",
  ja: "日本語",
  ko: "한국어",
  zh: "中文",
  fr: "Français",
  es: "Español",
  de: "Deutsch",
  pt: "Português",
  id: "Indonesia",
  th: "ไทย",
};
type Config = {
  source: string;
  target: string;
  endpoint: string;
  bilingual: boolean;
};
async function translate(
  config: Config,
  lines: string[],
  signal: AbortSignal,
  offline: boolean,
) {
  const { source, target, endpoint } = config;
  if (!endpoint)
    return invoke<string[]>("translate_captions", {
      from: source,
      to: target,
      lines,
    });
  const response = await fetch(translationEndpoint(endpoint, offline), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    redirect: "error",
    credentials: "omit",
    body: JSON.stringify({ source, target, format: "text", q: lines }),
  });
  if (!response.ok)
    throw new Error("Translation server returned " + response.status);
  const result = (await response.json()).translatedText;
  if (
    !Array.isArray(result) ||
    result.length !== lines.length ||
    result.some((v) => typeof v !== "string")
  )
    throw new Error(
      "Expected a LibreTranslate response with one result per cue.",
    );
  return result as string[];
}

export function Captions({
  video,
  offline,
  preferred,
  controlsVisible,
  open,
  close,
}: {
  video: RefObject<HTMLVideoElement>;
  offline: boolean;
  preferred: "en" | "vi";
  controlsVisible: boolean;
  open: boolean;
  close: () => void;
}) {
  const [tracks, setTracks] = useState<TextTrack[]>([]);
  const [selected, setSelected] = useState<TextTrack | null>(null);
  const [from, setFrom] = useState("en");
  const [to, setTo] = useState("vi");
  const apple = isNativeRuntime() && navigator.userAgent.includes("Mac");
  const [server, setServer] = useState(!apple);
  const [endpoint, setEndpoint] = useState("http://127.0.0.1:5000/translate");
  const [auto, setAuto] = useState(() => {
    const target = readSetting<string>("autoCaptions", "");
    return apple && ["vi", "en"].includes(target) ? target : "";
  });
  const [dual, setDual] = useState(() => readSetting("dualCaptions", true));
  const manual = useRef(false);
  const [config, setConfig] = useState<Config | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  function choose(track: TextTrack | null) {
    manual.current = true;
    setConfig(null);
    setError("");
    setStatus("");
    setSelected(track);
    const code = track ? languageCode(track.language || track.label) : "";
    if (code in languages) {
      setFrom(code);
      if (to === code) setTo(code === "vi" ? "en" : "vi");
    }
  }
  useEffect(() => {
    const node = video.current!;
    const sync = () => {
      const next = Array.from(node.textTracks).filter(
        (t) => t.kind === "subtitles" || t.kind === "captions",
      );
      setTracks(next);
      setSelected((prior) => {
        if (prior && !next.includes(prior)) {
          manual.current = false;
          return null;
        }
        return prior;
      });
    };
    sync();

    node.textTracks.addEventListener("addtrack", sync);
    node.textTracks.addEventListener("removetrack", sync);
    return () => {
      node.textTracks.removeEventListener("addtrack", sync);
      node.textTracks.removeEventListener("removetrack", sync);
    };
  }, [video]);
  useEffect(() => {
    if (manual.current) return;
    const target = auto || preferred;
    const track = bestTrack(tracks, target);
    const code = track ? languageCode(track.language || track.label) : "und";
    const translateNow =
      !!auto &&
      code !== target &&
      Object.prototype.hasOwnProperty.call(languages, code);
    setSelected(track);
    setFrom(code in languages ? code : "en");
    setTo(code === target ? (code === "vi" ? "en" : "vi") : target);
    setError("");
    setStatus(translateNow ? "Waiting for captions…" : "");
    setConfig(
      translateNow
        ? { source: code, target, endpoint: "", bilingual: dual }
        : null,
    );
    if (translateNow) setServer(false);
  }, [tracks, auto, preferred, dual]);
  useEffect(() => {
    for (const track of tracks)
      track.mode = track === selected ? "showing" : "disabled";
  }, [selected, tracks]);
  // Keep unpositioned subtitles above the timeline while controls are on screen.
  useEffect(() => {
    if (!selected || !controlsVisible || !video.current) return;
    const moved = new Set<VTTCue>();
    const lift = () => {
      const active = Array.from(selected.activeCues || []);
      for (const cue of moved) {
        if (!active.includes(cue)) {
          moved.delete(cue);
          cue.line = "auto";
        }
      }
      for (const cue of active) {
        if (cue instanceof VTTCue && cue.snapToLines && cue.line === "auto") {
          moved.add(cue);
          cue.line = (video.current?.clientHeight || 0) < 650 ? -4 : -3;
        }
      }
    };
    lift();
    selected.addEventListener("cuechange", lift);
    return () => {
      selected.removeEventListener("cuechange", lift);
      moved.forEach((cue) => {
        cue.line = "auto";
      });
    };
  }, [selected, controlsVisible, video]);

  useEffect(() => {
    if (!config || !selected || !video.current) return;
    const node = video.current;
    const originals = new Map<VTTCue, string>();
    const abort = new AbortController();
    let busy = false;
    async function pump() {
      if (!selected?.cues || !config || busy || abort.signal.aborted) return;
      const batch = cueBatch(
        selected.cues as unknown as ArrayLike<VTTCue>,
        node.currentTime,
        originals,
      );
      if (!batch.length) return;
      busy = true;
      try {
        const lines = batch.map((c) =>
          (c.getCueAsHTML?.().textContent || c.text).trim(),
        );
        const output = await translate(config, lines, abort.signal, offline);
        if (abort.signal.aborted) return;
        batch.forEach((cue, i) => {
          originals.set(cue, cue.text);
          const plain = output[i].replace(/&/g, "&amp;").replace(/</g, "&lt;");
          cue.text = config.bilingual ? cue.text + "\n" + plain : plain;
        });
        setStatus(
          originals.size === 1
            ? "1 cue translated"
            : originals.size + " cues translated",
        );
      } catch (e) {
        if (!abort.signal.aborted) {
          manual.current = true;
          setError(String(e));
          setConfig(null);
          setStatus("");
        }
      } finally {
        busy = false;
      }
    }
    void pump();
    const timer = window.setInterval(pump, 700);
    node.addEventListener("seeked", pump);
    return () => {
      clearInterval(timer);
      node.removeEventListener("seeked", pump);
      abort.abort();
      originals.forEach((text, cue) => {
        cue.text = text;
      });
    };
  }, [config, selected, offline, video]);
  async function load(file: File) {
    try {
      if (file.size > 8 * 1024 * 1024)
        throw new Error("Subtitle file exceeds 8 MB.");
      const url = URL.createObjectURL(
        new Blob([asVtt(await file.text())], { type: "text/vtt" }),
      );
      const track = document.createElement("track");
      track.kind = "subtitles";
      track.label = file.name;
      const suffix = file.name.split(".").slice(-2)[0] || "";
      const detected = languageCode(suffix);
      track.srclang = detected in languages ? detected : from;
      track.onload = () => URL.revokeObjectURL(url);
      track.onerror = () => {
        URL.revokeObjectURL(url);
        track.remove();
        setError("Could not read the subtitle file.");
      };
      track.src = url;
      video.current?.appendChild(track);
      if (auto) manual.current = false;
      else choose(track.track);
    } catch (e) {
      setError(String(e));
    }
  }
  if (!open)
    return error ? (
      <button className="cc-warning" onClick={() => setError("")} title={error}>
        Captions · {error}
      </button>
    ) : null;
  const options = Object.entries(languages).map(([code, name]) => (
    <option key={code} value={code}>
      {name}
    </option>
  ));
  return (
    <aside
      className="cc-panel"
      aria-label="Caption options"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") close();
      }}
    >
      <header>
        <strong>Subtitles</strong>
        <button aria-label="Close subtitles" onClick={close}>
          <X size={17} />
        </button>
      </header>
      {apple && (
        <label className="cc-auto">
          <span>Auto-translate</span>
          <select
            aria-label="Auto-translate"
            value={auto}
            onChange={(e) => {
              manual.current = false;
              setAuto(e.target.value);
              saveSetting("autoCaptions", e.target.value);
            }}
          >
            <option value="">Off</option>
            <option value="vi">Tiếng Việt</option>
            <option value="en">English</option>
          </select>
        </label>
      )}
      {auto && (
        <small>
          Uses an existing {languages[auto]} track first, then Apple Translation
          on this Mac.
        </small>
      )}
      <select
        aria-label="Caption track"
        value={selected ? tracks.indexOf(selected) : -1}
        onChange={(e) => choose(tracks[Number(e.target.value)] ?? null)}
      >
        <option value={-1}>Off</option>
        {tracks.map((t, i) => (
          <option key={i} value={i}>
            {t.label || t.language || "Track " + (i + 1)}
          </option>
        ))}
      </select>
      <label className="cc-add">
        <FilePlus2 size={17} />
        Import SRT or VTT
        <input
          type="file"
          accept=".srt,.vtt"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void load(f);
            e.target.value = "";
          }}
        />
      </label>
      <strong>Live translation</strong>
      <fieldset disabled={!!config}>
        <div>
          <select
            aria-label="From language"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          >
            {options}
          </select>
          →
          <select
            aria-label="To language"
            value={to}
            onChange={(e) => setTo(e.target.value)}
          >
            {options}
          </select>
        </div>
        <select
          aria-label="Translation engine"
          value={server ? "server" : "apple"}
          onChange={(e) => setServer(e.target.value === "server")}
        >
          {apple && <option value="apple">Apple · On device</option>}
          <option value="server">LibreTranslate</option>
        </select>
        {server ? (
          <>
            <input
              type="url"
              aria-label="Translation endpoint"
              value={endpoint}
              onChange={(e) => setEndpoint(e.target.value)}
            />
            <small>
              Starting sends caption text to this server. Offline files use
              localhost only.
            </small>
          </>
        ) : (
          <small>Requires macOS 26 and downloaded languages.</small>
        )}
      </fieldset>
      <label>
        <input
          type="checkbox"
          checked={dual}
          onChange={(e) => {
            setDual(e.target.checked);
            if (config && manual.current)
              setConfig({ ...config, bilingual: e.target.checked });
            saveSetting("dualCaptions", e.target.checked);
          }}
        />{" "}
        Keep original text
      </label>
      <button
        className="cc-start"
        disabled={
          !config && (!selected || from === to || (server && !endpoint.trim()))
        }
        onClick={() => {
          manual.current = true;
          setError("");
          setStatus(config ? "" : "Waiting for captions…");
          setConfig(
            config
              ? null
              : {
                  source: from,
                  target: to,
                  endpoint: server ? endpoint.trim() : "",
                  bilingual: dual,
                },
          );
        }}
      >
        {config ? "Stop translation" : "Translate captions"}
      </button>
      <small role="status">
        {error ||
          status ||
          (!selected ? "Select a track or import a file." : "")}
      </small>
    </aside>
  );
}
