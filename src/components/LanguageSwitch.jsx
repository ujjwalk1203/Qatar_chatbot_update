import { LANGS, setLang, t } from "../i18n/index.js";
import { useLang } from "../i18n/useLang.js";

/**
 * EN | ع toggle. Switching re-renders the whole app in the chosen language
 * and mirrors the layout for Arabic; the choice is remembered in the browser.
 */
export function LanguageSwitch({ variant = "topbar" }) {
  const lang = useLang();
  return (
    <div className={`lang-switch ${variant}`} role="group" aria-label={t("Language")}>
      {Object.values(LANGS).map((l) => (
        <button
          key={l.code}
          type="button"
          lang={l.code}
          className={lang === l.code ? "on" : ""}
          aria-pressed={lang === l.code}
          title={l.label}
          onClick={() => setLang(l.code)}
        >
          {variant === "full" ? l.label : l.short}
        </button>
      ))}
    </div>
  );
}
