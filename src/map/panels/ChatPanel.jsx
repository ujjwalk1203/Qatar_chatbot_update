import { useEffect, useRef, useState } from "react";
import { IconChat, IconClose, IconSend } from "../../components/icons.js";
import { useAppState } from "../../hooks/useAppState.js";
import { useAuth } from "../../auth/AuthContext.jsx";
import { answerQuery } from "../../domain/chat.js";
import { detectProvider, interpretQuery } from "../../services/chatbot.js";
import { appConfig } from "../../config/appConfig.js";
import { navigate } from "../../router.jsx";
import { isCra } from "../../domain/permissions.js";
import { t, tx } from "../../i18n/index.js";

const SUGGESTIONS = [
  "Pending reservations",
  "Available ducts in zone 60",
  "Conflicts",
  "Active work orders",
];

export function ChatPanel({ ctrl, onSelect, onClose }) {
  const state = useAppState();
  const { user } = useAuth();
  const provider = detectProvider(appConfig.integrations);
  const [msgs, setMsgs] = useState([
    { from: "bot", text: t('Ask me about ducts, manholes, requests or work orders. Try "pending reservations" or "show MH-1011".') },
  ]);
  const [text, setText] = useState("");
  const [ctx, setCtx] = useState(null);
  const [busy, setBusy] = useState(false);
  const end = useRef(null);
  const abortRef = useRef(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [msgs, busy]);

  const focusAssets = (assetIds) => {
    if (!assetIds?.length) return;
    try {
      onSelect?.(assetIds);
      ctrl.current?.zoomToAssets(assetIds);
    } catch {
      /* map view may still be initialising */
    }
  };

  const submitQuery = async (rawText) => {
    const q = rawText.trim();
    if (!q || busy) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setText("");
    setMsgs((m) => [...m, { from: "me", text: q }]);
    setBusy(true);
    try {
      const { parsed, error } = await interpretQuery({
        text: q,
        prev: ctx,
        state,
        user,
        integrations: appConfig.integrations,
        signal: controller.signal,
      });
      if (!mountedRef.current || controller.signal.aborted) return;

      const ans = answerQuery(parsed, state, user);
      setCtx(parsed);
      setMsgs((m) => [
        ...m,
        ...(error ? [{ from: "bot", text: t("AI unavailable ({error}) — using local search.", { error }), muted: true }] : []),
        { from: "bot", text: ans.text, items: ans.items },
      ]);
      focusAssets(ans.assetIds);
    } catch (err) {
      if (!mountedRef.current || controller.signal.aborted) return;
      setMsgs((m) => [
        ...m,
        { from: "bot", text: t("Something went wrong while processing that question. Please try again."), muted: true },
      ]);
      if (import.meta.env?.DEV) console.error("ChatPanel error:", err);
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  const ask = (e) => {
    e.preventDefault();
    submitQuery(text);
  };

  return (
    <section className="chat panel" aria-label={t("DMS assistant")} style={{ boxShadow: "var(--shadow)" }}>
      <header>
        <IconChat size={18} />
        <h3>{t("DMS assistant")}</h3>
        <span className="chat-badge">{provider ? `AI (${provider})` : t("Local")}</span>
        <button className="icon-btn" aria-label={t("Close assistant")} onClick={onClose}>
          <IconClose size={16} />
        </button>
      </header>
      <div className="msgs" aria-live="polite">
        {msgs.map((m, i) => (
          <div key={i} className={`msg ${m.from}${m.muted ? " muted" : ""}`} dir={m.from === "me" ? "auto" : undefined}>
            {m.text}
            {m.items?.length > 0 && (
              <ul className="result-list" style={{ marginTop: 6 }}>
                {m.items.map((it, k) => (
                  <li key={k}>
                    <button onClick={() => focusAssets(it.assetIds)}>
                      <div className="id small">{it.label}</div>
                      <div className="sub">{tx(it.sub)}</div>
                    </button>
                    {it.requestId && (
                      <button className="small" style={{ color: "var(--info)", padding: "0 8px 6px" }} onClick={() => navigate(isCra(user) ? `/cra/review/${it.requestId}` : `/operator/requests?id=${it.requestId}`)}>
                        {t("Open request")}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
        {msgs.length === 1 && (
          <div className="chat-chips">
            {SUGGESTIONS.map((s) => (
              <button key={s} type="button" className="chat-chip" onClick={() => submitQuery(t(s))}>
                {t(s)}
              </button>
            ))}
          </div>
        )}
        {busy && <div className="msg bot muted">{t("Thinking...")}</div>}
        <div ref={end} />
      </div>
      <form onSubmit={ask}>
        <input className="input" dir="auto" value={text} onChange={(e) => setText(e.target.value)} placeholder={t("Ask a question")} aria-label={t("Question")} disabled={busy} />
        <button className="btn primary" aria-label={t("Send")} disabled={busy || !text.trim()}>
          <IconSend size={16} className="flip-rtl" />
        </button>
      </form>
    </section>
  );
}
