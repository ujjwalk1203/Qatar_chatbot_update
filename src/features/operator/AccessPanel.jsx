import { useEffect, useMemo, useRef, useState } from "react";
import { validateAccessRequest, suggestFreeWindow } from "../../domain/requests.js";
import { requestsById } from "../../services/selectors.js";
import { api } from "../../services/api.js";
import { useAsyncAction } from "../../hooks/useAsyncAction.js";
import { ManholeLayoutView } from "../../components/ManholeLayoutView.jsx";
import { FilePicker } from "../../components/FilePicker.jsx";
import { ErrorBox, Notice } from "../../components/Status.jsx";
import { Modal } from "../../components/Modal.jsx";
import { IconClose, IconCheck } from "../../components/icons.js";
import { addDays, toISODate, daysBetween } from "../../domain/dates.js";
import { navigate } from "../../router.jsx";
import { BLOCKS_MANHOLE_DATES } from "../../domain/constants.js";
import { t, tx } from "../../i18n/index.js";

/**
 * Manhole Access Request (tender 2.3.3, 3.3.4): select manholes, give the
 * purpose, dates and contractor, link an approved reservation for cable
 * installation, check date conflicts, submit.
 */
export function AccessPanel({ user, state, selection, setSelection, revising, onClose }) {
  const rules = state.rules;
  const defStart = toISODate(addDays(new Date(), rules.accessMinLeadDays + 1));
  const [form, setForm] = useState(() =>
    revising
      ? { purpose: revising.purpose, reservationId: revising.reservationId || "", start: revising.windows[0]?.start, end: revising.windows[0]?.end, contractor: revising.contractor, contractorContact: revising.contractorContact, internalRef: revising.internalRef, remarks: "", attachments: [] }
      : { purpose: "", reservationId: "", start: defStart, end: toISODate(addDays(defStart, 1)), contractor: "", contractorContact: "", internalRef: "", remarks: "", attachments: [] }
  );
  const [rows, setRows] = useState(() => (revising ? Object.fromEntries(revising.windows.map((w) => [w.manholeId, { start: w.start, end: w.end }])) : {}));
  const [check, setCheck] = useState(null);
  const [focusMh, setFocusMh] = useState(null);
  const [done, setDone] = useState(null);
  const { run, busy, error, setError } = useAsyncAction();
  const resultRef = useRef(null);
  useEffect(() => {
    if (check || error) resultRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [check, error]);

  useEffect(() => {
    if (revising) setSelection(revising.manholeIds);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revising?.id]);

  const mhIds = selection.filter((id) => id.startsWith("MH-"));
  const ignoredDucts = selection.length - mhIds.length;
  const manholes = mhIds.map((id) => state.network.manholes.find((m) => m.assetId === id)).filter(Boolean);
  const purpose = rules.accessPurposes.find((p) => p.code === form.purpose);
  const myReservations = state.requests.filter((r) => r.operator === user.operator && r.type === "DUCT_RESERVATION" && r.status === "RESERVED");
  const byId = useMemo(() => requestsById(state), [state]);
  const shownMh = focusMh && mhIds.includes(focusMh) ? focusMh : mhIds[0];
  const otherRequests = revising ? state.requests.filter((r) => r.id !== revising.id) : state.requests;

  const bookings = (mhId) =>
    otherRequests
      .filter((r) => r.type === "MANHOLE_ACCESS" && BLOCKS_MANHOLE_DATES.includes(r.status))
      .flatMap((r) => r.windows.filter((w) => w.manholeId === mhId).map((w) => ({ ...w, mine: r.operator === user.operator, id: r.id })));

  const inputKey = JSON.stringify([mhIds, form.purpose, form.reservationId, form.start, form.end, form.contractor, rows]);
  useEffect(() => setCheck(null), [inputKey]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const payload = () => ({ manholeIds: mhIds, rows, ...form });

  const runCheck = () => {
    setError(null);
    setCheck(validateAccessRequest({ ...payload(), excludeId: revising?.id }, { network: state.network, rules, requests: otherRequests, operator: user.operator, maintenance: state.maintenance }));
  };

  const applySuggestion = (mhId) => {
    const r = rows[mhId] || {};
    const len = daysBetween(r.start || form.start, r.end || form.end) + 1;
    const s = suggestFreeWindow(mhId, len, r.start || form.start, otherRequests);
    if (s) setRows((x) => ({ ...x, [mhId]: s }));
  };

  const submit = () =>
    run(() => (revising ? api.resubmitRequest(user, revising.id, payload()).then(() => ({ id: revising.id, resubmitted: true })) : api.submitAccessRequest(user, payload())), { onDone: setDone });

  return (
    <aside className="workpanel" aria-label={t("Manhole access request")}>
      <header>
        <h2>{revising ? t("Revise {id}", { id: revising.id }) : t("Manhole access request")}</h2>
        <button className="icon-btn" aria-label={t("Close")} onClick={onClose}>
          <IconClose size={18} />
        </button>
      </header>
      <div className="body">
        {revising && <Notice tone="warning">{t("CRA asked for changes:")} <em>{tx(revising.history.at(-1)?.note)}</em></Notice>}
        <section className="stack" style={{ gap: 8 }}>
          <h3>{t("1. Manholes and access dates")}</h3>
          {mhIds.length === 0 ? (
            <p className="muted small" style={{ margin: 0 }}>{t("Select manholes or joint boxes on the map (S or B), or find them with Search (PIN / building).")}</p>
          ) : (
            <>
              <div className="form-grid" style={{ gridTemplateColumns: "1fr 1fr" }}>
                <label className="field">
                  <span>{t("Start date (all)")}</span>
                  <input className="input" type="date" value={form.start} onChange={set("start")} />
                </label>
                <label className="field">
                  <span>{t("End date (all)")}</span>
                  <input className="input" type="date" value={form.end} onChange={set("end")} />
                </label>
              </div>
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>{t("Manhole")}</th>
                      <th>{t("Start")}</th>
                      <th>{t("End")}</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {manholes.map((m) => {
                      const conflict = check?.conflicts?.some((c) => c.manholeId === m.assetId);
                      return (
                        <tr key={m.assetId} className={shownMh === m.assetId ? "selected" : ""}>
                          <td style={{ cursor: "pointer" }} onClick={() => setFocusMh(m.assetId)}>
                            <div className="id">{m.assetId}</div>
                            <div className="small muted">{tx(m.mhType)}</div>
                          </td>
                          <td>
                            <input className={`input ${conflict ? "invalid" : ""}`} style={{ height: 28, width: 128, padding: "0 6px" }} type="date" value={rows[m.assetId]?.start || form.start} onChange={(e) => setRows((x) => ({ ...x, [m.assetId]: { ...x[m.assetId], start: e.target.value, end: x[m.assetId]?.end || form.end } }))} aria-label={t("{id} start", { id: m.assetId })} />
                          </td>
                          <td>
                            <input className={`input ${conflict ? "invalid" : ""}`} style={{ height: 28, width: 128, padding: "0 6px" }} type="date" value={rows[m.assetId]?.end || form.end} onChange={(e) => setRows((x) => ({ ...x, [m.assetId]: { ...x[m.assetId], end: e.target.value, start: x[m.assetId]?.start || form.start } }))} aria-label={t("{id} end", { id: m.assetId })} />
                          </td>
                          <td>
                            <button className="icon-btn" style={{ width: 26, height: 26 }} aria-label={t("Remove {file}", { file: m.assetId })} onClick={() => setSelection(selection.filter((x) => x !== m.assetId))}>
                              <IconClose size={13} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {check?.conflicts?.length > 0 && (
                <div className="btn-row">
                  {[...new Set(check.conflicts.map((c) => c.manholeId))].map((id) => (
                    <button key={id} className="btn small" onClick={() => applySuggestion(id)}>
                      {t("Use next free dates for {id}", { id })}
                    </button>
                  ))}
                </div>
              )}
              {ignoredDucts > 0 && <p className="small muted" style={{ margin: 0 }}>{t("{n} duct span(s) in the selection are ignored for access requests.", { n: ignoredDucts })}</p>}
            </>
          )}
        </section>

        {shownMh && (
          <section className="stack" style={{ gap: 6 }}>
            <ManholeLayoutView network={state.network} manholeId={shownMh} user={user} requestsById={byId} threshold={rules.allowedUtilizationPct} accessWindows={bookings(shownMh)} />
            {bookings(shownMh).length > 0 && (
              <div className="small">
                {t("Existing bookings on {id}:", { id: shownMh })}{" "}
                {bookings(shownMh)
                  .map((b) => `${t("{start} to {end}", { start: b.start, end: b.end })} (${b.mine ? t("your {id}", { id: b.id }) : t("another licensee")})`)
                  .join(t("; "))}
              </div>
            )}
          </section>
        )}

        <section className="stack" style={{ gap: 10 }}>
          <h3>{t("2. Work details")}</h3>
          <label className="field">
            <span>{t("Purpose of access")}</span>
            <select className="input" value={form.purpose} onChange={set("purpose")}>
              <option value="">{t("Choose…")}</option>
              {rules.accessPurposes.map((p) => (
                <option key={p.code} value={p.code}>
                  {tx(p.label)}
                </option>
              ))}
            </select>
          </label>
          {(purpose?.requiresReservation || form.reservationId) && (
            <label className="field">
              <span>{purpose?.requiresReservation ? t("Approved duct reservation ID (required)") : t("Approved duct reservation ID (optional)")}</span>
              <select className="input" value={form.reservationId} onChange={set("reservationId")}>
                <option value="">{t("Choose…")}</option>
                {myReservations.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id} - {t("{n} spans, valid to {date}", { n: r.ductIds.length, date: r.expiresAt?.slice(0, 10) })}
                  </option>
                ))}
              </select>
              {myReservations.length === 0 && <span className="hint">{t("You have no reserved (approved) duct reservations.")}</span>}
            </label>
          )}
          <div className="form-grid" style={{ gridTemplateColumns: "1.4fr 1fr" }}>
            <label className="field">
              <span>{t("Contractor")}</span>
              <input className="input" dir="auto" value={form.contractor} onChange={set("contractor")} />
            </label>
            <label className="field">
              <span>{t("Contact phone")}</span>
              <input className="input" dir="ltr" value={form.contractorContact} onChange={set("contractorContact")} placeholder="+974" />
            </label>
          </div>
          <label className="field">
            <span>{t("Remarks / justification")}</span>
            <textarea className="input" dir="auto" rows={2} value={form.remarks} onChange={set("remarks")} />
          </label>
          <FilePicker rules={rules} files={form.attachments} onChange={(f) => setForm((x) => ({ ...x, attachments: f }))} label={t("Attach method statement / drawings")} />
        </section>

        <section className="stack" style={{ gap: 8 }} ref={resultRef}>
          {check && !check.ok && <ErrorBox error={{ message: t("The request can't be submitted yet"), details: check.errors }} />}
          {check?.ok && <Notice tone="good">{t("Dates are free and all details are complete.")}</Notice>}
          {check?.warnings?.length > 0 && <Notice tone="warning">{check.warnings.map((w) => tx(w)).join(" ")}</Notice>}
          <ErrorBox error={error} />
        </section>
      </div>
      <footer>
        <button className="btn" onClick={runCheck} disabled={!mhIds.length}>
          <IconCheck size={16} /> {t("Check dates & details")}
        </button>
        <button className="btn primary" onClick={submit} disabled={!check?.ok || busy}>
          {busy ? t("Submitting…") : revising ? t("Resubmit request") : t("Submit request")}
        </button>
      </footer>

      {done && (
        <Modal
          title={done.resubmitted ? t("Request resubmitted") : t("Access request submitted")}
          onClose={() => { setDone(null); setSelection([]); onClose(); }}
          footer={
            <button className="btn primary" onClick={() => navigate(`/operator/requests?id=${done.id}`)}>
              {t("Track in My requests")}
            </button>
          }
        >
          <p style={{ margin: 0 }}>{t("Your manhole access request ID is")}</p>
          <div className="confirm-id">{done.id}</div>
          <p className="muted" style={{ margin: 0 }}>{t("CRA will review it and notify you of the decision in the portal and by e-mail.")}</p>
        </Modal>
      )}
    </aside>
  );
}
