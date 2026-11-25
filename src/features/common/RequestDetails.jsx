import { useState } from "react";
import { STATUS, REQUEST_TYPES } from "../../domain/constants.js";
import { formatDate, formatDateTime, daysBetween } from "../../domain/dates.js";
import { formatLength } from "../../domain/geo.js";
import { operatorName } from "../../services/selectors.js";
import { ProgressStepper, StatusBadge, SlaBadge } from "../../components/Status.jsx";
import { IconSend, IconLock } from "../../components/icons.js";
import { t, tx } from "../../i18n/index.js";

const RES_STEPS = ["Submitted", "Under review", "Reserved", "Completion notice", "In service", "Closed"];
const ACC_STEPS = ["Submitted", "Under review", "Approved", "Completion notice", "Work completed", "Closed"];
const STEP_OF = { SUBMITTED: 0, REVISION_REQUIRED: 1, UNDER_REVIEW: 1, RESERVED: 2, APPROVED: 2, COMPLETION_NOTICE: 3, IN_SERVICE: 4, COMPLETED: 4, CLOSED: 6 };

export function RequestProgress({ request }) {
  if (["REJECTED", "CANCELLED", "EXPIRED"].includes(request.status)) return <StatusBadge status={request.status} />;
  const steps = (request.type === "DUCT_RESERVATION" ? RES_STEPS : ACC_STEPS).map((s) => t(s));
  return <ProgressStepper steps={steps} current={STEP_OF[request.status] ?? 0} />;
}

export function RequestSummary({ request: r, rules, showOperator = false }) {
  const purpose = tx(r.purposeLabel);
  const cableLabel = rules.cableTypes.find((c) => c.code === r.cableType)?.label;
  const spliceLabel = rules.spliceTypes.find((s) => s.code === r.spliceType)?.label;
  return (
    <dl className="kv">
      <dt>{t("Type")}</dt>
      <dd>{t(REQUEST_TYPES[r.type])}</dd>
      {showOperator && (
        <>
          <dt>{t("Operator")}</dt>
          <dd>{t(operatorName(r.operator))}</dd>
        </>
      )}
      <dt>{t("Submitted")}</dt>
      <dd>{t("{date} by {name}", { date: formatDateTime(r.submittedAt), name: r.createdByName })}</dd>
      <dt>{t("Status")}</dt>
      <dd className="btn-row" style={{ gap: 6 }}>
        <StatusBadge status={r.status} /> <SlaBadge request={r} rules={rules} />
      </dd>
      {r.type === "DUCT_RESERVATION" ? (
        <>
          <dt>{t("Route")}</dt>
          <dd>
            {r.ductIds.length === 1 ? t("1 span") : t("{n} spans", { n: r.ductIds.length })}
            {t(", ")}
            {formatLength(r.lengthM)}: <span className="small id-list">{r.ductIds.join(", ")}</span>
          </dd>
          <dt>{t("Cables")}</dt>
          <dd>
            {t("{count} x {item}", { count: r.cableCount, item: cableLabel ? tx(cableLabel) : r.cableType })}
          </dd>
          {r.manholeIds?.length > 0 && (
            <>
              <dt>{t("Splices")}</dt>
              <dd>
                {t("{count} x {type} at {manholes}", {
                  count: r.spliceCount ?? 0,
                  type: spliceLabel ? tx(spliceLabel) : r.spliceType,
                  manholes: r.manholeIds.join(", "),
                })}
              </dd>
            </>
          )}
          {r.expiresAt && (
            <>
              <dt>{t("Valid until")}</dt>
              <dd>
                {formatDate(r.expiresAt)}
                {r.status === "RESERVED" && (
                  <span className="muted">
                    {" ("}
                    {t("{n} days left", { n: daysBetween(new Date(), r.expiresAt) })}
                    {r.extensions ? `${t(", ")}${t("extended {n}x", { n: r.extensions })}` : ""}
                    {")"}
                  </span>
                )}
              </dd>
            </>
          )}
        </>
      ) : (
        <>
          <dt>{t("Purpose")}</dt>
          <dd>{purpose}</dd>
          <dt>{t("Access windows")}</dt>
          <dd>
            {r.windows.map((w) => (
              <div key={w.manholeId} className="small">
                <span className="id">{w.manholeId}</span>: {formatDate(w.start)} - {formatDate(w.end)}
              </div>
            ))}
          </dd>
          {r.reservationId && (
            <>
              <dt>{t("Linked reservation")}</dt>
              <dd className="id">{r.reservationId}</dd>
            </>
          )}
          <dt>{t("Contractor")}</dt>
          <dd>
            {r.contractor} {r.contractorContact && <span className="muted">({r.contractorContact})</span>}
          </dd>
        </>
      )}
      {r.internalRef && (
        <>
          <dt>{t("Internal ref.")}</dt>
          <dd>{r.internalRef}</dd>
        </>
      )}
      {r.workOrderId && (
        <>
          <dt>{t("Work order")}</dt>
          <dd className="id">{r.workOrderId}</dd>
        </>
      )}
      {r.assignedTo && (
        <>
          <dt>{t("CRA reviewer")}</dt>
          <dd>{r.assignedTo.name}</dd>
        </>
      )}
      {r.lockedBy && (
        <>
          <dt>{t("Lock")}</dt>
          <dd>
            <span className="badge outline">
              <IconLock size={12} /> {t("Locked by CRA ({name})", { name: r.lockedBy.name })}
            </span>
          </dd>
        </>
      )}
      {r.override && (
        <>
          <dt>{t("Override")}</dt>
          <dd className="small">
            {r.override.by}: {r.override.justification}
          </dd>
        </>
      )}
    </dl>
  );
}

export function HistoryTimeline({ history }) {
  return (
    <ol className="timeline">
      {[...history].reverse().map((h, i) => (
        <li key={i}>
          <div>
            <strong>{h.to && h.from !== h.to ? (STATUS[h.to] ? t(STATUS[h.to].label) : h.to) : t("Update")}</strong>
            {h.note && <span> - {tx(h.note)}</span>}
          </div>
          <div className="when">
            {formatDateTime(h.ts)}
            {t(", ")}
            {h.by ? tx(h.by) : ""}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function Conversation({ comments, onSend, disabled }) {
  const [text, setText] = useState("");
  return (
    <div className="stack" style={{ gap: 8 }}>
      {comments.length === 0 && <p className="small muted" style={{ margin: 0 }}>{t("No messages yet.")}</p>}
      {comments.map((c, i) => (
        <div key={i} className="small" style={{ background: c.role?.startsWith("CRA") ? "var(--maroon-50)" : "var(--surface-2)", padding: "8px 10px", borderRadius: 6 }}>
          <div>
            <strong>{c.by}</strong> <span className="muted">{formatDateTime(c.ts)}</span>
          </div>
          <div dir="auto">{tx(c.text)}</div>
        </div>
      ))}
      {onSend && (
        <form
          className="btn-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (!text.trim()) return;
            onSend(text.trim());
            setText("");
          }}
        >
          <input className="input" dir="auto" style={{ flex: 1 }} value={text} onChange={(e) => setText(e.target.value)} placeholder={t("Write a message")} disabled={disabled} aria-label={t("Message")} />
          <button className="btn" disabled={disabled}>
            <IconSend size={15} className="flip-rtl" /> {t("Send")}
          </button>
        </form>
      )}
    </div>
  );
}

export function Attachments({ files }) {
  if (!files?.length) return <p className="small muted" style={{ margin: 0 }}>{t("No documents.")}</p>;
  return (
    <div className="table-wrap">
      <table className="data">
        <thead>
          <tr>
            <th>{t("File")}</th>
            <th>{t("Category")}</th>
            <th>{t("Version")}</th>
            <th>{t("Uploaded")}</th>
          </tr>
        </thead>
        <tbody>
          {files.map((f, i) => (
            <tr key={i}>
              <td>{f.name}</td>
              <td>{tx(f.category || "Supporting")}</td>
              <td className="num">v{f.version || 1}</td>
              <td className="small">
                {formatDate(f.uploadedAt)} {f.uploadedBy}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
