export function asVtt(input: string) {
  const text = input
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!text.includes("-->"))
    throw new Error("Choose timed subtitles in SRT or WebVTT format.");
  if (text.startsWith("WEBVTT")) return text;
  return (
    "WEBVTT\n\n" +
    text
      .split("\n")
      .map((line) =>
        line.includes("-->") ? line.replace(/,(\d{3})/g, ".$1") : line,
      )
      .join("\n") +
    "\n"
  );
}
export function translationEndpoint(raw: string, offline: boolean) {
  const url = new URL(raw);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (offline && !local)
    throw new Error(
      "Offline playback requires Apple Translation or a local server.",
    );
  if (
    url.username ||
    url.password ||
    !(url.protocol === "https:" || (local && url.protocol === "http:"))
  ) {
    throw new Error("Choose HTTPS or a localhost server.");
  }
  return url.href;
}
export function cueBatch<
  T extends { startTime: number; endTime: number; text: string },
>(cues: ArrayLike<T>, time: number, done: Map<T, string>) {
  const batch: T[] = [];
  for (let i = 0; i < cues.length && batch.length < 24; i++) {
    const cue = cues[i];
    if (cue.startTime > time + 120) break;
    if (cue.endTime > time && !done.has(cue) && cue.text?.trim())
      batch.push(cue);
  }
  return batch;
}

export function languageCode(label: string) {
  const name = label.trim().toLowerCase();
  if (/^(vi|vie|vn|vietnamese|vietsub|tiếng việt)(?:$|[\s_(-])/.test(name))
    return "vi";
  if (/^(en|eng|english|engsub)(?:$|[\s_(-])/.test(name)) return "en";
  return name.match(/^([a-z]{2})(?:$|[-_])/)?.[1] ?? "und";
}

// Signs and songs do not replace dialogue, even if they match the target.
export function bestTrack<T extends { language: string; label: string }>(
  tracks: T[],
  target: string,
) {
  const rank = (t: T) => {
    const code = languageCode(t.language || t.label);
    return (
      (/\b(signs|songs)\b/i.test(t.label) ? 10 : 0) +
      (code === target
        ? 0
        : ["en", "vi"].includes(code)
          ? 1
          : code === "und"
            ? 3
            : 2)
    );
  };
  return tracks.slice().sort((a, b) => rank(a) - rank(b))[0] ?? null;
}

type Placed = { line: number | "auto"; snapToLines: boolean };
// Signs and notes authored for the top of the picture stay there.
export function cueAtTop({ line, snapToLines }: Placed) {
  return line !== "auto" && line >= 0 && line < (snapToLines ? 6 : 50);
}
// Read the parsed cue so markup and entities do not reach the screen.
export function cueText(cue: { text: string; getCueAsHTML?: () => Node }) {
  return (cue.getCueAsHTML?.().textContent || cue.text).trim();
}

export type Job = { from: string; to: string; lines: string[]; signal?: AbortSignal };
export type Service = (job: Job) => Promise<string[]>;

/** Try each service until one returns a translation for every line. */
export async function firstComplete(services: Service[], job: Job) {
  // Line breaks separate cues, so a cue cannot contain one.
  const lines = job.lines.map((line) => line.replace(/\s+/g, " ").trim());
  let failure: unknown;
  for (const service of services) {
    try {
      const result = await service({ ...job, lines });
      if (
        Array.isArray(result) &&
        result.length === lines.length &&
        result.every(
          (text, i) => typeof text === "string" && (text.trim() || !lines[i]),
        )
      )
        return result.map((text) => text.trim());
      failure ??= new Error("Translation was incomplete.");
    } catch (error) {
      if (job.signal?.aborted) throw error;
      failure ??= error;
    }
  }
  throw failure;
}
