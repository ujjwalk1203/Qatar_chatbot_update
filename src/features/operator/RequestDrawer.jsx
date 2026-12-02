import { useEffect, useState } from "react";
import { useAuth } from "../../auth/AuthContext.jsx";
import { useAppState } from "../../hooks/useAppState.js";
import { api } from "../../services/api.js";
import { useAsyncAction } from "../../hooks/useAsyncAction.js";
import { Modal } from "../../components/Modal.jsx";
import { FilePicker } from "../../components/FilePicker.jsx";
import { ErrorBox, Notice } from "../../components/Status.jsx";
import { IconClose, IconMap, IconEdit, IconBan, IconCheck, IconClock, IconBlockage, IconUpload } from "../../components/icons.js";
import { RequestProgress, RequestSummary, HistoryTimeline, Conversation, Attachments } from "../common/RequestDetails.jsx";
import { navigate } from "../../router.jsx";
import { toISODate, formatDate } from "../../domain/dates.js";
import { t, tx } from "../../i18n/index.js";

// Request details for the operator, with the post-approval actions (tender 3.3.5, 3.3.6)
export function RequestDrawer({ request: r, onClose }) {
  const { user } = useAuth();
  const state = useAppState();
  const [dialog, setDialog] = useState(null);
  const inspections = state.inspections.filter((i) => i.requestId === r.id && i.outcome);
  const isRes = r.type === "DUCT_RESERVATION";
  const approved = isRes ? r.status === "RESERVED" : r.status === "APPROVED";
  const canCancel = ["SUBMITTED", "REVISION_REQUIRED"].includes(r.status) && !r.lockedBy;

  // Esc closes the details (unless a dialog opened from here is still open - Esc closes that first)
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "Escape" || dialog || document.querySelector(".modal")) return;
      onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialog, onClose]);

  return (
    <aside className="drawer" aria-label={t("Request {id}", { id: r.id })}>
      <header>
        <div className="grow">
          <div className="id" style={{ fontSize: 18 }}>{r.id}</div>
          <div style={{ marginTop: 8 }}>
            <RequestProgress request={r} />
          </div>
        </div>
        <button className="icon-btn" aria-label={t("Close")} onClick={onClose}>
          <IconClose size={20} />
        </button>
      </header>
      <div className="body">
        {r.lockedBy && <Notice tone="info">{t("Locked by CRA - {name} is reviewing this request. It can't be changed or cancelled until the review is finished.", { name: r.lockedBy.name })}</Notice>}
        {r.status === "REVISION_REQUIRED" && <Notice tone="warning">{t("CRA asked for changes:")} <em>{tx(r.history.at(-1)?.note)}</em></Notice>}
        {r.pendingChange && (
          <Notice tone="info">
            {t(r.pendingChange.kind === "EXTENSION" ? "Your extension request is waiting for CRA:" : "Your change request is waiting for CRA:")} {r.pendingChange.reason}
          </Notice>
        )}
        {r.status === "RESERVED" && r.expiresAt && new Date(r.expiresAt) - new Date() < 30 * 86400000 && (
          <Notice tone="warning">{t("This reservation expires on {date}. Install the cables and send the completion notice, or request an extension.", { date: formatDate(r.expiresAt) })}</Notice>
        )}

        <div className="btn-row no-print">
          <button className="btn small" onClick={() => navigate(`/operator/map?focus=${r.id}`)}>
            <IconMap size={15} /> {t("Show on map")}
          </button>
          {r.status === "REVISION_REQUIRED" && (
            <button className="btn small primary" onClick={() => navigate(`/operator/map?revise=${r.id}`)}>
              <IconEdit size={15} /> {t("Revise and resubmit")}
            </button>
          )}
          {approved && (
            <>
              <button className="btn small good" onClick={() => setDialog("complete")}>
                <IconCheck size={15} /> {t("Work completed / in-service notice")}
              </button>
              <button className="btn small" onClick={() => setDialog("change")} disabled={!!r.pendingChange}>
                <IconClock size={15} /> {isRes ? t("Request extension") : t("Change dates")}
              </button>
              <button className="btn small" onClick={() => navigate(`/operator/map?task=blockage&focus=${r.id}`)}>
                <IconBlockage size={15} /> {t("Report blockage")}
              </button>
            </>
          )}
          <button className="btn small" onClick={() => setDialog("upload")}>
            <IconUpload size={15} /> {t("Upload document")}
          </button>
          {canCancel && (
            <button className="btn small danger" onClick={() => setDialog("cancel")}>
              <IconBan size={15} /> {t("Cancel request")}
            </button>
          )}
        </div>

        <section className="stack" style={{ gap: 8 }}>
          <h3>{t("Details")}</h3>
          <RequestSummary request={r} rules={state.rules} />
        </section>

        {inspections.length > 0 && (
          <section className="stack" style={{ gap: 8 }}>
            <h3>{t("CRA inspections")}</h3>
            {inspections.map((i) => (
              <div key={i.id} className={`alert ${i.outcome === "NON_COMPLIANT" ? "critical" : "good"}`}>
                <div>
                  <strong>{i.id}</strong> {tx(i.type)}: {i.outcome === "NON_COMPLIANT" ? t("corrective action required") : t("compliant")}
                  {i.findings.length > 0 && (
                    <ul>
                      {i.findings.map((f, k) => (
                        <li key={k}>
                          {tx(f.description)} ({t(f.severity)})
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ))}
          </section>
        )}

        <section className="stack" style={{ gap: 8 }}>
          <h3>{t("Messages with CRA")}</h3>
          <Conversation comments={r.comments} onSend={(text) => api.addComment(user, r.id, text)} />
        </section>

        <section className="stack" style={{ gap: 8 }}>
          <h3>{t("Documents")}</h3>
          <Attachments files={r.attachments} />
        </section>

        <section className="stack" style={{ gap: 8 }}>
          <h3>{t("Status history")}</h3>
          <HistoryTimeline history={r.history} />
        </section>
      </div>

      {dialog === "complete" && <CompletionDialog request={r} onClose={() => setDialog(null)} />}
      {dialog === "change" && <ChangeDialog request={r} onClose={() => setDialog(null)} />}
      {dialog === "cancel" && <CancelDialog request={r} onClose={() => setDialog(null)} />}
      {dialog === "upload" && <UploadDialog request={r} onClose={() => setDialog(null)} />}
    </aside>
  );
}

function CompletionDialog({ request: r, onClose }) {
  const { user } = useAuth();
  const state = useAppState();
  const [form, setForm] = useState({ completedOn: toISODate(new Date()), remarks: "", attachments: [] });
  const { run, busy, error } = useAsyncAction();
  return (
    <Modal
      title={r.type === "DUCT_RESERVATION" ? t("In-service notification") : t("Work completed notice")}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>{t("Cancel")}</button>
          <button className="btn primary" disabled={busy} onClick={() => run(() => api.submitCompletionNotice(user, r.id, form), { success: t("Completion notice sent to CRA"), onDone: onClose })}>
            {t("Send to CRA")}
          </button>
        </>
      }
    >
      <p className="muted" style={{ margin: 0 }}>
        {r.type === "DUCT_RESERVATION"
          ? t("CRA verifies the work (and may visit the site) before recording the cables as in service.")
          : t("CRA verifies the work (and may visit the site) before recording the work as complete.")}
      </p>
      <label className="field">
        <span>{t("Date completed")}</span>
        <input className="input" type="date" value={form.completedOn} onChange={(e) => setForm({ ...form, completedOn: e.target.value })} />
      </label>
      <label className="field">
        <span>{t("Remarks")}</span>
        <textarea className="input" dir="auto" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} />
      </label>
      <FilePicker rules={state.rules} files={form.attachments} onChange={(f) => setForm({ ...form, attachments: f })} label={t("Attach as-built drawings / records")} category="As-built" />
      <ErrorBox error={error} />
    </Modal>
  );
}

function ChangeDialog({ request: r, onClose }) {
  const { user } = useAuth();
  const isRes = r.type === "DUCT_RESERVATION";
  const [form, setForm] = useState({ kind: isRes ? "EXTENSION" : "DATES", reason: "", newEnd: r.windows?.[0]?.end || "" });
  const { run, busy, error } = useAsyncAction();
  const state = useAppState();
  return (
    <Modal
      title={isRes ? t("Request an extension") : t("Request new dates")}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>{t("Cancel")}</button>
          <button className="btn primary" disabled={busy} onClick={() => run(() => api.requestChange(user, r.id, form), { success: t("Request sent to CRA"), onDone: onClose })}>
            {t("Send request")}
          </button>
        </>
      }
    >
      {isRes ? (
        <p className="muted" style={{ margin: 0 }}>{t("An approved extension adds {n} months to the reservation.", { n: state.rules.extensionMonths })}</p>
      ) : (
        <label className="field">
          <span>{t("New end date")}</span>
          <input className="input" type="date" value={form.newEnd} onChange={(e) => setForm({ ...form, newEnd: e.target.value })} />
        </label>
      )}
      <label className="field">
        <span>{t("Reason")}</span>
        <textarea className="input" dir="auto" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
      </label>
      <ErrorBox error={error} />
    </Modal>
  );
}

function CancelDialog({ request: r, onClose }) {
  const { user } = useAuth();
  const [reason, setReason] = useState("");
  const { run, busy, error } = useAsyncAction();
  return (
    <Modal
      title={t("Cancel {id}?", { id: r.id })}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>{t("Keep request")}</button>
          <button className="btn danger" disabled={busy} onClick={() => run(() => api.cancelRequest(user, r.id, reason), { success: t("{id} cancelled", { id: r.id }), onDone: onClose })}>
            {t("Cancel request")}
          </button>
        </>
      }
    >
      <p style={{ margin: 0 }}>{t("The duct space held for this request is released for other operators.")}</p>
      <label className="field">
        <span>{t("Reason (optional)")}</span>
        <input className="input" dir="auto" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <ErrorBox error={error} />
    </Modal>
  );
}

function UploadDialog({ request: r, onClose }) {
  const { user } = useAuth();
  const state = useAppState();
  const [files, setFiles] = useState([]);
  const [category, setCategory] = useState("Supporting");
  const { run, busy, error } = useAsyncAction();
  return (
    <Modal
      title={t("Upload documents")}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>{t("Cancel")}</button>
          <button
            className="btn primary"
            disabled={busy || !files.length}
            onClick={() => run(async () => { for (const f of files) await api.addAttachment(user, r.id, { ...f, category }); }, { success: t("Documents uploaded"), onDone: onClose })}
          >
            {t("Upload")}
          </button>
        </>
      }
    >
      <label className="field">
        <span>{t("Document type")}</span>
        <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
          {["Supporting", "As-built", "Method statement", "Drawing", "Photo"].map((c) => (
            <option key={c} value={c}>{t(c)}</option>
          ))}
        </select>
      </label>
      <FilePicker rules={state.rules} files={files} onChange={setFiles} />
      <p className="small muted" style={{ margin: 0 }}>{t("Files with the same name are kept as new versions.")}</p>
      <ErrorBox error={error} />
    </Modal>
  );
}
