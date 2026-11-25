import { useMemo, useState } from "react";
import { useAuth } from "../../auth/AuthContext.jsx";
import { useAppState } from "../../hooks/useAppState.js";
import { api } from "../../services/api.js";
import { useAsyncAction } from "../../hooks/useAsyncAction.js";
import { can, isCra } from "../../domain/permissions.js";
import { WO_STAGES, PROGRESS_STEPS, LIFECYCLE } from "../../domain/constants.js";
import { formatDate, formatDateTime } from "../../domain/dates.js";
import { ProgressStepper, ErrorBox, Notice } from "../../components/Status.jsx";
import { Modal } from "../../components/Modal.jsx";
import { DataTable } from "../../components/DataTable.jsx";
import { IconImport, IconUpload, IconMap, IconCheck, IconBan } from "../../components/icons.js";
import { navigate } from "../../router.jsx";
import { t, tx } from "../../i18n/index.js";

const STEP = { DD: 0, UNDER_CONSTRUCTION: 1, CONSTRUCTION_COMPLETE: 3, WO_COMPLETE: 5 };
const stageLabel = (s) => {
  const label = WO_STAGES.find((x) => x.code === s)?.label;
  return label ? t(label) : s;
};

// Government duct infrastructure lifecycle: Detailed Design -> Construction ->
// As-Built -> In place (tender 3.2) with the CRA progress status indicator.
export function WorkOrdersPage() {
  const { user } = useAuth();
  const state = useAppState();
  const [openId, setOpenId] = useState(state.workOrders.find((w) => w.stage !== "WO_COMPLETE")?.id);
  const [importing, setImporting] = useState(false);
  const wo = state.workOrders.find((w) => w.id === openId);

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1>{t("Infrastructure work orders")}</h1>
          <p>{t("New government ducts from Ashghal move from detailed design through construction to as-built. Operators can only request space once a work order is complete and its assets are In Place.")}</p>
        </div>
        {can(user, "workorder:manage") && (
          <button className="btn primary" onClick={() => setImporting(true)}>
            <IconImport size={16} /> {t("Import design (DWG)")}
          </button>
        )}
      </div>

      <div className="stack" style={{ gap: 10 }}>
        {state.workOrders.map((w) => {
          const pending = w.pendingUpdates.filter((u) => u.status === "PENDING").length;
          return (
            <button key={w.id} className="user-card" style={{ borderColor: w.id === openId ? "var(--maroon)" : undefined }} onClick={() => setOpenId(w.id)}>
              <span className="btn-row" style={{ justifyContent: "space-between" }}>
                <span>
                  <span className="id">{w.id}</span> {tx(w.name)}
                </span>
                <span className="small muted">
                  {w.projectId} - {tx(w.consultant)}
                  {pending > 0 && <span className="badge warning" style={{ marginInlineStart: 8 }}>{t("{n} update(s) to review", { n: pending })}</span>}
                </span>
              </span>
              <span style={{ marginTop: 8, overflowX: "auto" }}>
                <ProgressStepper steps={PROGRESS_STEPS.map((x) => t(x))} current={STEP[w.stage]} />
              </span>
            </button>
          );
        })}
      </div>

      {wo && <WorkOrderDetail wo={wo} user={user} state={state} />}
      {importing && <ImportDesignDialog onClose={(woId) => { setImporting(false); if (woId) setOpenId(woId); }} />}
    </div>
  );
}

function WorkOrderDetail({ wo, user, state }) {
  const [dialog, setDialog] = useState(null);
  const { run, busy, error } = useAsyncAction();
  const assets = useMemo(
    () => [...state.network.manholes, ...state.network.ducts].filter((a) => a.projectId === wo.projectId),
    [state.network, wo.projectId]
  );
  const manage = can(user, "workorder:manage");
  const progress = can(user, "workorder:progress");
  const next = { DD: "UNDER_CONSTRUCTION", UNDER_CONSTRUCTION: "CONSTRUCTION_COMPLETE", CONSTRUCTION_COMPLETE: "WO_COMPLETE" }[wo.stage];
  const nextLabel = t({ UNDER_CONSTRUCTION: "Start construction (assets to PDA)", CONSTRUCTION_COMPLETE: "Mark construction complete", WO_COMPLETE: "Complete work order (assets In Place)" }[next]);

  return (
    <section className="panel" style={{ marginTop: 18 }}>
      <header>
        <h2>
          {wo.id} - {tx(wo.name)}
        </h2>
        <span className="badge info">{stageLabel(wo.stage)}</span>
      </header>
      <div className="body stack" style={{ gap: 16 }}>
        <div className="btn-row">
          <button className="btn small" onClick={() => navigate(`${isCra(user) ? "/cra" : "/external"}/map?project=${wo.projectId}`)}>
            <IconMap size={15} /> {t("Show on map")}
          </button>
          {progress && ["DD", "UNDER_CONSTRUCTION"].includes(wo.stage) && (
            <button className="btn small" onClick={() => setDialog("update")}>
              <IconUpload size={15} /> {t("Submit construction update")}
            </button>
          )}
          {progress && ["UNDER_CONSTRUCTION", "CONSTRUCTION_COMPLETE"].includes(wo.stage) && (
            <button className="btn small" onClick={() => setDialog("asbuilt")}>
              <IconUpload size={15} /> {t("Upload as-built (SHP / DWG)")}
            </button>
          )}
          {manage && next && (
            <button className="btn small primary" disabled={busy} onClick={() => run(() => api.transitionWorkOrder(user, wo.id, next, ""), { success: `${wo.id}: ${stageLabel(next)}` })}>
              {nextLabel}
            </button>
          )}
        </div>
        <ErrorBox error={error} />
        {wo.stage !== "WO_COMPLETE" && <Notice tone="info">{t("Operators cannot request duct space or manhole access on these assets until the work order is complete.")}</Notice>}
        <dl className="kv">
          <dt>{t("Project")}</dt>
          <dd>{wo.projectId}</dd>
          <dt>{t("Consultant / contractor")}</dt>
          <dd>{tx(wo.consultant)}</dd>
          <dt>{t("Edit version")}</dt>
          <dd className="small">{wo.version} {t("(branch version; approved edits are reconciled and posted to DEFAULT)")}</dd>
          <dt>{t("Created")}</dt>
          <dd>{t("{date} by {name}", { date: formatDateTime(wo.createdAt), name: wo.createdBy })}</dd>
          {wo.archivedAt && (
            <>
              <dt>{t("Archived")}</dt>
              <dd>{formatDate(wo.archivedAt)}</dd>
            </>
          )}
        </dl>

        {wo.pendingUpdates.length > 0 && (
          <div className="stack" style={{ gap: 8 }}>
            <h3>{t("Construction updates (change detection)")}</h3>
            {wo.pendingUpdates.slice().reverse().map((u) => (
              <div key={u.id} className="panel">
                <header>
                  <h3>
                    {u.id} - {u.by} <span className="muted small">{formatDateTime(u.at)}</span>
                  </h3>
                  <span className={`badge ${u.status === "POSTED" ? "good" : u.status === "REJECTED" ? "critical" : "warning"}`}>{u.status === "POSTED" ? t("Posted to DEFAULT") : t(u.status.toLowerCase())}</span>
                </header>
                <div className="body stack" style={{ gap: 8 }}>
                  {u.fileName && <div className="small">{t("Revised drawing overlay:")} <strong>{u.fileName}</strong></div>}
                  {u.notes && <div className="small">{tx(u.notes)}</div>}
                  {u.changes.length > 0 && (
                    <div className="table-wrap">
                      <table className="data">
                        <thead>
                          <tr><th>{t("Asset")}</th><th>{t("Attribute")}</th><th>{t("Approved (DEFAULT)")}</th><th>{t("Submitted")}</th></tr>
                        </thead>
                        <tbody>
                          {u.changes.map((c, i) => (
                            <tr key={i}>
                              <td className="id">{c.assetId}</td>
                              <td>{t("Construction progress")}</td>
                              <td className="num">{c.from}%</td>
                              <td className="num" style={{ color: "var(--info)", fontWeight: 600 }}>{c.to}%</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {u.status === "PENDING" && manage && (
                    <div className="btn-row">
                      <button className="btn small good" onClick={() => run(() => api.reviewConstructionUpdate(user, wo.id, u.id, true, "Verified against site photos"), { success: t("Update reconciled and posted") })}>
                        <IconCheck size={14} /> {t("Approve & post")}
                      </button>
                      <button className="btn small danger" onClick={() => run(() => api.reviewConstructionUpdate(user, wo.id, u.id, false, "Does not match approved design"), { success: t("Update rejected") })}>
                        <IconBan size={14} /> {t("Reject")}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="stack" style={{ gap: 8 }}>
          <h3>{t("Submissions and validation reports")}</h3>
          {wo.submissions.map((s) => (
            <div key={s.id} className="small">
              <strong>{tx(s.kind)}</strong> - {s.fileName}{t(", ")}{t("{date} by {name}", { date: formatDateTime(s.at), name: s.by })}
              {s.report && (
                <>
                  {" "}
                  <span className={`badge ${s.report.errors ? "critical" : s.report.warnings ? "warning" : "good"}`}>
                    {t("{errors} errors, {warnings} warnings", { errors: s.report.errors, warnings: s.report.warnings })}
                  </span>
                  {s.report.checks.length > 0 && (
                    <ul style={{ margin: "4px 0", paddingInlineStart: 18 }}>
                      {s.report.checks.map((c, i) => (
                        <li key={i}>
                          {c.assetId} - {tx(c.check)}: {tx(c.message)}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </div>
          ))}
        </div>

        <div className="stack" style={{ gap: 8 }}>
          <h3>{t("Assets ({n})", { n: assets.length })}</h3>
          <DataTable
            rowKey="assetId"
            rows={assets}
            columns={[
              { key: "assetId", label: t("Asset"), render: (a) => <span className="id">{a.assetId}</span> },
              { key: "type", label: t("Type"), value: (a) => (a.assetType === "DUCT" ? t("{class} span", { class: tx(a.ductClass) }) : tx(a.mhType)) },
              { key: "street", label: t("Street"), value: (a) => tx(a.street) },
              { key: "lifecycle", label: t("Status"), value: (a) => t(LIFECYCLE[a.lifecycle].label) },
              {
                key: "progressPct",
                label: t("Progress"),
                render: (a) => (
                  <span className="btn-row" style={{ gap: 6 }}>
                    <span style={{ width: 80, height: 8, background: "var(--line)", borderRadius: 4, display: "inline-block" }}>
                      <span style={{ display: "block", height: 8, width: `${a.progressPct}%`, background: a.progressPct === 100 ? "var(--good)" : "#e0661f", borderRadius: 4 }} />
                    </span>
                    <span className="num small">{a.progressPct}%</span>
                  </span>
                ),
              },
            ]}
          />
        </div>

        <div className="stack" style={{ gap: 6 }}>
          <h3>{t("History")}</h3>
          {wo.history.slice().reverse().map((h, i) => (
            <div key={i} className="small">
              <span className="muted">{formatDateTime(h.ts)}</span> {stageLabel(h.stage)} - {tx(h.by)}{h.note ? `: ${tx(h.note)}` : ""}
            </div>
          ))}
        </div>
      </div>
      {dialog === "update" && <ConstructionUpdateDialog wo={wo} assets={assets} onClose={() => setDialog(null)} />}
      {dialog === "asbuilt" && <AsBuiltDialog wo={wo} onClose={() => setDialog(null)} />}
    </section>
  );
}

function ImportDesignDialog({ onClose }) {
  const { user } = useAuth();
  const [form, setForm] = useState({ name: "", consultant: "Ashghal - Roads Projects Dept.", fileName: "" });
  const [report, setReport] = useState(null);
  const { run, busy, error } = useAsyncAction();
  return (
    <Modal
      title={t("Design Import Tool")}
      onClose={() => onClose(report?.woId)}
      footer={
        report ? (
          <button className="btn primary" onClick={() => onClose(report.woId)}>{t("Open work order")}</button>
        ) : (
          <>
            <button className="btn" onClick={() => onClose()}>{t("Cancel")}</button>
            <button className="btn primary" disabled={busy} onClick={() => run(() => api.importDesign(user, form), { onDone: setReport })}>
              {t("Convert & validate")}
            </button>
          </>
        )
      }
    >
      {!report ? (
        <>
          <p className="muted" style={{ margin: 0 }}>
            {t("Converts the layers of a standard CRA AutoCAD design into Utility Network ducts and manholes, validates them and creates a Design work order. New assets get the status Planned Add (PLA).")}
          </p>
          <label className="field">
            <span>{t("Project name")}</span>
            <input className="input" dir="auto" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </label>
          <label className="field">
            <span>{t("Consultant")}</span>
            <input className="input" dir="auto" value={form.consultant} onChange={(e) => setForm({ ...form, consultant: e.target.value })} />
          </label>
          <label className="field">
            <span>{t("Design drawing (DWG)")}</span>
            <input className="input" type="file" accept=".dwg" style={{ paddingTop: 5 }} onChange={(e) => setForm({ ...form, fileName: e.target.files[0]?.name || "" })} />
            <span className="hint">{t("In this prototype the conversion is simulated; production runs it on the server with ArcPy / Data Interoperability.")}</span>
          </label>
          <ErrorBox error={error} />
        </>
      ) : (
        <>
          <Notice tone={report.report.errors ? "critical" : "good"}>
            {t("{wo} created for {project}: {total} features converted, {errors} errors, {warnings} warnings.", { wo: report.woId, project: report.projectId, total: report.report.total, errors: report.report.errors, warnings: report.report.warnings })}
          </Notice>
          <ul style={{ margin: 0, paddingInlineStart: 18 }} className="small">
            {report.report.categories.map((c) => {
              const n = report.report.checks.filter((x) => x.check === c);
              return <li key={c}>{tx(c)}: {n.length ? n.map((x) => `${x.assetId} ${tx(x.message)}`).join(t("; ")) : t("passed")}</li>;
            })}
          </ul>
        </>
      )}
    </Modal>
  );
}

function ConstructionUpdateDialog({ wo, assets, onClose }) {
  const { user } = useAuth();
  const [progress, setProgress] = useState(Object.fromEntries(assets.map((a) => [a.assetId, a.progressPct])));
  const [fileName, setFileName] = useState("");
  const [notes, setNotes] = useState("");
  const { run, busy, error } = useAsyncAction();
  return (
    <Modal
      wide
      title={t("Construction update - {id}", { id: wo.id })}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>{t("Cancel")}</button>
          <button className="btn primary" disabled={busy} onClick={() => run(() => api.submitConstructionUpdate(user, wo.id, { fileName, progress, notes }), { success: t("Update sent to CRA for review"), onDone: onClose })}>
            {t("Submit for CRA review")}
          </button>
        </>
      }
    >
      <p className="muted" style={{ margin: 0 }}>{t("Changes are kept in the work-order version until CRA approves them; only then do DMS users see them.")}</p>
      <label className="field">
        <span>{t("Revised DD / shop drawing (optional)")}</span>
        <input className="input" type="file" accept=".dwg,.pdf" style={{ paddingTop: 5 }} onChange={(e) => setFileName(e.target.files[0]?.name || "")} />
      </label>
      <div className="table-wrap" style={{ maxHeight: 300 }}>
        <table className="data">
          <thead><tr><th>{t("Asset")}</th><th>{t("Street")}</th><th>{t("Progress %")}</th></tr></thead>
          <tbody>
            {assets.map((a) => (
              <tr key={a.assetId}>
                <td className="id">{a.assetId}</td>
                <td>{tx(a.street)}</td>
                <td>
                  <input className="input num" type="number" min="0" max="100" style={{ width: 90, height: 28 }} value={progress[a.assetId]} onChange={(e) => setProgress({ ...progress, [a.assetId]: e.target.value })} aria-label={t("{id} progress", { id: a.assetId })} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <label className="field">
        <span>{t("Notes")}</span>
        <textarea className="input" dir="auto" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <ErrorBox error={error} />
    </Modal>
  );
}

function AsBuiltDialog({ wo, onClose }) {
  const { user } = useAuth();
  const [fileName, setFileName] = useState("");
  const [report, setReport] = useState(null);
  const { run, busy, error } = useAsyncAction();
  return (
    <Modal
      title={t("As-built submission - {id}", { id: wo.id })}
      onClose={onClose}
      footer={
        report ? (
          <button className="btn primary" onClick={onClose}>{t("Done")}</button>
        ) : (
          <>
            <button className="btn" onClick={onClose}>{t("Cancel")}</button>
            <button className="btn primary" disabled={busy} onClick={() => run(() => api.uploadAsBuilt(user, wo.id, { fileName }), { onDone: setReport })}>
              {t("Upload & validate")}
            </button>
          </>
        )
      }
    >
      {!report ? (
        <>
          <p className="muted" style={{ margin: 0 }}>{t("Runs the same checks as the design stage: topology, attribute completeness and connectivity.")}</p>
          <input className="input" type="file" accept=".zip,.shp,.dwg" style={{ paddingTop: 5 }} onChange={(e) => setFileName(e.target.files[0]?.name || "")} />
          <ErrorBox error={error} />
        </>
      ) : (
        <Notice tone={report.errors ? "critical" : "good"}>
          {report.errors ? t("{n} errors must be fixed before construction can be marked complete.", { n: report.errors }) : t("As-built validated ({total} features, {warnings} warnings). CRA can now mark construction complete.", { total: report.total, warnings: report.warnings })}
        </Notice>
      )}
    </Modal>
  );
}
