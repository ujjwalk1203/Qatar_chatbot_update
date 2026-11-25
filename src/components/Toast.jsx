import { createContext, useCallback, useContext, useState } from "react";
import { IconGood, IconInfo, IconWarning } from "./icons.js";
import { tx } from "../i18n/index.js";

const ToastContext = createContext(() => {});

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const push = useCallback((text, tone = "info") => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4200);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className="toast">
            {t.tone === "good" ? <IconGood color="#7be09b" /> : t.tone === "warning" ? <IconWarning color="#ffd23f" /> : <IconInfo />}
            {tx(t.text)}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
