import { useState } from "react";
import { useAuth } from "../../auth/AuthContext.jsx";
import { useAppState } from "../../hooks/useAppState.js";
import { api } from "../../services/api.js";
import { useAsyncAction } from "../../hooks/useAsyncAction.js";
import { ROLES, OPERATORS } from "../../domain/constants.js";
import { formatDateTime, toISODate } from "../../domain/dates.js";
import { DataTable } from "../../components/DataTable.jsx";
import { Modal } from "../../components/Modal.jsx";
import { ErrorBox, Notice } from "../../components/Status.jsx";
import { IconUserPlus, IconBroadcast, IconTrash, IconPlus, IconDownload } from "../../components/icons.js";
import { exportGeoJSON, exportShapefile, exportCSV } from "../../services/exporters.js";
import { t, tx, getLang } from "../../i18n/index.js";
import * as authApi from "../../auth/authApi.js";
import { appConfig } from "../../config/appConfig.js";

const TABS = [
  ["users", "Users & access"],
  ["rules", "Rules & SLA"],
  ["lists", "Models & lists"],
  ["notify", "Notifications"],
  ["data", "Data import / export"],
];

// System administration without vendor support (tender 3.4.1, 3.5, 3.6)
export function AdminPage() {
  const [tab, setTab] = useState("users");
  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1>{t("Administration")}</h1>
          <p>{t("Accounts, business rules, dropdown lists, notifications and data tools. Every change is recorded in the audit log.")}</p>
        </div>
      </div>
      <div className="tabs">
        {TABS.map(([k, l]) => (
          <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{t(l)}</button>
        ))}
      </div>
      {tab === "users" && <Users />}
      {tab === "rules" && <Rules />}
      {tab === "lists" && <Lists />}
      {tab === "notify" && <Notifications />}
      {tab === "data" && <DataTools />}
    </div>
  );
}

function Users() {
  const { user } = useAuth();
  const state = useAppState();
  const [edit, setEdit] = useState(null);
  const { run, error } = useAsyncAction();
  const cols = [
    { key: "name", label: t("Name"), filter: "text" },
    { key: "email", label: t("E-mail"), filter: "text" },
    { key: "role", label: t("Role"), filter: "select", value: (u) => t(ROLES[u.role].label) },
    { key: "org", label: t("Organisation"), filter: "select", value: (u) => (u.operator ? t(OPERATORS[u.operator].name) : tx(u.organisation) || t("CRA")) },
    { key: "active", label: t("Status"), filter: "select", value: (u) => (u.active ? t("Active") : t("Suspended")), render: (u) => (
        <span className="btn-row" style={{ gap: 4 }}>
          <span className={`badge ${u.active ? "good" : "critical"}`}>{u.active ? t("Active") : t("Suspended")}</span>
          {u.mustSetPassword && <span className="badge warning">{t("Password not set")}</span>}
        </span>
      ) },
    {
      key: "act",
      label: "",
      sortable: false,
      render: (u) => (
        <span className="btn-row" style={{ flexWrap: "nowrap" }} onClick={(e) => e.stopPropagation()}>
          <button className="btn small" onClick={() => setEdit(u)}>{t("Edit")}</button>
          {u.id !== user.id && (
            <button className={`btn small ${u.active ? "danger" : "good"}`} onClick={() => run(() => setActive(user, u.id, !u.active), { success: u.active ? t("{name} suspended", { name: u.name }) : t("{name} re-activated", { name: u.name }) })}>
              {u.active ? t("Suspend") : t("Activate")}
            </button>
          )}
          {authApi.usesPasswordLogin && (
            <button className="btn small ghost" disabled={!u.active} onClick={() => run(() => authApi.adminSendResetCode(u.id), { success: t("Password code sent to {email}", { email: u.email }) })}>
              {t("Send password code")}
            </button>
          )}
        </span>
      ),
    },
  ];
  return (
    <div className="stack">
      <div className="btn-row">
        <button className="btn primary" onClick={() => setEdit({ name: "", email: "", role: "OPERATOR_USER", operator: "OOREDOO" })}>
          <IconUserPlus size={16} /> {t("Add user")}
        </button>
        <span className="small muted">{t("With SSO enabled, CRA staff roles follow Azure AD groups; operator accounts are managed here.")}</span>
      </div>
      <ErrorBox error={error} />
      <DataTable columns={cols} rows={state.users} />
      {edit && <UserDialog initial={edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

// With password sign-in, accounts live in the auth service (the mock in demo
// mode, the ASP.NET Core API in api mode). In api mode the prototype's own
// user list is kept in step so the rest of the screens show the account.
const apiMode = appConfig.auth.mode === "api";

async function saveAccount(admin, initial, payload) {
  if (!authApi.usesPasswordLogin) return api.saveUser(admin, payload);
  if (initial.id) {
    await authApi.adminUpdateUser(initial.id, payload);
    if (apiMode) await api.saveUser(admin, { ...initial, ...payload });
    return { ...payload, created: false };
  }
  // New account: the service creates it without a password and e-mails a code to set one
  const created = await authApi.adminCreateUser(payload);
  if (apiMode) await api.saveUser(admin, { ...payload, id: created.id });
  return { ...created, created: true };
}

async function setActive(admin, id, active) {
  if (!authApi.usesPasswordLogin) return api.setUserActive(admin, id, active);
  await authApi.adminSetActive(id, active);
  if (apiMode) await api.setUserActive(admin, id, active);
}

function UserDialog({ initial, onClose }) {
  const { user } = useAuth();
  const [u, setU] = useState(initial);
  const { run, busy, error } = useAsyncAction();
  const portal = ROLES[u.role]?.portal;
  return (
    <Modal
      title={initial.id ? t("Edit {name}", { name: initial.name }) : t("Add user")}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>{t("Cancel")}</button>
          <button
            className="btn primary"
            disabled={busy}
            onClick={() =>
              run(
                () => saveAccount(user, initial, { ...u, operator: portal === "operator" ? u.operator : null }),
                { success: (saved) => (saved?.created && authApi.usesPasswordLogin ? t("User saved. A code to set the password was e-mailed to {email}.", { email: saved.email }) : t("User saved")), onDone: onClose }
              )
            }
          >
            {t("Save")}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label className="field"><span>{t("Full name")}</span><input className="input" dir="auto" value={u.name} onChange={(e) => setU({ ...u, name: e.target.value })} /></label>
        <label className="field"><span>{t("E-mail")}</span><input className="input" dir="ltr" type="email" disabled={!!initial.id && authApi.usesPasswordLogin} title={initial.id && authApi.usesPasswordLogin ? t("The sign-in e-mail cannot be changed here.") : undefined} value={u.email} onChange={(e) => setU({ ...u, email: e.target.value })} /></label>
        <label className="field">
          <span>{t("Role")}</span>
          <select className="input" value={u.role} onChange={(e) => setU({ ...u, role: e.target.value })}>
            {Object.entries(ROLES).map(([k, r]) => <option key={k} value={k}>{t(r.label)}</option>)}
          </select>
        </label>
        {portal === "operator" && (
          <label className="field">
            <span>{t("Operator")}</span>
            <select className="input" value={u.operator || ""} onChange={(e) => setU({ ...u, operator: e.target.value })}>
              {Object.values(OPERATORS).map((o) => <option key={o.code} value={o.code}>{t(o.name)}</option>)}
            </select>
          </label>
        )}
        {portal === "external" && (
          <label className="field"><span>{t("Organisation")}</span><input className="input" dir="auto" value={u.organisation || ""} onChange={(e) => setU({ ...u, organisation: e.target.value })} /></label>
        )}
      </div>
      <ErrorBox error={error} />
    </Modal>
  );
}

const RULE_FIELDS = [
  ["allowedUtilizationPct", "Allowed duct space utilisation (%)", "Reservations may not push a bore or sub-duct above this level."],
  ["reservationValidityMonths", "Reservation validity (months)", "Unused reservations expire and space is released."],
  ["extensionMonths", "Extension length (months)", ""],
  ["maxManholesPerRequest", "Maximum manholes per request", ""],
  ["maxCablesPerRequest", "Maximum cables per request", ""],
  ["accessMinLeadDays", "Manhole access notice (days)", "Earliest start date after submission."],
  ["accessMaxDurationDays", "Maximum access duration (days)", ""],
  ["slaReviewWorkingDays", "CRA review SLA (working days)", "Sunday to Thursday."],
  ["slaRevisionDays", "Operator revision window (days)", ""],
  ["slaPostWorkDays", "Post-work submission deadline (days)", "After the access window ends."],
  ["slaWarningHours", "SLA reminder before due (hours)", ""],
  ["maxFileSizeMb", "Maximum upload size (MB)", ""],
  ["approvalLevels", "Approval levels (1 or 2)", "2 = reviewer then supervisor."],
  ["abuseRejectionThreshold", "Misuse alert threshold (events in 90 days)", ""],
];

function Rules() {
  const { user } = useAuth();
  const state = useAppState();
  const [rules, setRules] = useState(() => Object.fromEntries(RULE_FIELDS.map(([k]) => [k, state.rules[k]])));
  const [mandatory, setMandatory] = useState(state.rules.mandatoryRemarks);
  const [types, setTypes] = useState(state.rules.allowedFileTypes.join(", "));
  const { run, busy, error } = useAsyncAction();
  const save = () =>
    run(
      () => {
        const out = Object.fromEntries(Object.entries(rules).map(([k, v]) => [k, Number(v)]));
        if (out.allowedUtilizationPct <= 0 || out.allowedUtilizationPct > 100) throw new Error(t("Utilisation must be between 1 and 100%."));
        if (![1, 2].includes(out.approvalLevels)) throw new Error(t("Approval levels must be 1 or 2."));
        return api.saveRules(user, { ...out, mandatoryRemarks: mandatory, allowedFileTypes: types.split(/[,\s]+/).filter(Boolean).map((x) => x.replace(".", "").toLowerCase()) });
      },
      { success: t("Rules saved - they apply to new checks immediately") }
    );
  return (
    <section className="panel">
      <div className="body stack">
        <div className="form-grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))" }}>
          {RULE_FIELDS.map(([k, label, hint]) => (
            <label className="field" key={k}>
              <span>{t(label)}</span>
              <input className="input num" type="number" value={rules[k]} onChange={(e) => setRules({ ...rules, [k]: e.target.value })} />
              {hint && <span className="hint">{t(hint)}</span>}
            </label>
          ))}
          <label className="field">
            <span>{t("Accepted file types")}</span>
            <input className="input" dir="ltr" value={types} onChange={(e) => setTypes(e.target.value)} />
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={mandatory} onChange={(e) => setMandatory(e.target.checked)} /> {t("Remarks are mandatory for every CRA decision")}
        </label>
        <ErrorBox error={error} />
        <div><button className="btn primary" disabled={busy} onClick={save}>{t("Save rules")}</button></div>
      </div>
    </section>
  );
}

function ListEditor({ title, items, columns, onSave, empty }) {
  const [rows, setRows] = useState(items);
  return (
    <section className="panel">
      <header>
        <h2>{title}</h2>
        <button className="btn small" onClick={() => setRows([...rows, { ...empty }])}><IconPlus size={14} /> {t("Add")}</button>
        <button className="btn small primary" onClick={() => onSave(rows)}>{t("Save")}</button>
      </header>
      <div className="body">
        <div className="table-wrap">
          <table className="data">
            <thead><tr>{columns.map((c) => <th key={c.key}>{c.label}</th>)}<th /></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  {columns.map((c) => (
                    <td key={c.key}>
                      {c.type === "bool" ? (
                        <input type="checkbox" checked={!!r[c.key]} onChange={(e) => setRows(rows.map((x, k) => (k === i ? { ...x, [c.key]: e.target.checked } : x)))} aria-label={c.label} />
                      ) : (
                        <input className="input" dir="auto" style={{ height: 28 }} type={c.type || "text"} value={r[c.key] ?? ""} onChange={(e) => setRows(rows.map((x, k) => (k === i ? { ...x, [c.key]: c.type === "number" ? Number(e.target.value) : e.target.value } : x)))} aria-label={c.label} />
                      )}
                    </td>
                  ))}
                  <td><button className="icon-btn" aria-label={t("Remove")} onClick={() => setRows(rows.filter((_, k) => k !== i))}><IconTrash size={15} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

function Lists() {
  const { user } = useAuth();
  const state = useAppState();
  const { run } = useAsyncAction();
  const save = (key) => (rows) => run(() => api.saveRules(user, { [key]: rows.filter((r) => Object.values(r).some((v) => v !== "" && v != null)) }), { success: t("List saved") });
  return (
    <div className="stack" style={{ gap: 16 }}>
      <Notice tone="info">{t("These lists drive the dropdowns operators see and the capacity calculation (cable diameters).")}</Notice>
      {getLang() !== "en" && <Notice tone="info">{t("Names are stored as typed. The standard English entries are shown in Arabic automatically; add your own Arabic wording if you change them.")}</Notice>}
      <ListEditor title={t("Cable models")} items={state.rules.cableTypes} empty={{ code: "", label: "", diameterMm: 12 }} onSave={save("cableTypes")} columns={[{ key: "code", label: t("Code") }, { key: "label", label: t("Name") }, { key: "diameterMm", label: t("Diameter (mm)"), type: "number" }]} />
      <ListEditor title={t("Splice types")} items={state.rules.spliceTypes} empty={{ code: "", label: "" }} onSave={save("spliceTypes")} columns={[{ key: "code", label: t("Code") }, { key: "label", label: t("Name") }]} />
      <ListEditor title={t("Manhole access purposes")} items={state.rules.accessPurposes} empty={{ code: "", label: "", requiresReservation: false }} onSave={save("accessPurposes")} columns={[{ key: "code", label: t("Code") }, { key: "label", label: t("Name") }, { key: "requiresReservation", label: t("Needs approved reservation"), type: "bool" }]} />
      <ListEditor title={t("Standard review remarks")} items={state.rules.remarkPresets.map((x) => ({ text: x }))} empty={{ text: "" }} onSave={(rows) => save("remarkPresets")(rows.map((r) => r.text).filter(Boolean))} columns={[{ key: "text", label: t("Remark") }]} />
    </div>
  );
}

function Notifications() {
  const { user } = useAuth();
  const state = useAppState();
  const [templates, setTemplates] = useState(state.emailTemplates);
  const [settings, setSettings] = useState(state.notificationSettings || {});
  const [msg, setMsg] = useState({ message: "", audience: "ALL_OPERATORS" });
  const [m, setM] = useState(state.maintenance);
  const { run, busy, error } = useAsyncAction();
  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="panel">
        <header><h2>{t("Broadcast message")}</h2></header>
        <div className="body stack">
          <div className="form-grid" style={{ gridTemplateColumns: "1fr 3fr" }}>
            <label className="field">
              <span>{t("Send to")}</span>
              <select className="input" value={msg.audience} onChange={(e) => setMsg({ ...msg, audience: e.target.value })}>
                <option value="ALL_OPERATORS">{t("All operators")}</option>
                {Object.values(OPERATORS).map((o) => <option key={o.code} value={o.code}>{t(o.name)}</option>)}
                <option value="CRA">{t("CRA staff")}</option>
              </select>
            </label>
            <label className="field"><span>{t("Message")}</span><input className="input" dir="auto" value={msg.message} onChange={(e) => setMsg({ ...msg, message: e.target.value })} /></label>
          </div>
          <div><button className="btn primary" disabled={busy} onClick={() => run(() => api.broadcast(user, msg), { success: t("Message sent"), onDone: () => setMsg({ ...msg, message: "" }) })}><IconBroadcast size={15} /> {t("Send")}</button></div>
        </div>
      </section>
      <section className="panel">
        <header><h2>{t("Maintenance window")}</h2></header>
        <div className="body stack">
          <p className="small muted" style={{ margin: 0 }}>{t("During the window, operators can view data but cannot submit requests.")}</p>
          <div className="form-grid">
            <label className="field"><span>{t("Start")}</span><input className="input" type="datetime-local" value={m.start} onChange={(e) => setM({ ...m, start: e.target.value })} /></label>
            <label className="field"><span>{t("End")}</span><input className="input" type="datetime-local" value={m.end} onChange={(e) => setM({ ...m, end: e.target.value })} /></label>
            <label className="field span-2"><span>{t("Message")}</span><input className="input" dir="auto" value={m.message} onChange={(e) => setM({ ...m, message: e.target.value })} /></label>
          </div>
          <div className="btn-row">
            <button className="btn primary" disabled={!m.start || !m.end} onClick={() => run(() => api.setMaintenance(user, { ...m, active: true }), { success: t("Maintenance window scheduled") })}>{t("Schedule")}</button>
            {state.maintenance.active && <button className="btn" onClick={() => run(() => api.setMaintenance(user, { active: false, start: "", end: "", message: "" }), { success: t("Maintenance window cleared") })}>{t("Clear")}</button>}
          </div>
        </div>
      </section>
      <section className="panel">
        <header>
          <h2>{t("E-mail templates")}</h2>
          <button className="btn small primary" onClick={() => run(() => api.saveTemplates(user, templates, settings), { success: t("Templates saved") })}>{t("Save templates")}</button>
        </header>
        <div className="body stack">
          <p className="small muted" style={{ margin: 0 }}>{t("Placeholders:")} <span dir="ltr">{"{id} {operator} {remarks} {sla} {extra} {decision}"}</span></p>
          {Object.entries(templates).map(([k, tpl]) => (
            <div key={k} className="stack" style={{ gap: 6, borderTop: "1px solid var(--line)", paddingTop: 10 }}>
              <label className="check"><input type="checkbox" checked={settings[k] !== false} onChange={(e) => setSettings({ ...settings, [k]: e.target.checked })} /> <strong>{t(k.replace(/_/g, " ").toLowerCase())}</strong> {t("e-mail enabled")}</label>
              <input className="input" dir="auto" value={tpl.subject} onChange={(e) => setTemplates({ ...templates, [k]: { ...tpl, subject: e.target.value } })} aria-label={t("{template} subject", { template: k })} />
              <textarea className="input" dir="auto" rows={3} value={tpl.body} onChange={(e) => setTemplates({ ...templates, [k]: { ...tpl, body: e.target.value } })} aria-label={t("{template} body", { template: k })} />
            </div>
          ))}
          <ErrorBox error={error} />
        </div>
      </section>
      <section className="panel">
        <header><h2>{t("Outgoing e-mail log ({n})", { n: state.emails.length })}</h2></header>
        <div className="body">
          <DataTable
            rows={state.emails.slice().reverse()}
            maxHeight={300}
            columns={[
              { key: "ts", label: t("Sent"), render: (e) => formatDateTime(e.ts) },
              { key: "to", label: t("To"), value: (e) => e.to.join(", ") },
              { key: "subject", label: t("Subject"), filter: "text" },
              { key: "template", label: t("Template"), filter: "select" },
            ]}
          />
        </div>
      </section>
    </div>
  );
}

function DataTools() {
  const { user } = useAuth();
  const state = useAppState();
  const [format, setFormat] = useState("DWG");
  const [file, setFile] = useState(null);
  const { run, busy, error } = useAsyncAction();
  const allIds = [...state.network.ducts, ...state.network.manholes].map((a) => a.assetId);
  const stamp = toISODate(new Date());
  const networkGeo = () => ({
    type: "FeatureCollection",
    features: [
      ...state.network.ducts.map((d) => ({ type: "Feature", geometry: { type: "LineString", coordinates: d.coords }, properties: { asset_id: d.assetId, class: d.ductClass, bores: d.bores.length, length_m: d.lengthM, zone: d.zone, street: d.street, lifecycle: d.lifecycle } })),
      ...state.network.manholes.map((m) => ({ type: "Feature", geometry: { type: "Point", coordinates: m.coords }, properties: { asset_id: m.assetId, type: m.mhType, size: m.size, zone: m.zone, street: m.street, lifecycle: m.lifecycle } })),
    ],
  });
  return (
    <div className="stack" style={{ gap: 16 }}>
      <section className="panel">
        <header><h2>{t("Import and validate a submission")}</h2></header>
        <div className="body stack">
          <p className="small muted" style={{ margin: 0 }}>
            {t("Checks topology, connectivity, duplicates and mandatory attributes, plus an anomaly scan for misaligned segments and gaps. In this prototype the report is simulated; production runs the checks on the server (ArcPy / Data Interoperability, ML anomaly model).")}
          </p>
          <div className="form-grid" style={{ gridTemplateColumns: "160px 1fr" }}>
            <label className="field">
              <span>{t("Format")}</span>
              <select className="input" value={format} onChange={(e) => setFormat(e.target.value)}>
                {["DWG", "DGN", "SHP", "GDB"].map((f) => <option key={f}>{f}</option>)}
              </select>
            </label>
            <label className="field">
              <span>{t("File")}</span>
              <input className="input" type="file" style={{ paddingTop: 5 }} onChange={(e) => setFile(e.target.files[0]?.name || null)} />
            </label>
          </div>
          <ErrorBox error={error} />
          <div><button className="btn primary" disabled={busy || !file} onClick={() => run(() => api.runDataImport(user, { fileName: file, format }), { success: (r) => `${r.id}: ${tx(r.status)}` })}>{t("Validate")}</button></div>
          {state.imports.length > 0 && (
            <DataTable
              rows={state.imports}
              columns={[
                { key: "id", label: t("Run") },
                { key: "fileName", label: t("File") },
                { key: "format", label: t("Format") },
                { key: "features", label: t("Features"), align: "end" },
                { key: "issues", label: t("Issues (auto-fixed)"), value: (r) => r.checks.map((c) => `${tx(c.check)}: ${c.issues} (${c.autoFixed})`).join(t("; ")) },
                { key: "status", label: t("Result"), render: (r) => <span className={`badge ${r.status === "Ready to load" ? "good" : "warning"}`}>{tx(r.status)}</span> },
              ]}
            />
          )}
        </div>
      </section>
      <section className="panel">
        <header><h2>{t("Export network data")}</h2></header>
        <div className="body btn-row">
          <button className="btn" onClick={() => exportShapefile(networkGeo(), `dms-network-${stamp}.zip`).catch((e) => alert(tx(e.message)))}><IconDownload size={15} /> {t("Shapefile (ZIP)")}</button>
          <button className="btn" onClick={() => exportGeoJSON(networkGeo(), `dms-network-${stamp}.geojson`)}>GeoJSON</button>
          <button className="btn" onClick={() => exportCSV([...state.network.ducts, ...state.network.manholes], [{ key: "assetId", label: t("Asset") }, { key: "assetType", label: t("Type") }, { key: "zone", label: t("Zone") }, { key: "street", label: t("Street") }, { key: "lifecycle", label: t("Lifecycle") }, { key: "lengthM", label: t("Length (m)") }], `dms-assets-${stamp}.csv`)}>{t("CSV ({n} assets)", { n: allIds.length })}</button>
        </div>
      </section>
      <section className="panel">
        <header><h2>{t("Demo data")}</h2></header>
        <div className="body btn-row">
          <span className="small muted">{t("Restore the sample network and requests (this browser only).")}</span>
          <button className="btn danger" onClick={() => confirm(t("Reset all demo data?")) && api.resetDemoData()}>{t("Reset demo data")}</button>
        </div>
      </section>
    </div>
  );
}
