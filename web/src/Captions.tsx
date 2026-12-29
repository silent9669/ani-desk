import { useCallback, useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { FilePlus2, X } from "lucide-react";
import {
  asVtt,
  bestTrack,
  cueAtTop,
  cueBatch,
  cueText,
  languageCode,
} from "./caption-tools";
import {
  defaultEngine,
  engines,
  translateLines,
  type Engine,
} from "./translate";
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
export type Look = { size: number; place: "bottom" | "top"; back: "shadow" | "box" };
export const defaultLook: Look = { size: 100, place: "bottom", back: "shadow" };
type Config = {
  source: string;
  target: string;
  engine: Engine;
  endpoint: string;
  bilingual: boolean;
};
export function Captions({
  video,
  offline,
  preferred,
  open,
  close,
}: {
  video: RefObject<HTMLVideoElement>;
  offline: boolean;
  preferred: "en" | "vi";
  open: boolean;
  close: () => void;
}) {
  const [tracks, setTracks] = useState<TextTrack[]>([]);
  const [selected, setSelected] = useState<TextTrack | null>(null);
  const [from, setFrom] = useState("en");
  const [to, setTo] = useState("vi");
  const [engine, setEngine] = useState(() =>
    defaultEngine(readSetting("captionEngine", "")),
  );
  const server = engine === "server";
  const [endpoint, setEndpoint] = useState(() =>
    readSetting("captionEndpoint", "http://127.0.0.1:5000/translate"),
  );
  const [draft, setDraft] = useState(endpoint);
  const [auto, setAuto] = useState(() => {
    const target = readSetting<string>("autoCaptions", "");
    return ["vi", "en"].includes(target) ? target : "";
  });
  const [look, setLook] = useState<Look>(() => ({
    ...defaultLook,
    ...readSetting<Partial<Look>>("captionLook", {}),
  }));
  function restyle(change: Partial<Look>) {
    const next = { ...look, ...change };
    setLook(next);
    saveSetting("captionLook", next);
  }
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
        ? {
            source: code,
            target,
            engine,
            endpoint,
            bilingual: dual,
          }
        : null,
    );
  }, [tracks, auto, preferred, dual, engine, endpoint]);
  // Picture in Picture and iOS full screen show only the video element.
  const [detached, setDetached] = useState(false);
  useEffect(() => {
    const node = video.current!;
    const events = {
      enterpictureinpicture: () => setDetached(true),
      leavepictureinpicture: () => setDetached(false),
      webkitbeginfullscreen: () => setDetached(true),
      webkitendfullscreen: () => setDetached(false),
      webkitpresentationmodechanged: () =>
        setDetached(
          (node as { webkitPresentationMode?: string })
            .webkitPresentationMode === "picture-in-picture",
        ),
    };
    const entries = Object.entries(events);
    entries.forEach(([name, run]) => node.addEventListener(name, run));
    return () =>
      entries.forEach(([name, run]) => node.removeEventListener(name, run));
  }, [video]);
  useEffect(() => {
    for (const track of tracks)
      track.mode =
        track !== selected ? "disabled" : detached ? "showing" : "hidden";
  }, [selected, tracks, detached]);
  // Draw captions ourselves so size and placement match on every platform.
  const [lines, setLines] = useState<{ text: string; top: boolean }[]>([]);
  const draw = useCallback(() => {
    setLines(
      Array.from(selected?.activeCues ?? [])
        .filter((cue) => cue instanceof VTTCue)
        .map((cue) => ({ text: cueText(cue), top: cueAtTop(cue) })),
    );
  }, [selected]);
  useEffect(() => {
    draw();
    selected?.addEventListener("cuechange", draw);
    return () => selected?.removeEventListener("cuechange", draw);
  }, [selected, draw]);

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
        const lines = batch.map(cueText);
        const output = await translateLines(
          config.engine,
          {
            from: config.source,
            to: config.target,
            lines,
            signal: abort.signal,
          },
          config.endpoint,
          offline,
        );
        if (abort.signal.aborted) return;
        batch.forEach((cue, i) => {
          originals.set(cue, cue.text);
          const plain = output[i].replace(/&/g, "&amp;").replace(/</g, "&lt;");
          cue.text = config.bilingual ? cue.text + "\n" + plain : plain;
        });
        draw();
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
      draw();
    };
  }, [config, selected, offline, video, draw]);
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
  const caption = (top: boolean) => {
    const group = lines.filter(
      (line) => (look.place === "top" || line.top) === top && line.text,
    );
    return (
      !detached &&
      !!group.length && (
        <div
          className={`caption-layer ${top ? "at-top" : ""}`}
          data-back={look.back}
          style={{ "--caption-scale": look.size / 100 } as CSSProperties}
        >
          {group.map((line, i) => (
            <p key={i}>
              <span>{line.text}</span>
            </p>
          ))}
        </div>
      )
    );
  };
  const captions = (
    <>
      {caption(true)}
      {caption(false)}
    </>
  );
  if (!open)
    return (
      <>
        {captions}
        {error && (
          <button
            className="cc-warning"
            onClick={() => setError("")}
            title={error}
          >
            Captions · {error}
          </button>
        )}
      </>
    );
  const options = Object.entries(languages).map(([code, name]) => (
    <option key={code} value={code}>
      {name}
    </option>
  ));
  return (
    <>
      {captions}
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
        <label className="cc-row">
          <span>Track</span>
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
        </label>
        <label className="cc-row">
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
        <label className="cc-row">
          <span>Keep original text</span>
          <input
            type="checkbox"
            checked={dual}
            onChange={(e) => {
              setDual(e.target.checked);
              if (config && manual.current)
                setConfig({ ...config, bilingual: e.target.checked });
              saveSetting("dualCaptions", e.target.checked);
            }}
          />
        </label>
        <hr />
        <label className="cc-row">
          <span>Size</span>
          <input
            type="range"
            aria-label="Caption size"
            min={70}
            max={200}
            step={10}
            value={look.size}
            onChange={(e) => restyle({ size: Number(e.target.value) })}
          />
        </label>
        <label className="cc-row">
          <span>Position</span>
          <select
            aria-label="Caption position"
            value={look.place}
            onChange={(e) =>
              restyle({ place: e.target.value as Look["place"] })
            }
          >
            <option value="bottom">Bottom</option>
            <option value="top">Top</option>
          </select>
        </label>
        <label className="cc-row">
          <span>Background</span>
          <select
            aria-label="Caption background"
            value={look.back}
            onChange={(e) => restyle({ back: e.target.value as Look["back"] })}
          >
            <option value="shadow">Shadow</option>
            <option value="box">Box</option>
          </select>
        </label>
        <hr />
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
            value={engine}
            onChange={(e) => {
              setEngine(e.target.value as Engine);
              saveSetting("captionEngine", e.target.value);
            }}
          >
            {engines().map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
          {server && (
            <>
              <input
                type="url"
                aria-label="Translation endpoint"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={() => {
                  setEndpoint(draft.trim());
                  saveSetting("captionEndpoint", draft.trim());
                }}
              />
              <small>Caption text is sent to this server.</small>
            </>
          )}
        </fieldset>
        <button
          className="cc-start"
          disabled={
            !config && (!selected || from === to || (server && !draft.trim()))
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
                    engine,
                    endpoint: draft.trim(),
                    bilingual: dual,
                  },
            );
          }}
        >
          {config ? "Stop translation" : "Translate captions"}
        </button>
        <small role="status">{error || status}</small>
      </aside>
    </>
  );
}
