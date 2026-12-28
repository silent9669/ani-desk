import type { SyntheticEvent } from "react";

export const LOGO_SRC = "/logo.png";

export function EmptyPanel({ title, compact = false }: { title: string; compact?: boolean }) {
  return (
    <div className={compact ? "empty-panel compact" : "empty-panel"}>
      <h2>{title}</h2>
    </div>
  );
}

export function showLogoFallback(event: SyntheticEvent<HTMLImageElement>) {
  const image = event.currentTarget;
  if (image.dataset.fallbackApplied === "true") return;
  image.dataset.fallbackApplied = "true";
  image.src = LOGO_SRC;
  image.classList.add("media-fallback");
}

export function IconButton({
  label,
  className,
  onClick,
  children,
}: {
  label: string;
  className?: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button className={className ? `icon-button ${className}` : "icon-button"} onClick={onClick} aria-label={label} title={label}>
      {children}
    </button>
  );
}

export function plainDescription(value?: string | null): string {
  if (!value) return "";
  const withBreaks = value.replace(/<br\s*\/?>/gi, "\n");
  if (typeof DOMParser === "undefined") {
    return withBreaks.replace(/<[^>]+>/g, "").replace(/&lt;br\s*\/??&gt;/gi, "\n").trim();
  }
  const document = new DOMParser().parseFromString(withBreaks, "text/html");
  return (document.body.textContent || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
