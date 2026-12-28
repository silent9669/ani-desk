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
  for (let i = 0; i < cues.length && batch.length < 12; i++) {
    const cue = cues[i];
    if (cue.startTime > time + 45) break;
    if (cue.endTime > time && !done.has(cue) && cue.text?.trim())
      batch.push(cue);
  }
  return batch;
}
