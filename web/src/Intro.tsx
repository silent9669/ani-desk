import { useEffect } from "react";
import { LOGO_SRC } from "./components";

const seenKey = "ani-desk:intro";
export function introPending() {
  try {
    return !sessionStorage.getItem(seenKey);
  } catch {
    return false;
  }
}

/** The clapperboard claps once per launch. Any click or key skips it. */
export function Intro({ onDone }: { onDone?: () => void }) {
  useEffect(() => {
    if (!onDone) return;
    function finish() {
      try {
        sessionStorage.setItem(seenKey, "1");
      } catch {
        // Without session storage the intro is not shown at all.
      }
      onDone!();
    }
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(finish, still ? 600 : 2300);
    window.addEventListener("pointerdown", finish);
    window.addEventListener("keydown", finish);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerdown", finish);
      window.removeEventListener("keydown", finish);
    };
  }, [onDone]);
  return (
    <div className={onDone ? "intro intro-play" : "intro"} role="status" aria-label="Opening ani-desk">
      <div className="intro-mark">
        <img className="intro-body" src={LOGO_SRC} alt="" />
        <img className="intro-arm" src={LOGO_SRC} alt="" />
        <i className="intro-flash" />
      </div>
      <div className="intro-name" aria-hidden="true">
        {[..."ani-desk"].map((letter, i) => (
          <span key={i} style={{ animationDelay: `${0.92 + i * 0.035}s` }}>
            {letter}
          </span>
        ))}
      </div>
    </div>
  );
}
