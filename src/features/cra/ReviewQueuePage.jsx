import { useMemo, useState } from "react";
import { useAuth } from "../../auth/AuthContext.jsx";
import { useAppState } from "../../hooks/useAppState.js";
import { api } from "../../services/api.js";
import { useAsyncAction } from "../../hooks/useAsyncAction.js";
import { can } from "../../domain/permissions.js";
import { STATUS, REQUEST_TYPES, OPERATORS } from "../../domain/constants.js";
import { slaState } from "../../domain/requests.js";
import { formatDate, formatDateTime } from "../../domain/dates.js";
import { DataTable } from "../../components/DataTable.jsx";
import { StatusBadge, SlaBadge, ErrorBox, Notice } from "../../components/Status.jsx";
import { Modal } from "../../components/Modal.jsx";
import { IconLock, IconFlag } from "../../components/icons.js";
import { navigate } from "../../router.jsx";
import { t, tx, getLang } from "../../i18n/index.js";

const TABS = [
  ["pending", "Pending review"],
  ["completion", "Completion notices"],
  ["changes", "Change requests"],
  ["blockages", "Blockage reports"],
  ["all", "All requests"],
];

// CRA review queue (tender 3.4.3, 3.4.11, 3.5 bulk processing)
export function ReviewQueuePage({ query }) {
  const { user } = useAuth();
  const state = useAppState();
  const [tab, setTab] = useState(query.tab || "pending");
  const [selected, setSelected] = useState([]);
  const [bulk, setBulk] = useState(null);

  const lists = useMemo(() => {
    const sorted = state.requests.slice().sort((a, b) => (a.submittedAt < b.submittedAt ? -1 : 1));
    return {
      pending: sorted.filter((r) => ["SUBMITTED", "UNDER_REVIEW"].includes(r.status)),
      completion: sorted.filter((r) => r.status === "COMPLETION_NOTICE"),
      changes: sorted.filter((r) => r.pendingChange),
      all: sorted.slice().reverse(),
      blockages: state.blockages,
    };
  }, [state.requests, state.blockages]);

  const breached = lists.pending.filter((r) => slaState(r, state.rules)?.state === "breached").length;
  const mine = lists.pending.filter((r) => r.assignedTo?.id === user.id).length;

  const columns = [
    { key: "id", label: t("Request"), filter: "text", render: (r) => <span className="id">{r.id}</span> },
    { key: "operator", label: t("Operator"), filter: "select", value: (r) => t(OPERATORS[r.operator].name) },
    { key: "type", label: t("Type"), filter: "select", value: (r) => t(REQUEST_TYPES[r.type]) },
    { key: "status", label: t("Status"), filter: "select", value: (r) => t(STATUS[r.status].label), render: (r) => <StatusBadge status={r.status} /> },
    { key: "submittedAt", label: t("Submitted"), value: (r) => r.submittedAt, render: (r) => formatDate(r.submittedAt) },
    { key: "scope", label: t("Scope"), value: (r) => (r.type === "DUCT_RESERVATION" ? (r.ductIds.length === 1 ? t("1 span") : t("{n} spans", { n: r.ductIds.length })) : t("{n} MH", { n: r.manholeIds.length })) },
    { key: "sla", label: t("SLA"), value: (r) => slaState(r, state.rules)?.hoursLeft ?? 9e9, render: (r) => <SlaBadge request={r} rules={state.rules} compact /> },
    { key: "assigned", label: t("Reviewer"), filter: "select", value: (r) => r.assignedTo?.name || t("Unassigned") },
    {
      key: "flags",
      label: "",
      sortable: false,
      render: (r) => (
        <span className="btn-row" style={{ gap: 4 }}>
          {r.lockedBy && <IconLock size={15} title={t("Locked by {name}", { name: r.lockedBy.name })} />}
          {r.escalated && <IconFlag size={15} color="var(--critical)" title={t("Escalated")} />}
          {r.pendingChange && <span className="badge info">{r.pendingChange.kind === "EXTENSION" ? t("Extension") : t("Change")}</span>}
        </span>
      ),
    },
  ];

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1>{t("Review queue")}</h1>
          <p>
            {t("{n} requests waiting for CRA review, {mine} assigned to you", { n: lists.pending.length, mine })}
            {breached > 0 && <strong style={{ color: "var(--critical)" }}>{t(", ")}{t("{n} past the {days}-working-day SLA", { n: breached, days: state.rules.slaReviewWorkingDays })}</strong>}
            {t(".")}
          </p>
        </div>
      </div>
      <div className="tabs">
        {TABS.map(([k, l]) => (
          <button key={k} className={tab === k ? "on" : ""} onClick={() => { setTab(k); setSelected([]); }}>
            {t(l)} ({k === "blockages" ? lists.blockages.filter((b) => b.status === "OPEN").length : lists[k].length})
          </button>
        ))}
      </div>

      {tab === "blockages" ? (
        <Blockages user={user} blockages={lists.blockages} />
      ) : (
        <>
          {can(user, "request:bulk") && tab === "pending" && (
            <div className="table-tools">
              <span className="small muted">{t("{n} selected", { n: selected.length })}</span>
              <button className="btn small" disabled={!selected.length} onClick={() => setBulk("START_REVIEW")}>{t("Start review")}</button>
              <button className="btn small" disabled={!selected.length} onClick={() => setBulk("ASSIGN")}>{t("Assign to reviewer")}</button>
              <button className="btn small good" disabled={!selected.length} onClick={() => setBulk("APPROVE")}>{t("Approve")}</button>
              <button className="btn small danger" disabled={!selected.length} onClick={() => setBulk("REJECT")}>{t("Reject")}</button>
            </div>
          )}
          <DataTable
            columns={columns}
            rows={lists[tab]}
            selectable={can(user, "request:bulk") && tab === "pending"}
            selected={selected}
            onSelectedChange={setSelected}
            onRowClick={(r) => navigate(`/cra/review/${r.id}`)}
            initialSort={tab === "pending" ? { key: "sla", dir: "asc" } : undefined}
            emptyText={t("Nothing waiting here.")}
          />
        </>
      )}
      {bulk && <BulkDialog action={bulk} ids={selected} onClose={(done) => { setBulk(null); if (done) setSelected([]); }} />}
    </div>
  );
}

function BulkDialog({ action, ids, onClose }) {
  const { user } = useAuth();
  const state = useAppState();
  const [remarks, setRemarks] = useState("");
  const [assignee, setAssignee] = useState("");
  const [results, setResults] = useState(null);
  const { run, busy, error } = useAsyncAction();
  const reviewers = state.users.filter((u) => ["CRA_REVIEWER", "CRA_SUPERVISOR"].includes(u.role) && u.active);
  const title = t({ START_REVIEW: "Start review", ASSIGN: "Assign to reviewer", APPROVE: "Approve requests", REJECT: "Reject requests" }[action]);
  return (
    <Modal
      title={`${title} (${ids.length})`}
      onClose={() => onClose(!!results)}
      footer={
        results ? (
          <button className="btn primary" onClick={() => onClose(true)}>{t("Done")}</button>
        ) : (
          <>
            <button className="btn" onClick={() => onClose(false)}>{t("Cancel")}</button>
            <button className="btn primary" disabled={busy || (action === "ASSIGN" && !assignee)} onClick={() => run(() => api.bulkAction(user, ids, { action, remarks, assigneeId: assignee }), { onDone: setResults })}>
              {title}
            </button>
          </>
        )
      }
    >
      {!results && action === "ASSIGN" && (
        <label className="field">
          <span>{t("Reviewer")}</span>
          <select className="input" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">{t("Choose…")}</option>
            {reviewers.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </label>
      )}
      {!results && ["APPROVE", "REJECT"].includes(action) && (
        <>
          <Notice tone="info">{t("Requests that break a CRA rule are skipped - open them individually to override.")}</Notice>
          <label className="field">
            <span>{t("Remarks (sent to every operator)")}</span>
            <select className="input" onChange={(e) => setRemarks(e.target.value)} defaultValue="">
              <option value="" disabled>{t("Choose a standard remark…")}</option>
              {state.rules.remarkPresets.map((p) => <option key={p} value={tx(p)}>{tx(p)}</option>)}
            </select>
            <textarea className="input" dir="auto" value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </label>
        </>
      )}
      {results && (
        <ul style={{ margin: 0, paddingInlineStart: 18 }}>
          {results.map((r) => (
            <li key={r.id}>
              <span className="id">{r.id}</span>: {r.ok ? t("done") : <span style={{ color: "var(--critical)" }}>{tx(r.message)} {r.details?.map((d) => tx(d)).join(" ")}</span>}
            </li>
          ))}
        </ul>
      )}
      <ErrorBox error={error} />
    </Modal>
  );
}

function Blockages({ user, blockages }) {
  const [remarks, setRemarks] = useState({});
  const { run } = useAsyncAction();
  const cols = [
    { key: "id", label: t("Report"), render: (b) => <span className="id">{b.id}</span> },
    { key: "assets", label: t("Assets"), value: (b) => b.assetIds.join(", ") },
    { key: "operator", label: t("Reported by"), value: (b) => `${b.reportedBy} (${OPERATORS[b.operator] ? t(OPERATORS[b.operator].name) : "-"})` },
    { key: "reportedAt", label: t("When"), render: (b) => formatDateTime(b.reportedAt) },
    { key: "description", label: t("Description"), render: (b) => tx(b.description) },
    { key: "status", label: t("Status"), filter: "select", value: (b) => (getLang() === "en" ? b.status : t(b.status.toLowerCase())) },
    {
      key: "act",
      label: t("Action"),
      sortable: false,
      render: (b) =>
        b.status === "RESOLVED" ? (
          <span className="small muted">{tx(b.resolution)}</span>
        ) : (
          <div className="stack" style={{ gap: 4, minWidth: 220 }} onClick={(e) => e.stopPropagation()}>
            <input className="input" style={{ height: 28 }} dir="auto" placeholder={t("Remarks / Ashghal ticket")} value={remarks[b.id] || ""} onChange={(e) => setRemarks({ ...remarks, [b.id]: e.target.value })} />
            <div className="btn-row">
              {b.status === "OPEN" && <button className="btn small danger" onClick={() => run(() => api.resolveBlockage(user, b.id, { action: "CONFIRM", remarks: remarks[b.id] }), { success: t("Span marked blocked") })}>{t("Confirm & mark blocked")}</button>}
              <button className="btn small good" onClick={() => run(() => api.resolveBlockage(user, b.id, { action: "RESOLVE", remarks: remarks[b.id] }), { success: t("Blockage resolved") })}>{t("Resolved")}</button>
              <button className="btn small" onClick={() => navigate(`/cra/map?focus=${b.assetIds.join(",")}`)}>{t("Map")}</button>
            </div>
          </div>
        ),
    },
  ];
  return <DataTable columns={cols} rows={blockages.slice().reverse()} emptyText={t("No blockage reports.")} />;
}
