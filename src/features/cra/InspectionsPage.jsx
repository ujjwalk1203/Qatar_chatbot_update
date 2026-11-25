import { useMemo, useState } from "react";
import { useAuth } from "../../auth/AuthContext.jsx";
import { useAppState } from "../../hooks/useAppState.js";
import { api } from "../../services/api.js";
import { useAsyncAction } from "../../hooks/useAsyncAction.js";
import { can } from "../../domain/permissions.js";
import { appConfig } from "../../config/appConfig.js";
import { formatDate, formatDateTime } from "../../domain/dates.js";
import { DataTable } from "../../components/DataTable.jsx";
import { Modal } from "../../components/Modal.jsx";
import { ErrorBox, Notice } from "../../components/Status.jsx";
import { FilePicker } from "../../components/FilePicker.jsx";
import { IconExternal, IconPlus, IconPrint, IconClose } from "../../components/icons.js";
import { exportHTML } from "../../services/exporters.js";
import { t, tx } from "../../i18n/index.js";

const statusText = (st) => t(st.replace("_", " ").toLowerCase());

const STATUS_TONE = { UNASSIGNED: "warning", ASSIGNED: "info", CORRECTIVE_ACTION: "critical", CLOSED: "good" };

// Field inspections and site acceptance (tender 3.4.7, 3.9). Field work is done
// in Survey123 on tablets; results sync back to the task.
export function InspectionsPage() {
  const { user } = useAuth();
  const state = useAppState();
  const [tab, setTab] = useState(user.role === "CRA_INSPECTOR" ? "mine" : "open");
  const [record, setRecord] = useState(null);
  const [creating, setCreating] = useState(false);
  const inspectors = state.users.filter((u) => u.role === "CRA_INSPECTOR" && u.active);

  const rows = useMemo(() => {
    const all = state.inspections.slice().reverse();
    if (tab === "mine") return all.filter((i) => i.assignee?.id === user.id && i.status !== "CLOSED");
    if (tab === "open") return all.filter((i) => i.status !== "CLOSED");
    return all;
  }, [state.inspections, tab, user.id]);

  const survey = (i) => {
    const base = appConfig.integrations.survey123FormUrl;
    if (!base || base.includes("<form-id>")) return null;
    return `${base}?field:inspection_id=${encodeURIComponent(i.id)}&field:request_id=${encodeURIComponent(i.requestId || "")}&field:assets=${encodeURIComponent(i.assetIds.join(","))}`;
  };

  const columns = [
    { key: "id", label: t("Task"), render: (i) => <span className="id">{i.id}</span> },
    { key: "type", label: t("Type"), filter: "select", value: (i) => tx(i.type) },
    { key: "requestId", label: t("Request"), filter: "text", render: (i) => (i.requestId ? <a href={`#/cra/review/${i.requestId}`} onClick={(e) => e.stopPropagation()}>{i.requestId}</a> : "-") },
    { key: "assets", label: t("Assets"), value: (i) => i.assetIds.join(", ") },
    { key: "dueDate", label: t("Due"), render: (i) => formatDate(i.dueDate) },
    { key: "assignee", label: t("Inspector"), filter: "select", value: (i) => i.assignee?.name || t("Unassigned") },
    { key: "status", label: t("Status"), filter: "select", value: (i) => statusText(i.status), render: (i) => <span className={`badge ${STATUS_TONE[i.status]}`}>{statusText(i.status)}</span> },
    {
      key: "act",
      label: "",
      sortable: false,
      render: (i) => (
        <span className="btn-row" onClick={(e) => e.stopPropagation()}>
          {can(user, "inspection:assign") && i.status === "UNASSIGNED" && (
            <select className="input" style={{ height: 28, width: 150 }} defaultValue="" onChange={(e) => api.assignInspection(user, i.id, e.target.value)} aria-label={t("Assign inspector")}>
              <option value="" disabled>{t("Assign…")}</option>
              {inspectors.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          )}
          {survey(i) && (
            <a className="btn small" href={survey(i)} target="_blank" rel="noopener">
              <IconExternal size={14} /> Survey123
            </a>
          )}
        </span>
      ),
    },
  ];

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1>{t("Field inspections")}</h1>
          <p>{t("Site supervision, as-built verification and snag lists. Inspectors complete the form in Survey123 on site; results and geotagged photos sync back here.")}</p>
        </div>
        {can(user, "inspection:assign") && (
          <button className="btn primary" onClick={() => setCreating(true)}>
            <IconPlus size={16} /> {t("New inspection task")}
          </button>
        )}
      </div>
      {!survey({ id: "", assetIds: [] }) && <Notice tone="info">{t("Set VITE_SURVEY123_FORM_URL to link tasks to CRA's Survey123 inspection form.")}</Notice>}
      <div className="tabs" style={{ marginTop: 12 }}>
        {[["mine", "My tasks"], ["open", "Open"], ["all", "All"]].map(([k, l]) => (
          <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{t(l)}</button>
        ))}
      </div>
      <DataTable columns={columns} rows={rows} onRowClick={(i) => setRecord(i.id)} emptyText={t("No inspection tasks.")} />
      {record && <InspectionDialog id={record} onClose={() => setRecord(null)} />}
      {creating && <CreateDialog onClose={() => setCreating(false)} />}
    </div>
  );
}

function InspectionDialog({ id, onClose }) {
  const { user } = useAuth();
  const state = useAppState();
  const ins = state.inspections.find((i) => i.id === id);
  const [outcome, setOutcome] = useState(ins.outcome || "");
  const [findings, setFindings] = useState(ins.findings || []);
  const [remarks, setRemarks] = useState(ins.remarks || "");
  const [draft, setDraft] = useState({ description: "", severity: "Medium", photos: [] });
  const { run, busy, error } = useAsyncAction();
  const canRecord = can(user, "inspection:record") && ins.status !== "CLOSED";

  const addFinding = () => {
    if (!draft.description.trim()) return;
    const asset = state.network.manholes.find((m) => ins.assetIds.includes(m.assetId)) || state.network.ducts.find((d) => ins.assetIds.includes(d.assetId));
    const coords = asset ? (Array.isArray(asset.coords[0]) ? asset.coords[0] : asset.coords) : null;
    setFindings([...findings, { ...draft, assetId: asset?.assetId, geotag: coords, at: new Date().toISOString() }]);
    setDraft({ description: "", severity: "Medium", photos: [] });
  };

  const printReport = () =>
    exportHTML(
      t("Inspection report {id} ({type})", { id: ins.id, type: tx(ins.type) }),
      findings.length ? findings : [{ description: t("No snags recorded"), severity: "-", assetId: ins.assetIds.join(", ") }],
      [
        { key: "assetId", label: t("Asset") },
        { key: "description", label: t("Snag / observation"), value: (f) => tx(f.description) },
        { key: "severity", label: t("Severity"), value: (f) => (f.severity === "-" ? "-" : t(f.severity)) },
        { key: "geotag", label: t("Location"), value: (f) => (f.geotag ? `${f.geotag[1].toFixed(6)}, ${f.geotag[0].toFixed(6)}` : "") },
        { key: "photos", label: t("Photos"), value: (f) => (f.photos || []).map((p) => p.name).join(", ") },
      ],
      `${ins.id}-snag-list.html`
    );

  return (
    <Modal
      wide
      title={`${ins.id} - ${tx(ins.type)}`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={printReport}>
            <IconPrint size={15} /> {t("Snag list report")}
          </button>
          {ins.status === "CORRECTIVE_ACTION" && can(user, "inspection:assign") && (
            <button className="btn good" onClick={() => run(() => api.closeInspection(user, ins.id, "Rectification verified"), { success: t("Inspection closed"), onDone: onClose })}>
              {t("Rectified - close")}
            </button>
          )}
          {canRecord && ins.status !== "CORRECTIVE_ACTION" && (
            <button className="btn primary" disabled={busy} onClick={() => run(() => api.recordInspection(user, ins.id, { outcome, findings, remarks }), { success: t("Inspection recorded"), onDone: onClose })}>
              {t("Save result")}
            </button>
          )}
        </>
      }
    >
      <dl className="kv">
        <dt>{t("Request")}</dt>
        <dd>{ins.requestId || "-"}</dd>
        <dt>{t("Assets")}</dt>
        <dd>{ins.assetIds.join(", ")}</dd>
        <dt>{t("Due")}</dt>
        <dd>{formatDate(ins.dueDate)}</dd>
        <dt>{t("Inspector")}</dt>
        <dd>{ins.assignee?.name || t("Unassigned")}</dd>
        {ins.inspectedAt && (
          <>
            <dt>{t("Inspected")}</dt>
            <dd>{t("{date} by {name}", { date: formatDateTime(ins.inspectedAt), name: ins.inspectedBy })}</dd>
          </>
        )}
      </dl>
      <div className="seg" role="group" aria-label={t("Outcome")}>
        {[["COMPLIANT", "Compliant"], ["NON_COMPLIANT", "Non-compliant"]].map(([k, l]) => (
          <button key={k} className={outcome === k ? "on" : ""} disabled={!canRecord} onClick={() => setOutcome(k)}>{t(l)}</button>
        ))}
      </div>
      <h3>{t("Snags / observations")}</h3>
      {findings.length === 0 && <p className="small muted" style={{ margin: 0 }}>{t("None recorded.")}</p>}
      {findings.map((f, i) => (
        <div key={i} className="chip" style={{ justifyContent: "space-between", borderRadius: 6, padding: "6px 8px" }}>
          <span>
            <strong>{t(f.severity)}</strong> - {tx(f.description)} {f.assetId && <span className="muted">({f.assetId})</span>} {f.photos?.length ? <span className="muted">{t(", ")}{t("{n} photo(s)", { n: f.photos.length })}</span> : null}
          </span>
          {canRecord && (
            <button aria-label={t("Remove snag")} onClick={() => setFindings(findings.filter((_, k) => k !== i))}>
              <IconClose size={12} />
            </button>
          )}
        </div>
      ))}
      {canRecord && (
        <div className="panel">
          <div className="body stack" style={{ gap: 8 }}>
            <div className="form-grid" style={{ gridTemplateColumns: "3fr 1fr" }}>
              <input className="input" dir="auto" placeholder={t("Describe the snag")} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
              <select className="input" value={draft.severity} onChange={(e) => setDraft({ ...draft, severity: e.target.value })}>
                {["Low", "Medium", "High", "Critical"].map((s) => <option key={s} value={s}>{t(s)}</option>)}
              </select>
            </div>
            <FilePicker rules={state.rules} files={draft.photos} onChange={(p) => setDraft({ ...draft, photos: p })} label={t("Add photos")} accept="image/*" />
            <button className="btn small" onClick={addFinding}>{t("Add snag")}</button>
          </div>
        </div>
      )}
      <label className="field">
        <span>{t("Remarks")}</span>
        <textarea className="input" dir="auto" value={remarks} onChange={(e) => setRemarks(e.target.value)} disabled={!canRecord} />
      </label>
      <ErrorBox error={error} />
    </Modal>
  );
}

function CreateDialog({ onClose }) {
  const { user } = useAuth();
  const state = useAppState();
  const [form, setForm] = useState({ requestId: "", assets: "", type: "Site inspection", dueDate: "", assigneeId: "" });
  const { run, busy, error } = useAsyncAction();
  const req = state.requests.find((r) => r.id === form.requestId);
  const assetIds = req ? (req.type === "DUCT_RESERVATION" ? req.ductIds : req.manholeIds) : form.assets.split(/[,\s]+/).filter(Boolean).map((s) => s.toUpperCase());
  return (
    <Modal
      title={t("New inspection task")}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>{t("Cancel")}</button>
          <button className="btn primary" disabled={busy || !assetIds.length} onClick={() => run(() => api.createInspection(user, { ...form, assetIds }), { success: t("Inspection task created"), onDone: onClose })}>
            {t("Create task")}
          </button>
        </>
      }
    >
      <label className="field">
        <span>{t("Request (optional)")}</span>
        <select className="input" value={form.requestId} onChange={(e) => setForm({ ...form, requestId: e.target.value })}>
          <option value="">{t("None - inspect assets")}</option>
          {state.requests.filter((r) => ["RESERVED", "APPROVED", "COMPLETION_NOTICE", "IN_SERVICE"].includes(r.status)).map((r) => <option key={r.id}>{r.id}</option>)}
        </select>
      </label>
      {!req && (
        <label className="field">
          <span>{t("Asset IDs")}</span>
          <input className="input" dir="ltr" placeholder="MH-1011, DS-0004" value={form.assets} onChange={(e) => setForm({ ...form, assets: e.target.value })} />
        </label>
      )}
      <div className="form-grid">
        <label className="field">
          <span>{t("Type")}</span>
          <select className="input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
            {["Site inspection", "Site supervision", "As-built verification", "Asset audit", "Non-compliance follow-up"].map((x) => <option key={x} value={x}>{t(x)}</option>)}
          </select>
        </label>
        <label className="field">
          <span>{t("Due date")}</span>
          <input className="input" type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} />
        </label>
        <label className="field">
          <span>{t("Inspector")}</span>
          <select className="input" value={form.assigneeId} onChange={(e) => setForm({ ...form, assigneeId: e.target.value })}>
            <option value="">{t("Assign later")}</option>
            {state.users.filter((u) => u.role === "CRA_INSPECTOR").map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </label>
      </div>
      <ErrorBox error={error} />
    </Modal>
  );
}
