import { invoke } from "@tauri-apps/api/core";
import { isNativeRuntime } from "./api";

// Segoe Fluent Icons. Windows 10 has the same code points in Segoe MDL2 Assets.
const fluent: Record<string, number> = {
  "house": 0xe80f, "layout-grid": 0xe8a9, "bookmark": 0xe8a4, "star": 0xe734,
  "download": 0xe896, "book-open": 0xe736, "layers": 0xe81e, "search": 0xe721,
  "settings": 0xe713, "play": 0xf5b0, "pause": 0xf8ae, "arrow-left": 0xe72b,
  "arrow-right": 0xe72a, "chevron-left": 0xe76b, "chevron-right": 0xe76c,
  "x": 0xe711, "check": 0xe73e, "plus": 0xe710, "trash-2": 0xe74d,
  "volume-2": 0xe767, "volume-x": 0xe74f, "maximize-2": 0xe740,
  "skip-forward": 0xe893, "film": 0xe8b2, "folder-open": 0xe838, "clock": 0xe823,
  "copy": 0xe8c8, "alert-triangle": 0xe7ba, "users": 0xe716, "user-plus": 0xe8fa,
  "log-out": 0xf3b1, "shield-check": 0xea18, "external-link": 0xe8a7,
  "sliders-horizontal": 0xe9e9, "hard-drive": 0xeda2, "heart": 0xeb51,
  "captions": 0xe7f0, "languages": 0xf2b7,
};

function fluentIcons() {
  const size = 48;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d")!;
  const draw = (code: number) => {
    context.clearRect(0, 0, size, size);
    context.font = `${size - 6}px "Segoe Fluent Icons", "Segoe MDL2 Assets"`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(String.fromCodePoint(code), size / 2, size / 2);
    return canvas.toDataURL();
  };
  // An unassigned code point shows what a missing glyph looks like.
  const missing = draw(0xf8f0);
  return Object.entries(fluent)
    .map(([name, code]) => [name, draw(code)])
    .filter(([, image]) => image !== missing);
}

function applyIcons(icons: string[][]) {
  const style = document.createElement("style");
  style.id = "system-symbols";
  style.textContent = icons
    .map(
      ([name, image]) =>
        `svg.lucide-${name}{background:currentColor;mask:url(${image}) center/contain no-repeat}svg.lucide-${name}>*{visibility:hidden}`,
    )
    .join("");
  document.head.append(style);
}

// Mac symbols come from AppleChrome.m. The other systems draw theirs here.
export function setupPlatform() {
  const agent = navigator.userAgent.toLowerCase();
  const root = document.documentElement.classList;
  const windows = agent.includes("windows");
  const linux = agent.includes("linux") && !agent.includes("android");
  root.toggle("platform-macos", agent.includes("mac"));
  root.toggle("platform-windows", windows);
  root.toggle("platform-linux", linux);
  if (!isNativeRuntime()) return;
  if (windows) {
    applyIcons(fluentIcons());
    // Mica needs Windows 11. Older versions keep an opaque window.
    const data = (
      navigator as Navigator & {
        userAgentData?: {
          getHighEntropyValues(
            hints: string[],
          ): Promise<{ platformVersion?: string }>;
        };
      }
    ).userAgentData;
    void data
      ?.getHighEntropyValues(["platformVersion"])
      .then(({ platformVersion }) =>
        root.toggle("mica", parseInt(platformVersion ?? "0") >= 13),
      );
  } else if (linux) {
    void invoke<Record<string, string>>("system_icons")
      .then((icons) => applyIcons(Object.entries(icons)))
      .catch(() => undefined);
  }
}
