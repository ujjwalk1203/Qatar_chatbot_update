import { useRef, useState } from "react";
import { IconAttach, IconClose } from "./icons.js";
import { t } from "../i18n/index.js";

/**
 * Picks files and checks them against CRA's size and type policy (tender 3.8).
 * The prototype keeps only file metadata; production uploads to the CRA
 * document management system and stores the returned document ID.
 */
export function FilePicker({ rules, files, onChange, accept, label, category }) {
  const ref = useRef(null);
  const [error, setError] = useState("");

  const onPick = (e) => {
    const picked = [...e.target.files];
    const bad = [];
    const ok = [];
    for (const f of picked) {
      const ext = f.name.split(".").pop().toLowerCase();
      if (!rules.allowedFileTypes.includes(ext)) bad.push(t("{file}: .{ext} files are not accepted", { file: f.name, ext }));
      else if (f.size > rules.maxFileSizeMb * 1024 * 1024) bad.push(t("{file}: larger than {mb} MB", { file: f.name, mb: rules.maxFileSizeMb }));
      else ok.push({ name: f.name, size: f.size, type: f.type || ext, category });
    }
    setError(bad.join(t("; ")));
    onChange([...(files || []), ...ok]);
    e.target.value = "";
  };

  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="btn-row">
        <button type="button" className="btn small" onClick={() => ref.current?.click()}>
          <IconAttach size={15} /> {label ?? t("Attach files")}
        </button>
        <span className="small muted">
          {t("Up to {mb} MB.", { mb: rules.maxFileSizeMb })} <span dir="ltr">{rules.allowedFileTypes.slice(0, 8).join(", ")}…</span>
        </span>
        <input ref={ref} type="file" multiple hidden accept={accept} onChange={onPick} />
      </div>
      {error && <div className="small" style={{ color: "var(--critical)" }}>{error}</div>}
      {files?.length > 0 && (
        <div className="chips">
          {files.map((f, i) => (
            <span className="chip" key={i}>
              {f.name} <span className="muted">({t("{n} KB", { n: (f.size / 1024).toFixed(0) })})</span>
              <button type="button" aria-label={t("Remove {file}", { file: f.name })} onClick={() => onChange(files.filter((_, j) => j !== i))}>
                <IconClose size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
