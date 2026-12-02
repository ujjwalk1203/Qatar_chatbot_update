import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../../auth/AuthContext.jsx";
import { useAppState } from "../../hooks/useAppState.js";
import { api } from "../../services/api.js";
import { reviewChecks } from "../../services/workflow.js";
import { useAsyncAction } from "../../hooks/useAsyncAction.js";
import { mapFeatures, requestsById, operatorName } from "../../services/selectors.js";
import { can } from "../../domain/permissions.js";
import { BLOCKS_MANHOLE_DATES } from "../../domain/constants.js";
import { MapWorkspace } from "../../map/MapWorkspace.jsx";
import { CrossSectionView } from "../../components/CrossSectionView.jsx";
import { ManholeLayoutView } from "../../components/ManholeLayoutView.jsx";
import { ErrorBox, Notice, StatusBadge, SlaBadge } from "../../components/Status.jsx";
import { IconClose, IconLock, IconUnlock, IconCheck, IconBan, IconEdit, IconBack, IconFlag, IconInspection } from "../../components/icons.js";
import { RequestProgress, RequestSummary, HistoryTimeline, Conversation, Attachments } from "../common/RequestDetails.jsx";
import { navigate } from "../../router.jsx";
import { formatDateTime } from "../../domain/dates.js";
import { t, tx } from "../../i18n/index.js";

// CRA review workspace (tender 3.4.3 - 3.4.7): auto-zoom to the request,
// capacity/feasibility checks, cross-section and manhole views, decisions.
export function ReviewPage({ params }) {
  const { user } = useAuth();
  const state = useAppState();
  const mapRef = useRef(null);
  const req = state.requests.find((r) => r.id === params.id);
  const [selection, setSelection] = useState([]);
  const [symbology, setSymbology] = useState("requests");
  const features = useMemo(() => mapFeatures(state, user, symbology), [state, user, symbology]);
  const assets = useMemo(() => (req ? (req.type === "DUCT_RESERVATION" ? [...req.ductIds, ...req.manholeIds] : req.manholeIds) : []), [req]);

  useEffect(() => {
    if (!req) return;
    setSelection(assets);
    let n = 0;
    const t = setInterval(() => {
      if (mapRef.current?.ready || ++n > 40) {
        clearInterval(t);
        mapRef.current?.zoomToAssets(assets);
      }
    }, 250);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.id]);

  if (!req) return <div className="page"><Notice tone="critical">{t("Request {id} was not found.", { id: params.id })}</Notice></div>;

  return (
    <MapWorkspace ref={mapRef} features={features} selection={selection} onSelectionChange={setSelection} symbologyModes={SYMBOLOGY} symbology={symbology} onSymbology={setSymbology}>
      {/* key: a fresh panel per request, so tabs, remarks and the shown span never carry over */}
      <ReviewPanel key={req.id} req={req} user={user} state={state} mapRef={mapRef} />
    </MapWorkspace>
  );
}

const SYMBOLOGY = {
  requests: { label: "Reservation status" },
  status: { label: "Network status" },
  operator: { label: "Usage by operator" },
  lifecycle: { label: "Project lifecycle" },
};

function ReviewPanel({ req, user, state, mapRef }) {
  const rules = state.rules;
  const byId = useMemo(() => requestsById(state), [state]);
  const checks = useMemo(() => reviewChecks(state, req.id), [state, req.id]);
  const [tab, setTab] = useState(req.type === "DUCT_RESERVATION" ? "section" : "layout");
  const [ductId, setDuctId] = useState(req.ductIds?.[0]);
  const [mhId, setMhId] = useState(req.manholeIds?.[0]);
  const [remarks, setRemarks] = useState("");
  const [override, setOverride] = useState("");
  const { run, busy, error, setError } = useAsyncAction();
  const canReview = can(user, "request:review");
  const canOverride = can(user, "request:override");
  const open = ["SUBMITTED", "UNDER_REVIEW"].includes(req.status);
  const lockedByOther = req.lockedBy && req.lockedBy.id !== user.id;
  const duct = state.network.ducts.find((d) => d.assetId === ductId);
  const inspections = state.inspections.filter((i) => i.requestId === req.id);
  const history = state.audit.filter((a) => a.entityId === req.id).slice(-8).reverse();

  const accessWindows = (id) =>
    state.requests
      .filter((r) => r.type === "MANHOLE_ACCESS" && BLOCKS_MANHOLE_DATES.includes(r.status))
      .flatMap((r) => r.windows.filter((w) => w.manholeId === id).map((w) => ({ ...w, id: r.id })));

  const decide = (decision) =>
    run(() => api.decide(user, req.id, { decision, remarks, override: override ? { justification: override } : null }), {
      success: { APPROVE: t("{id} approved", { id: req.id }), REJECT: t("{id} rejected", { id: req.id }), REVISION: t("Modification requested"), RETURN: t("Returned to operator"), ESCALATE: t("Escalated to supervisors") }[decision],
      onDone: () => { setRemarks(""); setOverride(""); },
    });

  return (
    <aside className="workpanel wide" aria-label={t("Review {id}", { id: req.id })}>
      <header>
        <button className="icon-btn" aria-label={t("Back to queue")} onClick={() => navigate("/cra/queue")}>
          <IconBack size={18} className="flip-rtl" />
        </button>
        <h2>
          <span className="id">{req.id}</span> <span className="muted small">{t(operatorName(req.operator))}</span>
        </h2>
        <button className="icon-btn" aria-label={t("Close")} onClick={() => navigate("/cra/queue")}>
          <IconClose size={18} />
        </button>
      </header>
      <div className="body">
        <RequestProgress request={req} />
        <div className="btn-row">
          <StatusBadge status={req.status} />
          <SlaBadge request={req} rules={rules} />
          {req.escalated && <span className="badge critical"><IconFlag size={12} /> {t("Escalated by {name}", { name: req.escalated.by })}</span>}
        </div>

        {open && canReview && (
          <div className="btn-row">
            {!req.assignedTo || !req.lockedBy ? (
              <button className="btn small" onClick={() => run(() => api.startReview(user, req.id), { success: t("Review started - request locked for the operator") })}>
                <IconLock size={15} /> {t("Start review & lock")}
              </button>
            ) : (
              <span className="small muted">
                {t("Assigned to {name}", { name: req.assignedTo.name })}
                {req.lockedBy ? `${t(", ")}${t("locked {date}", { date: formatDateTime(req.lockedBy.at) })}` : ""}
              </span>
            )}
            {req.lockedBy && (
              <button className="btn small ghost" onClick={() => run(() => api.setRequestLock(user, req.id, false), { success: t("Request unlocked") })}>
                <IconUnlock size={15} /> {t("Unlock")}
              </button>
            )}
          </div>
        )}
        {lockedByOther && <Notice tone="info">{t("{name} is reviewing this request.", { name: req.lockedBy.name })}</Notice>}

        <section className="stack" style={{ gap: 8 }}>
          <h3>{t("Rule checks")}</h3>
          {checks.ok ? (
            <Notice tone="good">{t("Capacity, route and date rules all pass at review time.")}</Notice>
          ) : (
            <ErrorBox error={{ message: t("This request breaks CRA rules"), details: checks.issues }} />
          )}
          {req.override && <Notice tone="warning">{t("Override by {name}:", { name: req.override.by })} {req.override.justification}</Notice>}
        </section>

        <section>
          <div className="tabs">
            {req.type === "DUCT_RESERVATION" && <button className={tab === "section" ? "on" : ""} onClick={() => setTab("section")}>{t("Duct cross-section")}</button>}
            <button className={tab === "layout" ? "on" : ""} disabled={!req.manholeIds?.length} onClick={() => setTab("layout")}>{t("Manhole layout")}</button>
          </div>
          {tab === "section" && duct && (
            <>
              <div className="chips" style={{ marginBottom: 8 }}>
                {(req.ductIds || []).map((id) => (
                  <button key={id} className="chip" style={{ paddingInlineEnd: 8, cursor: "pointer", borderColor: id === ductId ? "var(--maroon)" : undefined }} onClick={() => { setDuctId(id); mapRef.current?.flash([id]); }}>
                    {id} {checks.byDuct[id] != null && <span className="muted">{Math.round(checks.byDuct[id])}%</span>}
                  </button>
                ))}
              </div>
              <CrossSectionView duct={duct} user={user} requestsById={byId} threshold={rules.allowedUtilizationPct} highlightRequestId={req.id} />
              <p className="small muted" style={{ margin: "6px 0 0" }}>{t("Cables of this request are outlined in orange. Hover a cable to see its operator and reservation.")}</p>
            </>
          )}
          {tab === "layout" && mhId && (
            <>
              <div className="chips" style={{ marginBottom: 8 }}>
                {(req.manholeIds || []).map((id) => (
                  <button key={id} className="chip" style={{ paddingInlineEnd: 8, cursor: "pointer", borderColor: id === mhId ? "var(--maroon)" : undefined }} onClick={() => { setMhId(id); mapRef.current?.flash([id]); }}>
                    {id}
                  </button>
                ))}
              </div>
              <ManholeLayoutView network={state.network} manholeId={mhId} user={user} requestsById={byId} threshold={rules.allowedUtilizationPct} accessWindows={accessWindows(mhId)} />
            </>
          )}
        </section>

        <section className="stack" style={{ gap: 8 }}>
          <h3>{t("Request")}</h3>
          <RequestSummary request={req} rules={rules} showOperator />
        </section>

        {req.pendingChange && canReview && <ChangeDecision req={req} user={user} />}
        {req.status === "COMPLETION_NOTICE" && canReview && <CompletionDecision req={req} user={user} />}

        {open && canReview && (
          <section className="stack" style={{ gap: 8 }}>
            <h3>{t("Decision")}</h3>
            <label className="field">
              <span>{rules.mandatoryRemarks ? t("Remarks (required)") : t("Remarks")}</span>
              <select className="input" defaultValue="" onChange={(e) => setRemarks(e.target.value)}>
                <option value="" disabled>{t("Standard remarks…")}</option>
                {rules.remarkPresets.map((p) => <option key={p} value={tx(p)}>{tx(p)}</option>)}
              </select>
              <textarea className="input" dir="auto" rows={3} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder={t("Remarks are recorded in the audit log and sent to the operator")} />
            </label>
            {!checks.ok && canOverride && (
              <label className="field">
                <span>{t("Supervisor override justification (to approve despite rule breaches)")}</span>
                <textarea className="input" dir="auto" rows={2} value={override} onChange={(e) => setOverride(e.target.value)} />
              </label>
            )}
            <ErrorBox error={error} />
            <div className="btn-row">
              <button className="btn good" disabled={busy || lockedByOther} onClick={() => decide("APPROVE")}>
                <IconCheck size={16} /> {t("Approve")}
              </button>
              <button className="btn danger" disabled={busy || lockedByOther} onClick={() => decide("REJECT")}>
                <IconBan size={16} /> {t("Reject")}
              </button>
              <button className="btn" disabled={busy || lockedByOther} onClick={() => decide("REVISION")}>
                <IconEdit size={16} /> {t("Request modification")}
              </button>
              <button className="btn" disabled={busy || lockedByOther} onClick={() => decide("RETURN")}>
                <IconBack size={16} className="flip-rtl" /> {t("Return to operator")}
              </button>
              {!canOverride && (
                <button className="btn" disabled={busy} onClick={() => decide("ESCALATE")}>
                  <IconFlag size={16} /> {t("Escalate")}
                </button>
              )}
            </div>
          </section>
        )}

        {["IN_SERVICE", "COMPLETED", "REJECTED", "EXPIRED"].includes(req.status) && canReview && (
          <div className="btn-row">
            <button className="btn" onClick={() => run(() => api.closeRequest(user, req.id, { remarks: "Work order closed" }), { success: t("{id} closed", { id: req.id }) })}>
              {t("Close work order")}
            </button>
          </div>
        )}

        <section className="stack" style={{ gap: 8 }}>
          <h3 className="btn-row" style={{ justifyContent: "space-between" }}>
            {t("Field inspections")}
            {can(user, "inspection:assign") && (
              <button className="btn small" onClick={() => run(() => api.createInspection(user, { requestId: req.id, assetIds: req.type === "DUCT_RESERVATION" ? req.ductIds : req.manholeIds, type: req.status === "COMPLETION_NOTICE" ? "As-built verification" : "Site inspection" }), { success: t("Inspection task created") })}>
                <IconInspection size={15} /> {t("Create task")}
              </button>
            )}
          </h3>
          {inspections.length === 0 ? (
            <p className="small muted" style={{ margin: 0 }}>{t("No inspections.")}</p>
          ) : (
            inspections.map((i) => (
              <div key={i.id} className="small">
                <a href="#/cra/inspections" className="id">{i.id}</a> {tx(i.type)} - {t(i.status.replace("_", " ").toLowerCase())}
                {t(", ")}
                {i.assignee ? i.assignee.name : t("unassigned")}
                {i.outcome ? ` - ${i.outcome === "NON_COMPLIANT" ? t("non-compliant") : t("compliant")}` : ""}
              </div>
            ))
          )}
        </section>

        <section className="stack" style={{ gap: 8 }}>
          <h3>{t("Messages with operator")}</h3>
          <Conversation comments={req.comments} onSend={(text) => api.addComment(user, req.id, text)} />
        </section>
        <section className="stack" style={{ gap: 8 }}>
          <h3>{t("Documents")}</h3>
          <Attachments files={req.attachments} />
        </section>
        <section className="stack" style={{ gap: 8 }}>
          <h3>{t("Status history")}</h3>
          <HistoryTimeline history={req.history} />
        </section>
        <section className="stack" style={{ gap: 4 }}>
          <h3>{t("Audit trail")}</h3>
          {history.map((a) => (
            <div key={a.id} className="small">
              <span className="muted">{formatDateTime(a.ts)}</span> {a.userName ? tx(a.userName) : ""}: {t(a.action.replace(/_/g, " ").toLowerCase())} {a.details && `- ${tx(a.details)}`}
            </div>
          ))}
        </section>
      </div>
    </aside>
  );
}

function ChangeDecision({ req, user }) {
  const [remarks, setRemarks] = useState("");
  const { run, busy, error } = useAsyncAction();
  const ch = req.pendingChange;
  return (
    <section className="stack" style={{ gap: 8 }}>
      <h3>{ch.kind === "EXTENSION" ? t("Extension request") : t("Date change request")}</h3>
      <Notice tone="info">
        {t("{name} on {date}:", { name: ch.by, date: formatDateTime(ch.at) })} {ch.reason}
        {ch.newEnd && ` - ${t("new end date {date}", { date: ch.newEnd })}`}
      </Notice>
      <textarea className="input" dir="auto" rows={2} placeholder={t("Remarks")} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
      <ErrorBox error={error} />
      <div className="btn-row">
        <button className="btn good" disabled={busy} onClick={() => run(() => api.decideChange(user, req.id, { approve: true, remarks }), { success: t("Change approved") })}>{t("Approve change")}</button>
        <button className="btn danger" disabled={busy} onClick={() => run(() => api.decideChange(user, req.id, { approve: false, remarks }), { success: t("Change declined") })}>{t("Decline")}</button>
      </div>
    </section>
  );
}

function CompletionDecision({ req, user }) {
  const [remarks, setRemarks] = useState("");
  const { run, busy, error } = useAsyncAction();
  return (
    <section className="stack" style={{ gap: 8 }}>
      <h3>{t("Completion notice")}</h3>
      <Notice tone="info">
        {t("{name} reported the work completed on {date}.", { name: req.completion?.by, date: req.completion?.completedOn })} {req.completion?.remarks}
      </Notice>
      <textarea className="input" dir="auto" rows={2} placeholder={t("Verification remarks (site visit, as-built check)")} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
      <ErrorBox error={error} />
      <button className="btn good" disabled={busy} onClick={() => run(() => api.verifyCompletion(user, req.id, { remarks }), { success: req.type === "DUCT_RESERVATION" ? t("Cables recorded as in service") : t("Work recorded as complete") })}>
        <IconCheck size={16} /> {req.type === "DUCT_RESERVATION" ? t("Verify and mark in service") : t("Verify work completed")}
      </button>
    </section>
  );
}
