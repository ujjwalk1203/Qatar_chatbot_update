import { useEffect, useRef, useState } from "react";
import { IconChat, IconClose, IconSend } from "../../components/icons.js";
import { useAppState } from "../../hooks/useAppState.js";
import { useAuth } from "../../auth/AuthContext.jsx";
import { parseQuery, answerQuery } from "../../domain/chat.js";
import { appConfig } from "../../config/appConfig.js";
import { navigate } from "../../router.jsx";
import { isCra } from "../../domain/permissions.js";
import { t, tx } from "../../i18n/index.js";

// NLP assistant (tender 3.4.8). If VITE_CHATBOT_ENDPOINT is set, the question
// is sent to the language-model service, which returns the structured intent;
// otherwise the built-in parser is used. Results are always filtered by the
// signed-in user's role, then selected and highlighted on the map.
async function interpret(text, prev) {
  const url = appConfig.integrations.chatbotEndpoint;
  if (url) {
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, context: prev }) });
      if (res.ok) return await res.json();
    } catch {
      /* fall back to the local parser */
    }
  }
  return parseQuery(text, prev);
}

export function ChatPanel({ ctrl, onSelect, onClose }) {
  const state = useAppState();
  const { user } = useAuth();
  const [msgs, setMsgs] = useState([{ from: "bot", text: t('Ask me about ducts, manholes, requests or work orders. Try "pending reservations" or "show MH-1011".') }]);
  const [text, setText] = useState("");
  const [ctx, setCtx] = useState(null);
  const end = useRef(null);
  useEffect(() => end.current?.scrollIntoView({ block: "end" }), [msgs]);

  const ask = async (e) => {
    e.preventDefault();
    const q = text.trim();
    if (!q) return;
    setText("");
    setMsgs((m) => [...m, { from: "me", text: q }]);
    const parsed = await interpret(q, ctx);
    const ans = answerQuery(parsed, state, user);
    setCtx(parsed);
    setMsgs((m) => [...m, { from: "bot", text: ans.text, items: ans.items }]);
    if (ans.assetIds.length) {
      onSelect?.(ans.assetIds);
      ctrl.current?.zoomToAssets(ans.assetIds);
    }
  };

  const openItem = (it) => {
    if (it.assetIds?.length) {
      onSelect?.(it.assetIds);
      ctrl.current?.zoomToAssets(it.assetIds);
    }
  };

  return (
    <section className="chat panel" aria-label={t("DMS assistant")} style={{ boxShadow: "var(--shadow)" }}>
      <header>
        <IconChat size={18} />
        <h3>{t("DMS assistant")}</h3>
        <button className="icon-btn" aria-label={t("Close assistant")} onClick={onClose}>
          <IconClose size={16} />
        </button>
      </header>
      <div className="msgs" aria-live="polite">
        {msgs.map((m, i) => (
          <div key={i} className={`msg ${m.from}`} dir={m.from === "me" ? "auto" : undefined}>
            {m.text}
            {m.items?.length > 0 && (
              <ul className="result-list" style={{ marginTop: 6 }}>
                {m.items.map((it, k) => (
                  <li key={k}>
                    <button onClick={() => openItem(it)}>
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
        <div ref={end} />
      </div>
      <form onSubmit={ask}>
        <input className="input" dir="auto" value={text} onChange={(e) => setText(e.target.value)} placeholder={t("Ask a question")} aria-label={t("Question")} />
        <button className="btn primary" aria-label={t("Send")}>
          <IconSend size={16} className="flip-rtl" />
        </button>
      </form>
    </section>
  );
}
