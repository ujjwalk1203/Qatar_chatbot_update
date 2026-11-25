import { useMemo, useState } from "react";
import { useAppState } from "../../hooks/useAppState.js";
import { OPERATORS, STATUS, REQUEST_TYPES } from "../../domain/constants.js";
import { slaState } from "../../domain/requests.js";
import { ductUtilization, availabilityClass, boreUtilization } from "../../domain/capacity.js";
import { formatDate, toISODate } from "../../domain/dates.js";
import { formatLength } from "../../domain/geo.js";
import { requestsById } from "../../services/selectors.js";
import { appConfig } from "../../config/appConfig.js";
import { BarChart, Stat } from "../../components/Charts.jsx";
import { DataTable } from "../../components/DataTable.jsx";
import { Notice } from "../../components/Status.jsx";
import { exportCSV, exportHTML } from "../../services/exporters.js";
import { IconDownload, IconRefresh } from "../../components/icons.js";
import { t, tx } from "../../i18n/index.js";

const OP_COLORS = { OOREDOO: "#2a78d6", VODAFONE: "#eb6834", QNBN: "#1baf7a" };
const DECIDED = ["RESERVED", "APPROVED", "REJECTED", "REVISION_REQUIRED"];

// Reporting, analytics and dashboards (tender 2.4.2 usage report, 3.4.8, 3.4.9)
export function ReportsPage() {
  const state = useAppState();
  const byId = useMemo(() => requestsById(state), [state]);
  const rules = state.rules;

  const kpi = useMemo(() => {
    const pending = state.requests.filter((r) => ["SUBMITTED", "UNDER_REVIEW"].includes(r.status));
    const breached = state.requests.filter((r) => slaState(r, rules)?.state === "breached");
    const decisions = state.requests
      .map((r) => {
        const d = r.history.find((h) => DECIDED.includes(h.to));
        return d ? { r, at: new Date(d.ts), onTime: new Date(d.ts) <= new Date(r.reviewDueAt || d.ts) } : null;
      })
      .filter(Boolean);
    const avgDays = decisions.length ? decisions.reduce((s, d) => s + (d.at - new Date(d.r.submittedAt)) / 86400000, 0) / decisions.length : 0;
    const ipl = state.network.ducts.filter((d) => d.lifecycle === "IPL");
    const avgUtil = ipl.reduce((s, d) => s + ductUtilization(d, byId), 0) / Math.max(1, ipl.length);
    const classes = { available: 0, limited: 0, full: 0 };
    for (const d of ipl) classes[availabilityClass(Math.min(...d.bores.map((b) => boreUtilization(b, byId).pct)), rules.allowedUtilizationPct)]++;
    return { pending, breached, decisions, avgDays, avgUtil, classes, iplCount: ipl.length };
  }, [state, byId, rules]);

  const byOperator = Object.values(OPERATORS).map((o) => {
    const reqs = state.requests.filter((r) => r.operator === o.code);
    const active = reqs.filter((r) => ["RESERVED", "COMPLETION_NOTICE", "IN_SERVICE", "CLOSED"].includes(r.status) && r.type === "DUCT_RESERVATION");
    return { code: o.code, label: o.name, requests: reqs.length, km: active.reduce((s, r) => s + (r.lengthM || 0), 0) / 1000, rejected: reqs.filter((r) => r.status === "REJECTED").length };
  });

  // Abuse / misconduct patterns (tender 3.4.9, 3.5)
  const patterns = useMemo(() => {
    const since = Date.now() - 90 * 86400000;
    return Object.values(OPERATORS)
      .map((o) => {
        const recent = state.requests.filter((r) => r.operator === o.code && new Date(r.submittedAt) > since);
        return {
          operator: o.name,
          rejected: recent.filter((r) => r.status === "REJECTED").length,
          cancelled: recent.filter((r) => r.status === "CANCELLED").length,
          expired: state.requests.filter((r) => r.operator === o.code && r.status === "EXPIRED").length,
        };
      })
      .filter((p) => p.rejected + p.cancelled + p.expired >= rules.abuseRejectionThreshold);
  }, [state.requests, rules.abuseRejectionThreshold]);

  const onTime = kpi.decisions.filter((d) => d.onTime).length;

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1>{t("Reports & dashboards")}</h1>
          <p>{t("Duct occupancy, request flow and SLA performance across all licensees.")}</p>
        </div>
      </div>
      <div className="stack" style={{ gap: 16 }}>
        <div className="stat-row">
          <Stat value={kpi.pending.length} label={t("Waiting for CRA review")} />
          <Stat value={kpi.breached.length} label={t("SLA breaches open")} attention={kpi.breached.length > 0} />
          <Stat value={t("{n} d", { n: kpi.avgDays.toFixed(1) })} label={t("Average time to decision")} sub={t("{n} of {total} decided on time", { n: onTime, total: kpi.decisions.length })} />
          <Stat value={`${Math.round(kpi.avgUtil)}%`} label={t("Average duct utilisation")} sub={t("{n} in-place spans", { n: kpi.iplCount })} />
          <Stat value={state.blockages.filter((b) => b.status !== "RESOLVED").length} label={t("Open blockages")} />
        </div>

        <div className="grid-3">
          <section className="panel">
            <header><h2>{t("Reserved and installed route")}</h2></header>
            <div className="body">
              <BarChart label={t("Reserved and in-service route length by operator")} rows={byOperator.map((o) => ({ label: t(o.label), value: o.km, color: OP_COLORS[o.code] }))} format={(v) => t("{n} km", { n: v.toFixed(2) })} />
            </div>
          </section>
          <section className="panel">
            <header><h2>{t("Spans by free capacity")}</h2></header>
            <div className="body">
              <BarChart
                label={t("In-place spans by capacity class")}
                rows={[
                  { label: t("Space available"), value: kpi.classes.available },
                  { label: t("Limited"), value: kpi.classes.limited },
                  { label: t("At {pct}% limit", { pct: rules.allowedUtilizationPct }), value: kpi.classes.full },
                ]}
              />
            </div>
          </section>
          <section className="panel">
            <header><h2>{t("Requests by status")}</h2></header>
            <div className="body">
              <BarChart
                label={t("Requests by status")}
                rows={Object.keys(STATUS)
                  .map((s) => ({ label: t(STATUS[s].label), value: state.requests.filter((r) => r.status === s).length }))
                  .filter((x) => x.value)
                  .sort((a, b) => b.value - a.value)}
              />
            </div>
          </section>
        </div>

        {patterns.length > 0 && (
          <Notice tone="warning">
            <strong>{t("Usage patterns to look at (last 90 days):")}</strong>{" "}
            {patterns.map((p) => `${t(p.operator)}: ${t("{rejected} rejected, {cancelled} cancelled, {expired} expired reservations", p)}`).join(t("; "))}
          </Notice>
        )}

        <UsageReport state={state} />
        <PeriodicReports state={state} byOperator={byOperator} kpi={kpi} />

        <section className="panel">
          <header><h2>{t("Management dashboard (Power BI)")}</h2></header>
          <div className="body">
            {appConfig.integrations.powerBiEmbedUrl ? (
              <iframe title={t("CRA DMS Power BI report")} src={appConfig.integrations.powerBiEmbedUrl} style={{ width: "100%", height: 520, border: 0 }} allowFullScreen />
            ) : (
              <p className="muted" style={{ margin: 0 }}>{t("Set VITE_POWERBI_EMBED_URL to embed the CRA Power BI workspace report for senior management here.")}</p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

// CRA Duct Space Usage Report tool (existing system 2.4.2) with Load / Clear / Export
function UsageReport({ state }) {
  const blank = { operator: "", status: "", from: "", to: "", type: "DUCT_RESERVATION" };
  const [filters, setFilters] = useState(blank);
  const [loaded, setLoaded] = useState(null);
  const load = () =>
    setLoaded(
      state.requests.filter(
        (r) =>
          (!filters.type || r.type === filters.type) &&
          (!filters.operator || r.operator === filters.operator) &&
          (!filters.status || r.status === filters.status) &&
          (!filters.from || r.submittedAt.slice(0, 10) >= filters.from) &&
          (!filters.to || r.submittedAt.slice(0, 10) <= filters.to)
      )
    );
  const cols = [
    { key: "id", label: t("Request") },
    { key: "operator", label: t("Operator"), value: (r) => t(OPERATORS[r.operator].name) },
    { key: "type", label: t("Type"), value: (r) => t(REQUEST_TYPES[r.type]) },
    { key: "status", label: t("Status"), value: (r) => t(STATUS[r.status].label) },
    { key: "submittedAt", label: t("Date"), value: (r) => r.submittedAt.slice(0, 10) },
    { key: "spans", label: t("Spans / manholes"), value: (r) => (r.type === "DUCT_RESERVATION" ? r.ductIds.length : r.manholeIds.length) },
    { key: "lengthM", label: t("Length (m)"), value: (r) => r.lengthM ?? 0 },
    { key: "cables", label: t("Cables"), value: (r) => (r.type === "DUCT_RESERVATION" ? t("{count} x {item}", { count: r.cableCount, item: r.cableType }) : tx(r.purposeLabel)) },
  ];
  const total = loaded?.reduce((s, r) => s + (r.lengthM || 0), 0) ?? 0;
  return (
    <section className="panel">
      <header>
        <h2>{t("Duct space usage report")}</h2>
      </header>
      <div className="body stack">
        <div className="form-grid">
          <label className="field">
            <span>{t("Operator")}</span>
            <select className="input" value={filters.operator} onChange={(e) => setFilters({ ...filters, operator: e.target.value })}>
              <option value="">{t("All")}</option>
              {Object.values(OPERATORS).map((o) => <option key={o.code} value={o.code}>{t(o.name)}</option>)}
            </select>
          </label>
          <label className="field">
            <span>{t("Request type")}</span>
            <select className="input" value={filters.type} onChange={(e) => setFilters({ ...filters, type: e.target.value })}>
              <option value="">{t("All")}</option>
              {Object.entries(REQUEST_TYPES).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}
            </select>
          </label>
          <label className="field">
            <span>{t("Status")}</span>
            <select className="input" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })}>
              <option value="">{t("All")}</option>
              {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{t(v.label)}</option>)}
            </select>
          </label>
          <label className="field">
            <span>{t("From")}</span>
            <input className="input" type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
          </label>
          <label className="field">
            <span>{t("To")}</span>
            <input className="input" type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
          </label>
        </div>
        <div className="btn-row">
          <button className="btn primary" onClick={load}><IconRefresh size={15} /> {t("Load data")}</button>
          <button className="btn" onClick={() => { setFilters(blank); setLoaded(null); }}>{t("Clear filters")}</button>
          {loaded && (
            <>
              <span style={{ flex: 1 }} />
              <button className="btn small" onClick={() => exportCSV(loaded, cols, `duct-space-usage-${toISODate(new Date())}.csv`)}><IconDownload size={14} /> CSV</button>
              <button className="btn small" onClick={() => exportHTML(t("Duct space usage report"), loaded, cols, `duct-space-usage-${toISODate(new Date())}.html`)}>HTML</button>
            </>
          )}
        </div>
        {loaded && (
          <>
            <div className="small muted">{t("{n} requests, {length} of duct route.", { n: loaded.length, length: formatLength(total) })}</div>
            <DataTable columns={cols.map((c) => ({ ...c, filter: ["operator", "status"].includes(c.key) ? "select" : undefined }))} rows={loaded} maxHeight={360} />
          </>
        )}
      </div>
    </section>
  );
}

// Monthly / quarterly / annual reporting templates
function PeriodicReports({ state, byOperator, kpi }) {
  const [period, setPeriod] = useState("Monthly");
  const make = () => {
    const days = { Monthly: 30, Quarterly: 91, Annual: 365 }[period];
    const since = Date.now() - days * 86400000;
    const recent = state.requests.filter((r) => new Date(r.submittedAt) > since);
    const rows = Object.values(OPERATORS).map((o) => {
      const mine = recent.filter((r) => r.operator === o.code);
      return {
        operator: t(o.name),
        submitted: mine.length,
        approved: mine.filter((r) => ["RESERVED", "APPROVED", "IN_SERVICE", "COMPLETED", "CLOSED"].includes(r.status)).length,
        rejected: mine.filter((r) => r.status === "REJECTED").length,
        pending: mine.filter((r) => ["SUBMITTED", "UNDER_REVIEW"].includes(r.status)).length,
        km: byOperator.find((b) => b.label === o.name)?.km.toFixed(2),
      };
    });
    exportHTML(
      t(`${period} duct management report - {from} to {to}`, { from: formatDate(since), to: formatDate(new Date()) }),
      [...rows, { operator: t("Network"), submitted: recent.length, approved: "", rejected: "", pending: kpi.pending.length, km: t("avg utilisation {pct}%", { pct: Math.round(kpi.avgUtil) }) }],
      [
        { key: "operator", label: t("Operator") },
        { key: "submitted", label: t("Requests submitted") },
        { key: "approved", label: t("Approved") },
        { key: "rejected", label: t("Rejected") },
        { key: "pending", label: t("Pending") },
        { key: "km", label: t("Active route (km)") },
      ],
      `dms-${period.toLowerCase()}-report-${toISODate(new Date())}.html`
    );
  };
  return (
    <section className="panel">
      <header>
        <h2>{t("Periodic reports")}</h2>
      </header>
      <div className="body btn-row">
        <div className="seg" role="group" aria-label={t("Period")}>
          {["Monthly", "Quarterly", "Annual"].map((p) => (
            <button key={p} className={period === p ? "on" : ""} onClick={() => setPeriod(p)}>{t(p)}</button>
          ))}
        </div>
        <button className="btn" onClick={make}><IconDownload size={15} /> {t(`Generate ${period.toLowerCase()} report`)}</button>
      </div>
    </section>
  );
}
