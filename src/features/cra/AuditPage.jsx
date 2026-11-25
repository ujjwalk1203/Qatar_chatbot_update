import { useMemo, useState } from "react";
import { useAppState } from "../../hooks/useAppState.js";
import { formatDateTime, toISODate } from "../../domain/dates.js";
import { DataTable } from "../../components/DataTable.jsx";
import { exportCSV } from "../../services/exporters.js";
import { IconDownload } from "../../components/icons.js";
import { ROLES, OPERATORS } from "../../domain/constants.js";
import { t, tx, getLang } from "../../i18n/index.js";

// Action codes stay as recorded in English; in Arabic they are shown as words.
const actionLabel = (code) => (getLang() === "en" ? code : t(code.replace(/_/g, " ").toLowerCase()));

// Append-only audit log (tender 3.1.3, 3.4.9, 3.5). The UI offers no edit or
// delete; in production the log is written server-side to an immutable store.
export function AuditPage() {
  const state = useAppState();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const rows = useMemo(
    () => state.audit.filter((a) => (!from || a.ts.slice(0, 10) >= from) && (!to || a.ts.slice(0, 10) <= to)).slice().reverse(),
    [state.audit, from, to]
  );
  const cols = [
    { key: "ts", label: t("Time"), value: (a) => a.ts, render: (a) => formatDateTime(a.ts) },
    { key: "userName", label: t("User"), filter: "select", value: (a) => tx(a.userName) },
    { key: "role", label: t("Role"), filter: "select", value: (a) => t(ROLES[a.role]?.label ?? "System") },
    { key: "operator", label: t("Organisation"), filter: "select", value: (a) => (a.operator ? t(OPERATORS[a.operator].name) : a.role?.startsWith("CRA") ? t("CRA") : "") },
    { key: "action", label: t("Action"), filter: "select", value: (a) => actionLabel(a.action) },
    { key: "entityType", label: t("Record type"), filter: "select", value: (a) => tx(a.entityType) },
    { key: "entityId", label: t("Record"), filter: "text" },
    { key: "details", label: t("Details"), filter: "text", value: (a) => tx(a.details) },
  ];
  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1>{t("Audit log")}</h1>
          <p>{t("Every sign-in, submission, decision, override, edit and configuration change, with user and time. Entries cannot be changed or deleted.")}</p>
        </div>
        <button className="btn" onClick={() => exportCSV(rows, cols, `dms-audit-${toISODate(new Date())}.csv`)}>
          <IconDownload size={15} /> {t("Export CSV")}
        </button>
      </div>
      <div className="table-tools">
        <label className="small muted">{t("From")} <input className="input" style={{ width: 150, display: "inline-block" }} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="small muted">{t("To")} <input className="input" style={{ width: 150, display: "inline-block" }} type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <span className="small muted">{t("{n} entries", { n: rows.length })}</span>
      </div>
      <DataTable columns={cols} rows={rows} maxHeight="calc(100vh - 260px)" />
    </div>
  );
}
