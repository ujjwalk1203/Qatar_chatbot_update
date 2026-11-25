import { useId, useState } from "react";
import { IconEye, IconEyeOff, IconCheck, IconClose } from "./icons.js";
import { PASSWORD_RULES } from "../auth/passwordPolicy.js";
import { t } from "../i18n/index.js";

/** Password input with a show / hide button. */
export function PasswordInput({ label, value, onChange, autoComplete = "current-password", autoFocus, invalid, describedBy, name }) {
  const [show, setShow] = useState(false);
  const id = useId();
  return (
    <label className="field" htmlFor={id}>
      <span>{label}</span>
      <span className="password-wrap">
        <input
          id={id}
          name={name}
          className={`input ${invalid ? "invalid" : ""}`}
          type={show ? "text" : "password"}
          dir="ltr"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          autoFocus={autoFocus}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          spellCheck={false}
        />
        <button type="button" className="icon-btn reveal" onClick={() => setShow((s) => !s)} aria-label={show ? t("Hide password") : t("Show password")} aria-pressed={show}>
          {show ? <IconEyeOff size={17} /> : <IconEye size={17} />}
        </button>
      </span>
    </label>
  );
}

/** Live checklist of the password rules. */
export function PasswordChecklist({ password, id }) {
  return (
    <ul className="pw-rules" id={id} aria-label={t("Password rules")}>
      {PASSWORD_RULES.map((r) => {
        const ok = r.test(password || "");
        return (
          <li key={r.id} className={ok ? "ok" : ""}>
            {ok ? <IconCheck size={13} aria-hidden="true" /> : <IconClose size={13} aria-hidden="true" />}
            <span>{t(r.label)}</span>
            <span className="sr-only">{ok ? t("met") : t("not met")}</span>
          </li>
        );
      })}
    </ul>
  );
}
