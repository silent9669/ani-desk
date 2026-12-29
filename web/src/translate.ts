import { invoke } from "@tauri-apps/api/core";
import { isNativeRuntime } from "./api";
import {
  firstComplete,
  translationEndpoint,
  type Job,
  type Service,
} from "./caption-tools";

export type Engine = "auto" | "apple" | "online" | "server";
export const hasApple = () =>
  isNativeRuntime() && navigator.userAgent.includes("Mac");
export const engines = (): [Engine, string][] => [
  ...(hasApple()
    ? ([
        ["auto", "Apple, then Google"],
        ["apple", "Apple · On device"],
      ] as [Engine, string][])
    : []),
  ["online", "Google, then MyMemory"],
  ["server", "LibreTranslate"],
];
export function defaultEngine(saved: string): Engine {
  const known = engines().map(([id]) => id);
  return known.find((id) => id === saved) ?? known[0];
}


async function get(url: string, params: string[][], signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(8000);
  const response = await fetch(url + "?" + new URLSearchParams(params), {
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok)
    throw new Error("Translation returned HTTP " + response.status);
  return response.json();
}
const online = (code: string) => (code.startsWith("zh") ? "zh-CN" : code);

// Google's keyless endpoints are undocumented and may be limited or changed.
const google: Service = async ({ from, to, lines, signal }) => {
  const data = await get(
    "https://translate.googleapis.com/translate_a/single",
    [
      ["client", "gtx"],
      ["sl", online(from)],
      ["tl", to],
      ["dt", "t"],
      ["q", lines.join("\n")],
    ],
    signal,
  );
  return data[0]
    .map((part: string[]) => part[0] ?? "")
    .join("")
    .split("\n");
};
const googleLines: Service = ({ from, to, lines, signal }) =>
  get(
    "https://clients5.google.com/translate_a/t",
    [
      ["client", "dict-chrome-ex"],
      ["sl", online(from)],
      ["tl", to],
      ...lines.map((line) => ["q", line]),
    ],
    signal,
  );
// MyMemory's best match is often an unrelated phrase, so take only its machine
// translation. It accepts 500 bytes at a time.
const myMemory: Service = async ({ from, to, lines, signal }) => {
  const output: string[] = [];
  for (let i = 0; i < lines.length; i += 4) {
    const data = await get(
      "https://api.mymemory.translated.net/get",
      [
        ["q", lines.slice(i, i + 4).join("\n")],
        ["langpair", online(from) + "|" + to],
        ["mt", "1"],
      ],
      signal,
    );
    const match = data.matches?.find(
      (m: { "created-by": string }) => m["created-by"] === "MT!",
    );
    output.push(...String(match?.translation ?? "").split("\n"));
  }
  return output;
};
const apple: Service = ({ from, to, lines }) =>
  invoke("translate_captions", { from, to, lines });

export async function translateLines(
  engine: Engine,
  job: Job,
  endpoint = "",
  offline = false,
) {
  const libre: Service = async ({ from, to, lines, signal }) => {
    const response = await fetch(translationEndpoint(endpoint, offline), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal,
      redirect: "error",
      credentials: "omit",
      body: JSON.stringify({
        source: from,
        target: to,
        format: "text",
        q: lines,
      }),
    });
    if (!response.ok)
      throw new Error("Translation server returned " + response.status);
    return (await response.json()).translatedText;
  };
  // Text from saved files stays on this computer, whatever the engine.
  const web = offline ? [] : [google, googleLines, myMemory];
  const services = {
    auto: [apple, ...web],
    apple: [apple],
    online: web,
    server: [libre],
  }[engine];
  if (!services.length)
    throw new Error(
      "Saved files are translated on this computer only. Choose Apple or a local LibreTranslate server.",
    );
  const output: string[] = [];
  for (let i = 0; i < job.lines.length; i += 32)
    output.push(
      ...(await firstComplete(services, {
        ...job,
        lines: job.lines.slice(i, i + 32),
      })),
    );
  return output;
}
