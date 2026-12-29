import { useState } from "react";
import { Check } from "lucide-react";
import { defaultLook, type Look } from "./Captions";
import { LOGO_SRC } from "./components";
import { readSetting, saveSetting } from "./shelf";
import type { Group } from "./sources";

type Choice<T extends string> = [T, string];
function Segments<T extends string>({ label, options, value, onChange }: {
  label: string;
  options: Choice<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="setup-row">
      <span>{label}</span>
      <div className="setup-segments" role="radiogroup" aria-label={label}>
        {options.map(([id, name]) => (
          <button key={id} role="radio" aria-checked={value === id} onClick={() => onChange(id)}>{name}</button>
        ))}
      </div>
    </div>
  );
}

export function Setup<Theme extends string, Scale extends string>({
  language, onLanguage, themes, theme, onTheme, scales, scale, onScale, onDone,
}: {
  language: Group;
  onLanguage: (language: Group) => void;
  themes: Choice<Theme>[];
  theme: Theme;
  onTheme: (theme: Theme) => void;
  scales: Choice<Scale>[];
  scale: Scale;
  onScale: (scale: Scale) => void;
  onDone: () => void;
}) {
  const [step, setStep] = useState(0);
  const [look, setLook] = useState<Look>(() => ({ ...defaultLook, ...readSetting<Partial<Look>>("captionLook", {}) }));
  const [auto, setAuto] = useState(() => !!readSetting("autoCaptions", ""));
  const vietnamese = language === "vietnamese";

  function restyle(change: Partial<Look>) {
    const next = { ...look, ...change };
    setLook(next);
    saveSetting("captionLook", next);
  }
  function translate(on: boolean, group = language) {
    setAuto(on);
    saveSetting("autoCaptions", on ? (group === "vietnamese" ? "vi" : "en") : "");
  }

  const lines = vietnamese ? ["The night is still young.", "Đêm vẫn còn dài."] : ["夜はまだ若い。", "The night is still young."];
  const steps = [
    <div className="setup-languages" role="radiogroup" aria-label="Language" key="language">
      {([["english", "English"], ["vietnamese", "Tiếng Việt"]] as Choice<Group>[]).map(([id, name]) => (
        <button key={id} role="radio" aria-checked={language === id} onClick={() => {
          onLanguage(id);
          if (auto) translate(true, id);
        }}>
          {name}{language === id && <Check size={20} />}
        </button>
      ))}
    </div>,
    <div className="setup-captions" key="captions">
      <div className="setup-scene" aria-hidden="true">
        <div className={`caption-layer ${look.place === "top" ? "at-top" : ""}`} data-back={look.back} style={{ fontSize: 19 * look.size / 100 }}>
          <p><span>{auto ? lines.join("\n") : lines[0]}</span></p>
        </div>
      </div>
      <Segments label="Auto-translate" options={[["on", "On"], ["off", "Off"]]} value={auto ? "on" : "off"} onChange={(value) => translate(value === "on")} />
      <Segments label="Position" options={[["bottom", "Bottom"], ["top", "Top"]]} value={look.place} onChange={(place) => restyle({ place })} />
      <Segments label="Background" options={[["shadow", "Shadow"], ["box", "Box"]]} value={look.back} onChange={(back) => restyle({ back })} />
      <label className="setup-row">
        <span>Size</span>
        <input type="range" min={70} max={200} step={10} value={look.size} onChange={(event) => restyle({ size: Number(event.target.value) })} />
      </label>
    </div>,
    <div className="setup-captions" key="look">
      <Segments label="Theme" options={themes} value={theme} onChange={onTheme} />
      <Segments label="Size" options={scales} value={scale} onChange={onScale} />
    </div>,
  ];
  const titles = ["Which language do you watch in?", "How should captions look?", "Make it yours"];
  const last = step === steps.length - 1;

  return (
    <div className="setup" data-tauri-drag-region="">
      <section role="dialog" aria-modal="true" aria-labelledby="setup-title">
        <header>
          <i className="brand-mark"><img src={LOGO_SRC} alt="" /></i>
          <button onClick={onDone}>Skip</button>
        </header>
        <h1 id="setup-title">{titles[step]}</h1>
        {steps[step]}
        <footer>
          <button disabled={!step} onClick={() => setStep(step - 1)}>Back</button>
          <span role="img" aria-label={`Step ${step + 1} of ${steps.length}`}>
            {steps.map((_, i) => <i key={i} className={i === step ? "active" : ""} />)}
          </span>
          <button className="primary" onClick={() => last ? onDone() : setStep(step + 1)}>{last ? "Start watching" : "Continue"}</button>
        </footer>
      </section>
    </div>
  );
}
