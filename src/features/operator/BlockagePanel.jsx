import { useState } from "react";
import { api } from "../../services/api.js";
import { useAsyncAction } from "../../hooks/useAsyncAction.js";
import { FilePicker } from "../../components/FilePicker.jsx";
import { ErrorBox } from "../../components/Status.jsx";
import { IconClose } from "../../components/icons.js";
import { t } from "../../i18n/index.js";

// Blockage / obstruction report (tender 2.4.1, 3.3.6)
export function BlockagePanel({ user, state, selection, onClose }) {
  const [form, setForm] = useState({ requestId: "", description: "", attachments: [] });
  const { run, busy, error } = useAsyncAction();
  const myApproved = state.requests.filter((r) => r.operator === user.operator && ["RESERVED", "APPROVED"].includes(r.status));
  const myOpen = state.blockages.filter((b) => b.operator === user.operator);

  return (
    <aside className="workpanel" aria-label={t("Report a blockage")}>
      <header>
        <h2>{t("Report a blockage")}</h2>
        <button className="icon-btn" aria-label={t("Close")} onClick={onClose}>
          <IconClose size={18} />
        </button>
      </header>
      <div className="body">
        <p className="small muted" style={{ margin: 0 }}>
          {t("Select the blocked duct spans or manholes on the map. CRA coordinates repairs with Ashghal and confirms the status.")}
        </p>
        <div className="chips">
          {selection.length === 0 ? <span className="small muted">{t("Nothing selected yet.")}</span> : selection.map((id) => <span key={id} className="chip" style={{ paddingInlineEnd: 8 }}>{id}</span>)}
        </div>
        <label className="field">
          <span>{t("Related request (optional)")}</span>
          <select className="input" value={form.requestId} onChange={(e) => setForm({ ...form, requestId: e.target.value })}>
            <option value="">{t("None")}</option>
            {myApproved.map((r) => (
              <option key={r.id} value={r.id}>
                {r.id}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>{t("What did you find?")}</span>
          <textarea className="input" dir="auto" rows={4} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder={t("e.g. rodding failed 35 m from MH-1025, bore collapsed")} />
        </label>
        <FilePicker rules={state.rules} files={form.attachments} onChange={(f) => setForm({ ...form, attachments: f })} label={t("Attach photos")} accept="image/*,.pdf" />
        <ErrorBox error={error} />
        {myOpen.length > 0 && (
          <div className="stack" style={{ gap: 4 }}>
            <h3>{t("Your blockage reports")}</h3>
            {myOpen.map((b) => (
              <div key={b.id} className="small">
                <span className="id">{b.id}</span> {b.assetIds.join(", ")} - <span className={`badge ${b.status === "RESOLVED" ? "good" : b.status === "CONFIRMED" ? "serious" : "info"}`}>{t(b.status.toLowerCase())}</span>
              </div>
            ))}
          </div>
        )}
      </div>
      <footer>
        <button
          className="btn primary"
          disabled={busy}
          onClick={() => run(() => api.reportBlockage(user, { ...form, assetIds: selection }), { success: (r) => t("Blockage {id} reported to CRA", { id: r.id }), onDone: () => setForm({ requestId: "", description: "", attachments: [] }) })}
        >
          {t("Send report")}
        </button>
      </footer>
    </aside>
  );
}
