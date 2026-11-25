import { useMemo, useState } from "react";
import { useAuth } from "../../auth/AuthContext.jsx";
import { useAppState } from "../../hooks/useAppState.js";
import { visibleRequests } from "../../domain/permissions.js";
import { STATUS, REQUEST_TYPES } from "../../domain/constants.js";
import { formatDate, toISODate } from "../../domain/dates.js";
import { DataTable } from "../../components/DataTable.jsx";
import { StatusBadge, SlaBadge } from "../../components/Status.jsx";
import { exportCSV, exportExcel, exportShapefile, exportGeoJSON, requestsToGeoJSON, printPage } from "../../services/exporters.js";
import { IconDownload, IconPrint, IconPlus } from "../../components/icons.js";
import { navigate } from "../../router.jsx";
import { RequestDrawer } from "./RequestDrawer.jsx";
import { operatorName } from "../../services/selectors.js";
import { t, tx } from "../../i18n/index.js";

const detailOf = (r) => (r.type === "DUCT_RESERVATION" ? t("{count} x {item}", { count: r.cableCount, item: r.cableType }) : tx(r.purposeLabel));

// Column labels are translated when the export runs, in the current language.
const exportCols = () => [
  { key: "id", label: t("Request ID") },
  { key: "type", label: t("Type"), value: (r) => t(REQUEST_TYPES[r.type]) },
  { key: "status", label: t("Status"), value: (r) => t(STATUS[r.status].label) },
  { key: "submittedAt", label: t("Submitted"), value: (r) => r.submittedAt.slice(0, 10) },
  { key: "assets", label: t("Spans / manholes"), value: (r) => (r.type === "DUCT_RESERVATION" ? r.ductIds.join(" ") : r.manholeIds.join(" ")) },
  { key: "detail", label: t("Cables / purpose"), value: detailOf },
  { key: "lengthM", label: t("Length (m)"), value: (r) => r.lengthM ?? "" },
  { key: "expiresAt", label: t("Valid until"), value: (r) => r.expiresAt?.slice(0, 10) ?? "" },
  { key: "internalRef", label: t("Internal reference") },
  { key: "createdByName", label: t("Submitted by") },
];

// Reservation Report (tender 2.4.1 monitoring toolset, 3.3.5, 3.3.8)
export function MyRequestsPage({ query }) {
  const { user } = useAuth();
  const state = useAppState();
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [tab, setTab] = useState("all");
  const openId = query.id || null;

  const mine = useMemo(() => visibleRequests(user, state.requests).slice().sort((a, b) => (a.submittedAt < b.submittedAt ? 1 : -1)), [state.requests, user]);
  const counts = {
    all: mine.length,
    action: mine.filter((r) => r.status === "REVISION_REQUIRED").length,
    open: mine.filter((r) => ["SUBMITTED", "UNDER_REVIEW", "COMPLETION_NOTICE"].includes(r.status)).length,
    active: mine.filter((r) => ["RESERVED", "APPROVED"].includes(r.status)).length,
    closed: mine.filter((r) => ["CLOSED", "REJECTED", "EXPIRED", "CANCELLED", "IN_SERVICE", "COMPLETED"].includes(r.status)).length,
  };
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return mine.filter((r) => {
      if (tab === "action" && r.status !== "REVISION_REQUIRED") return false;
      if (tab === "open" && !["SUBMITTED", "UNDER_REVIEW", "COMPLETION_NOTICE"].includes(r.status)) return false;
      if (tab === "active" && !["RESERVED", "APPROVED"].includes(r.status)) return false;
      if (tab === "closed" && !["CLOSED", "REJECTED", "EXPIRED", "CANCELLED", "IN_SERVICE", "COMPLETED"].includes(r.status)) return false;
      if (from && r.submittedAt.slice(0, 10) < from) return false;
      if (to && r.submittedAt.slice(0, 10) > to) return false;
      if (!q) return true;
      const assets = r.type === "DUCT_RESERVATION" ? [...r.ductIds, ...r.manholeIds] : r.manholeIds;
      const zones = assets.map((a) => [...state.network.ducts, ...state.network.manholes].find((x) => x.assetId === a)?.zone).join(" ");
      return [r.id, r.internalRef, r.createdByName, assets.join(" "), `zone ${zones}`, t("zone {zone}", { zone: zones })].join(" ").toLowerCase().includes(q);
    });
  }, [mine, search, from, to, tab, state.network]);

  const columns = [
    { key: "id", label: t("Request ID"), filter: "text", render: (r) => <span className="id">{r.id}</span> },
    { key: "type", label: t("Type"), filter: "select", value: (r) => t(REQUEST_TYPES[r.type]) },
    { key: "status", label: t("Status"), filter: "select", value: (r) => t(STATUS[r.status].label), render: (r) => <StatusBadge status={r.status} /> },
    { key: "submittedAt", label: t("Submitted"), value: (r) => r.submittedAt, render: (r) => formatDate(r.submittedAt) },
    {
      key: "assets",
      label: t("Spans / manholes"),
      filter: "text",
      value: (r) => (r.type === "DUCT_RESERVATION" ? `${r.ductIds.length} ${r.ductIds.join(" ")}` : `${r.manholeIds.length} MH ${r.manholeIds.join(" ")}`),
      render: (r) => (r.type === "DUCT_RESERVATION" ? (r.ductIds.length === 1 ? t("1 span") : t("{n} spans", { n: r.ductIds.length })) : r.manholeIds.length === 1 ? t("1 manhole") : t("{n} manholes", { n: r.manholeIds.length })),
    },
    { key: "detail", label: t("Cables / purpose"), value: detailOf },
    { key: "internalRef", label: t("Our ref."), filter: "text" },
    { key: "createdByName", label: t("User"), filter: "select" },
    {
      key: "due",
      label: t("Deadline"),
      sortable: false,
      render: (r) => (r.status === "RESERVED" ? <span className="small">{t("Use by {date}", { date: formatDate(r.expiresAt) })}</span> : <SlaBadge request={r} rules={state.rules} compact />),
    },
  ];

  const stamp = toISODate(new Date());
  const open = mine.find((r) => r.id === openId);

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1>{t("My requests")}</h1>
          <p>{t("Duct space reservations and manhole access requests submitted by {operator}. Only your organisation can see these records.", { operator: t(operatorName(user.operator)) })}</p>
        </div>
        <button className="btn primary" onClick={() => navigate("/operator/map?task=reserve")}>
          <IconPlus size={16} /> {t("New reservation")}
        </button>
        <button className="btn" onClick={() => navigate("/operator/map?task=access")}>
          <IconPlus size={16} /> {t("New access request")}
        </button>
      </div>

      <div className="tabs">
        {[["all", "All"], ["action", "Needs your action"], ["open", "With CRA"], ["active", "Approved / reserved"], ["closed", "Finished"]].map(([k, l]) => (
          <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
            {t(l)} ({counts[k]})
          </button>
        ))}
      </div>

      <div className="table-tools no-print">
        <input className="input grow" style={{ maxWidth: 360 }} placeholder={t("Search by request ID, span, manhole, zone or reference")} value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t("Search requests")} />
        <label className="small muted">
          {t("From")} <input className="input" style={{ width: 150, display: "inline-block" }} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="small muted">
          {t("To")} <input className="input" style={{ width: 150, display: "inline-block" }} type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <span className="grow" />
        <button className="btn small" onClick={() => exportCSV(rows, exportCols(), `dms-requests-${stamp}.csv`)}>
          <IconDownload size={14} /> CSV
        </button>
        <button className="btn small" onClick={() => exportExcel(rows, exportCols(), `dms-requests-${stamp}.xlsx`, t("Requests")).catch((e) => alert(tx(e.message)))}>
          {t("Excel")}
        </button>
        <button className="btn small" onClick={() => exportShapefile(requestsToGeoJSON(rows, state.network), `dms-requests-${stamp}.zip`).catch((e) => alert(tx(e.message)))}>
          {t("Shapefile")}
        </button>
        <button className="btn small" onClick={() => exportGeoJSON(requestsToGeoJSON(rows, state.network), `dms-requests-${stamp}.geojson`)}>
          GeoJSON
        </button>
        <button className="btn small" onClick={printPage}>
          <IconPrint size={14} /> PDF
        </button>
      </div>

      <DataTable columns={columns} rows={rows} onRowClick={(r) => navigate(`/operator/requests?id=${r.id}`)} emptyText={t("No requests match these filters.")} />

      {open && <RequestDrawer request={open} onClose={() => navigate("/operator/requests")} />}
    </div>
  );
}
