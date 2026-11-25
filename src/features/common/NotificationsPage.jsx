import { useMemo, useState } from "react";
import { useAuth } from "../../auth/AuthContext.jsx";
import { useAppState } from "../../hooks/useAppState.js";
import { notificationsFor } from "../../services/selectors.js";
import { api } from "../../services/api.js";
import { formatDateTime } from "../../domain/dates.js";
import { navigate } from "../../router.jsx";
import { isCra } from "../../domain/permissions.js";
import { t, tx, getLang } from "../../i18n/index.js";

export function NotificationsPage() {
  const { user } = useAuth();
  const state = useAppState();
  const [tab, setTab] = useState("inbox");
  const notes = useMemo(() => notificationsFor(state, user), [state, user]);
  const myEmails = useMemo(
    () => state.emails.filter((e) => isCra(user) || e.to.includes(user.email) || e.to.some((t) => t.includes(user.operator?.toLowerCase() ?? "@@"))).slice().reverse(),
    [state.emails, user]
  );

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1>{t("Notifications")}</h1>
          <p>{t("In-system alerts and the e-mails sent for your requests.")}</p>
        </div>
        <button className="btn" onClick={() => api.markNotificationsRead(user, notes.map((n) => n.id))}>
          {t("Mark all as read")}
        </button>
      </div>
      <div className="tabs">
        <button className={tab === "inbox" ? "on" : ""} onClick={() => setTab("inbox")}>{t("In-system alerts ({n})", { n: notes.length })}</button>
        <button className={tab === "email" ? "on" : ""} onClick={() => setTab("email")}>{t("E-mail log ({n})", { n: myEmails.length })}</button>
      </div>
      {tab === "inbox" ? (
        <div className="panel">
          <ul className="result-list" style={{ padding: 6 }}>
            {notes.length === 0 && <li className="empty">{t("Nothing yet.")}</li>}
            {notes.map((n) => (
              <li key={n.id}>
                <button
                  onClick={() => {
                    api.markNotificationsRead(user, [n.id]);
                    if (n.link) navigate(n.link.replace(/^#/, ""));
                  }}
                  style={{ fontWeight: n.readBy.includes(user.id) ? 400 : 600 }}
                >
                  <div>{tx(n.title)}</div>
                  <div className="sub">{n.body ? `${tx(n.body)} - ` : ""}{formatDateTime(n.ts)}</div>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="stack">
          {myEmails.length === 0 && <div className="empty">{t("No e-mails.")}</div>}
          {myEmails.slice(0, 60).map((e) => (
            <div key={e.id} className="panel">
              <header>
                <h3 dir="auto">{e.subject}</h3>
                <span className="small muted">{formatDateTime(e.ts)}</span>
              </header>
              <div className="body">
                <div className="small muted">{t("To:")} <span dir="ltr">{e.to.join(", ")}</span></div>
                {getLang() !== "en" && <p className="small muted" style={{ margin: "6px 0 0" }}>{t("E-mails are shown exactly as sent.")}</p>}
                <pre dir="auto" style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", margin: "8px 0 0" }}>{e.body}</pre>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
