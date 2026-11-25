import { useMemo } from "react";
import { useAuth } from "../../auth/AuthContext.jsx";
import { useAppState } from "../../hooks/useAppState.js";
import { visibleRequests } from "../../domain/permissions.js";
import { STATUS } from "../../domain/constants.js";
import { formatDate, daysBetween } from "../../domain/dates.js";
import { formatLength } from "../../domain/geo.js";
import { BarChart, Stat } from "../../components/Charts.jsx";
import { StatusBadge } from "../../components/Status.jsx";
import { operatorName } from "../../services/selectors.js";
import { navigate } from "../../router.jsx";
import { t } from "../../i18n/index.js";

// Operator monitoring view (mobile friendly - tender 3.3.9)
export function OperatorDashboard() {
  const { user } = useAuth();
  const state = useAppState();
  const mine = useMemo(() => visibleRequests(user, state.requests), [state.requests, user]);

  const reserved = mine.filter((r) => r.status === "RESERVED");
  const withCra = mine.filter((r) => ["SUBMITTED", "UNDER_REVIEW", "COMPLETION_NOTICE"].includes(r.status));
  const action = mine.filter((r) => r.status === "REVISION_REQUIRED");
  const expiring = reserved.filter((r) => daysBetween(new Date(), r.expiresAt) <= 30);
  const reservedLength = reserved.reduce((s, r) => s + (r.lengthM || 0), 0);

  // Cables of this operator in the network, by status
  const cableCounts = useMemo(() => {
    const c = { "in-service": 0, reserved: 0, requested: 0 };
    for (const d of state.network.ducts)
      for (const b of d.bores)
        for (const cab of [...b.cables, ...b.subducts.flatMap((s) => s.cables)]) if (cab.operator === user.operator && c[cab.status] != null) c[cab.status]++;
    return c;
  }, [state.network, user.operator]);

  const byStatus = Object.keys(STATUS)
    .map((s) => ({ label: t(STATUS[s].label), value: mine.filter((r) => r.status === s).length }))
    .filter((x) => x.value > 0)
    .sort((a, b) => b.value - a.value);

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <h1>{t("{operator} dashboard", { operator: t(operatorName(user.operator)) })}</h1>
          <p>{t("Your requests and duct usage at a glance.")}</p>
        </div>
      </div>
      <div className="stack" style={{ gap: 16 }}>
        <div className="stat-row">
          <Stat value={action.length} label={t("Need your action")} attention={action.length > 0} sub={t("Returned by CRA for revision")} />
          <Stat value={withCra.length} label={t("With CRA")} sub={t("Submitted, under review or awaiting verification")} />
          <Stat value={reserved.length} label={t("Active reservations")} sub={t("{length} of duct route", { length: formatLength(reservedLength) })} />
          <Stat value={expiring.length} label={t("Expiring within 30 days")} attention={expiring.length > 0} />
          <Stat value={cableCounts["in-service"]} label={t("Cables in service")} sub={t("{reserved} reserved, {requested} requested", { reserved: cableCounts.reserved, requested: cableCounts.requested })} />
        </div>
        <div className="grid-2">
          <section className="panel">
            <header>
              <h2>{t("Requests by status")}</h2>
            </header>
            <div className="body">{byStatus.length ? <BarChart rows={byStatus} label={t("Requests by status")} /> : <div className="empty">{t("No requests yet.")}</div>}</div>
          </section>
          <section className="panel">
            <header>
              <h2>{t("Reservations to use soon")}</h2>
            </header>
            <div className="body stack" style={{ gap: 8 }}>
              {reserved.length === 0 && <div className="empty">{t("No active reservations.")}</div>}
              {reserved
                .slice()
                .sort((a, b) => (a.expiresAt < b.expiresAt ? -1 : 1))
                .map((r) => (
                  <button key={r.id} className="user-card" onClick={() => navigate(`/operator/requests?id=${r.id}`)}>
                    <span className="btn-row" style={{ justifyContent: "space-between" }}>
                      <span className="id">{r.id}</span>
                      <StatusBadge status={r.status} />
                    </span>
                    <span className="small muted">
                      {t("{n} spans, {length} - use by {date} ({days} days)", { n: r.ductIds.length, length: formatLength(r.lengthM), date: formatDate(r.expiresAt), days: daysBetween(new Date(), r.expiresAt) })}
                    </span>
                  </button>
                ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
