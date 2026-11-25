import { useEffect, useMemo, useRef, useState } from "react";
import { validateReservation } from "../../domain/requests.js";
import { requestsById } from "../../services/selectors.js";
import { api } from "../../services/api.js";
import { useAsyncAction } from "../../hooks/useAsyncAction.js";
import { CrossSectionView } from "../../components/CrossSectionView.jsx";
import { ManholeLayoutView } from "../../components/ManholeLayoutView.jsx";
import { FilePicker } from "../../components/FilePicker.jsx";
import { ErrorBox, Notice } from "../../components/Status.jsx";
import { Modal } from "../../components/Modal.jsx";
import { IconClose, IconCheck } from "../../components/icons.js";
import { formatLength } from "../../domain/geo.js";
import { navigate } from "../../router.jsx";
import { t, tx, getLang } from "../../i18n/index.js";

const blank = { cableType: "", cableCount: 1, spliceType: "", spliceCount: 0, internalRef: "", comments: "", attachments: [] };

/**
 * Duct Space and Manhole Splice Reservation tool (tender 2.4.1, 3.3.3):
 * select spans -> inspect cross-section / manhole layout -> enter cable and
 * splice details -> check availability -> submit -> Reservation ID.
 */
export function ReservationPanel({ user, state, selection, setSelection, revising, mapRef, onClose }) {
  const rules = state.rules;
  const [form, setForm] = useState(() =>
    revising
      ? { ...blank, cableType: revising.cableType, cableCount: revising.cableCount, spliceType: revising.spliceType || "", spliceCount: revising.spliceCount ?? 0, internalRef: revising.internalRef }
      : blank
  );
  const [check, setCheck] = useState(null);
  const [view, setView] = useState(null);
  const [focusDuct, setFocusDuct] = useState(null);
  const [done, setDone] = useState(null);
  const { run, busy, error, setError } = useAsyncAction();
  const resultRef = useRef(null);
  useEffect(() => {
    if (check || error) resultRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [check, error]);

  useEffect(() => {
    if (revising) setSelection([...revising.ductIds, ...revising.manholeIds]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revising?.id]);

  const ductIds = selection.filter((id) => id.startsWith("DS-"));
  const mhIds = selection.filter((id) => id.startsWith("MH-"));
  const byId = useMemo(() => requestsById(state), [state]);
  const ducts = useMemo(() => ductIds.map((id) => state.network.ducts.find((d) => d.assetId === id)).filter(Boolean), [ductIds, state.network.ducts]);
  const mode = view || (ductIds.length ? "section" : mhIds.length ? "layout" : null);
  const shownDuct = ducts.find((d) => d.assetId === focusDuct) || ducts[0];
  const shownMh = mhIds[0];

  // Any change to inputs or selection invalidates the availability check
  const inputKey = JSON.stringify([selection, form.cableType, form.cableCount, form.spliceType, form.spliceCount]);
  useEffect(() => setCheck(null), [inputKey]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  // Revising a request: its own held cables must not count against itself
  const ctxById = useMemo(() => {
    if (!revising) return byId;
    return { ...byId, [revising.id]: { ...revising, status: "CANCELLED" } };
  }, [byId, revising]);

  const runCheck = () => {
    setError(null);
    const v = validateReservation({ ductIds, manholeIds: mhIds, ...form, cableCount: Number(form.cableCount), spliceCount: Number(form.spliceCount) }, { network: state.network, rules, requestsById: ctxById, maintenance: state.maintenance });
    setCheck(v);
  };

  const submit = () =>
    run(
      () => {
        const payload = { ductIds, manholeIds: mhIds, ...form, cableCount: Number(form.cableCount), spliceCount: mhIds.length ? Number(form.spliceCount) : null };
        return revising ? api.resubmitRequest(user, revising.id, payload).then(() => ({ id: revising.id, resubmitted: true })) : api.submitReservation(user, payload);
      },
      { onDone: (res) => setDone(res) }
    );

  const totalLength = ducts.reduce((s, d) => s + d.lengthM, 0);

  return (
    <aside className="workpanel" aria-label={t("Duct space reservation")}>
      <header>
        <h2>{revising ? t("Revise {id}", { id: revising.id }) : t("Duct space & splice reservation")}</h2>
        <button className="icon-btn" aria-label={t("Close")} onClick={onClose}>
          <IconClose size={18} />
        </button>
      </header>
      <div className="body">
        {revising && (
          <Notice tone="warning">
            {t("CRA asked for changes:")} <em>{tx(revising.history.at(-1)?.note)}</em>
          </Notice>
        )}

        <section className="stack" style={{ gap: 6 }}>
          <h3>{t("1. Selected route")}</h3>
          {selection.length === 0 ? (
            <p className="muted small" style={{ margin: 0 }}>
              {t("Use Select (S) or Select by box (B) to pick contiguous duct spans. Add manholes to plan splices.")}
            </p>
          ) : (
            <>
              <div className="small">
                {getLang() === "en" ? (
                  <>
                    <strong>{ductIds.length}</strong> span{ductIds.length === 1 ? "" : "s"} ({formatLength(totalLength)}), <strong>{mhIds.length}</strong> manhole{mhIds.length === 1 ? "" : "s"} for splices
                  </>
                ) : (
                  `${t("{n} spans", { n: ductIds.length })} (${formatLength(totalLength)})${t(", ")}${t("{n} manholes", { n: mhIds.length })} ${t("for splices")}`
                )}
                <span className="muted"> - {t("limit {n} manholes per request", { n: rules.maxManholesPerRequest })}</span>
              </div>
              <div className="chips">
                {selection.map((id) => (
                  <span key={id} className="chip">
                    <button style={{ padding: 0, color: "inherit" }} onClick={() => (id.startsWith("DS-") ? (setFocusDuct(id), setView("section")) : setView("layout"))}>
                      {id}
                    </button>
                    <button aria-label={t("Remove {file}", { file: id })} onClick={() => setSelection(selection.filter((x) => x !== id))}>
                      <IconClose size={11} />
                    </button>
                  </span>
                ))}
              </div>
            </>
          )}
        </section>

        {mode && (
          <section>
            <div className="tabs" role="tablist">
              <button role="tab" aria-selected={mode === "section"} className={mode === "section" ? "on" : ""} disabled={!ductIds.length} onClick={() => setView("section")}>
                {t("Duct cross-section")}
              </button>
              <button role="tab" aria-selected={mode === "layout"} className={mode === "layout" ? "on" : ""} disabled={!mhIds.length} onClick={() => setView("layout")}>
                {t("Manhole layout")}
              </button>
            </div>
            {mode === "section" && shownDuct && (
              <>
                {ducts.length > 1 && (
                  <select className="input" style={{ marginBottom: 8 }} value={shownDuct.assetId} onChange={(e) => setFocusDuct(e.target.value)} aria-label={t("Span to display")}>
                    {ducts.map((d) => (
                      <option key={d.assetId} value={d.assetId}>
                        {d.assetId} ({tx(d.ductClass)}{t(", ")}{t("{n} m", { n: d.lengthM })})
                      </option>
                    ))}
                  </select>
                )}
                <CrossSectionView duct={shownDuct} user={user} requestsById={ctxById} threshold={rules.allowedUtilizationPct} proposed={check?.capacity?.[shownDuct.assetId]?.placements || []} />
              </>
            )}
            {mode === "layout" && shownMh && (
              <ManholeLayoutView
                network={state.network}
                manholeId={shownMh}
                user={user}
                requestsById={ctxById}
                threshold={rules.allowedUtilizationPct}
                proposedSplice={form.spliceType ? { operator: user.operator, count: Number(form.spliceCount) || 0, type: form.spliceType } : null}
              />
            )}
          </section>
        )}

        <section className="stack" style={{ gap: 10 }}>
          <h3>{t("2. Request details")}</h3>
          <div className="form-grid" style={{ gridTemplateColumns: "1.6fr 1fr" }}>
            <label className="field">
              <span>{t("Cable type")}</span>
              <select className="input" value={form.cableType} onChange={set("cableType")} disabled={!ductIds.length}>
                <option value="">{t("Choose…")}</option>
                {rules.cableTypes.map((c) => (
                  <option key={c.code} value={c.code}>
                    {tx(c.label)} ({t("{n} mm", { n: c.diameterMm })})
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>{t("Number of cables")}</span>
              <input className="input num" type="number" min="1" max={rules.maxCablesPerRequest} value={form.cableCount} onChange={set("cableCount")} disabled={!ductIds.length} />
            </label>
          </div>
          {mhIds.length > 0 && (
            <div className="form-grid" style={{ gridTemplateColumns: "1.6fr 1fr" }}>
              <label className="field">
                <span>{t("Splice type")}</span>
                <select className="input" value={form.spliceType} onChange={set("spliceType")}>
                  <option value="">{t("Choose…")}</option>
                  {rules.spliceTypes.map((s) => (
                    <option key={s.code} value={s.code}>
                      {tx(s.label)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>{t("Planned splices per manhole")}</span>
                <input className="input num" type="number" min="0" value={form.spliceCount} onChange={set("spliceCount")} />
              </label>
            </div>
          )}
          <label className="field">
            <span>{t("Your internal reference (optional)")}</span>
            <input className="input" dir="auto" value={form.internalRef} onChange={set("internalRef")} placeholder={t("e.g. project or order number")} />
          </label>
          <label className="field">
            <span>{t("Comments for CRA")}</span>
            <textarea className="input" dir="auto" rows={2} value={form.comments} onChange={set("comments")} />
          </label>
          <FilePicker rules={rules} files={form.attachments} onChange={(f) => setForm((x) => ({ ...x, attachments: f }))} label={t("Attach drawings (optional)")} />
        </section>

        <section className="stack" style={{ gap: 8 }} ref={resultRef}>
          <h3>{t("3. Check availability")}</h3>
          {check && !check.ok && <ErrorBox error={{ message: t("Not available as requested"), details: check.errors }} />}
          {check?.ok && (
            <Notice tone="good">
              {t("Space is available on all {n} span(s) within the {pct}% limit. You can submit the request.", { n: ductIds.length, pct: rules.allowedUtilizationPct })}
            </Notice>
          )}
          {check?.warnings?.length > 0 && (
            <Notice tone="warning">
              <ul style={{ margin: 0, paddingInlineStart: 16 }}>
                {check.warnings.map((w) => (
                  <li key={w}>{tx(w)}</li>
                ))}
              </ul>
            </Notice>
          )}
          {check?.capacity && Object.keys(check.capacity).length > 0 && (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>{t("Span")}</th>
                    <th>{t("Fullest bore now")}</th>
                    <th>{t("After request")}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(check.capacity).map(([id, a]) => (
                    <tr key={id} className="clickable" onClick={() => { setFocusDuct(id); setView("section"); mapRef.current?.flash([id]); }}>
                      <td className="id">{id}</td>
                      <td className="num">{Math.round(Math.max(...Object.values(a.before)))}%</td>
                      <td className="num">{Math.round(Math.max(...Object.values(a.after)))}%</td>
                      <td>{a.ok ? <span className="badge good">{t("Fits")}</span> : <span className="badge critical">{t("No space")}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <ErrorBox error={error} />
        </section>
      </div>
      <footer>
        <button className="btn" onClick={runCheck} disabled={!selection.length}>
          <IconCheck size={16} /> {t("Check availability")}
        </button>
        <button className="btn primary" onClick={submit} disabled={!check?.ok || busy}>
          {busy ? t("Submitting…") : revising ? t("Resubmit request") : t("Submit reservation")}
        </button>
      </footer>

      {done && (
        <Modal
          title={done.resubmitted ? t("Request resubmitted") : t("Reservation submitted")}
          onClose={() => { setDone(null); setSelection([]); setForm(blank); onClose(); }}
          footer={
            <>
              <button className="btn" onClick={() => { setDone(null); setSelection([]); setForm(blank); }}>
                {t("New reservation")}
              </button>
              <button className="btn primary" onClick={() => navigate(`/operator/requests?id=${done.id}`)}>
                {t("Track in My requests")}
              </button>
            </>
          }
        >
          <p style={{ margin: 0 }}>{t("Your reservation ID is")}</p>
          <div className="confirm-id">{done.id}</div>
          <p className="muted" style={{ margin: 0 }}>
            {t("CRA will review it within {n} working days. The duct space is held for you while the request is open (first come, first served).", { n: rules.slaReviewWorkingDays })}
          </p>
          {done.warnings?.length > 0 && <Notice tone="warning">{done.warnings.map((w) => tx(w)).join(" ")}</Notice>}
        </Modal>
      )}
    </aside>
  );
}
