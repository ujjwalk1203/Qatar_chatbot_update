import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../../auth/AuthContext.jsx";
import { useAppState } from "../../hooks/useAppState.js";
import { api } from "../../services/api.js";
import { useAsyncAction } from "../../hooks/useAsyncAction.js";
import { mapFeatures, requestsById, operatorName, SYMBOLOGY_MODES } from "../../services/selectors.js";
import { isCra, can } from "../../domain/permissions.js";
import { LIFECYCLE } from "../../domain/constants.js";
import { MapWorkspace } from "../../map/MapWorkspace.jsx";
import { CrossSectionView } from "../../components/CrossSectionView.jsx";
import { ManholeLayoutView } from "../../components/ManholeLayoutView.jsx";
import { StatusBadge } from "../../components/Status.jsx";
import { IconClose, IconLock, IconUnlock } from "../../components/icons.js";
import { navigate } from "../../router.jsx";
import { t, tx } from "../../i18n/index.js";

// CRA network map with status symbology (tender 3.4.2) - also the read-only
// map for Ashghal consultants.
export function NetworkMapPage({ query }) {
  const { user } = useAuth();
  const state = useAppState();
  const mapRef = useRef(null);
  const [selection, setSelection] = useState([]);
  const [symbology, setSymbology] = useState(isCra(user) ? "status" : "lifecycle");
  const [asset, setAsset] = useState(null);
  const features = useMemo(() => mapFeatures(state, user, symbology), [state, user, symbology]);
  const modes = useMemo(() => Object.fromEntries(Object.entries(SYMBOLOGY_MODES).filter(([, m]) => isCra(user) || !m.craOnly)), [user]);

  useEffect(() => {
    const ids = query.focus ? query.focus.split(",") : null;
    const project = query.project ? state.network.projects.find((p) => p.projectId === query.project) : null;
    if (!ids && !project) return;
    if (ids) setSelection(ids);
    let n = 0;
    const t = setInterval(() => {
      if (mapRef.current?.ready || ++n > 40) {
        clearInterval(t);
        if (ids) mapRef.current?.zoomToAssets(ids);
        if (project) mapRef.current?.zoomToRing(project.ring, project.name);
      }
    }, 250);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query.focus, query.project]);

  return (
    <MapWorkspace ref={mapRef} features={features} selection={selection} onSelectionChange={setSelection} symbologyModes={modes} symbology={symbology} onSymbology={setSymbology} onIdentify={setAsset} hint={!asset ? t("Click a duct or manhole to see its cross-section, layout and requests.") : null}>
      {asset && <AssetPanel assetId={asset} user={user} state={state} onClose={() => setAsset(null)} />}
    </MapWorkspace>
  );
}

function AssetPanel({ assetId, user, state, onClose }) {
  const byId = useMemo(() => requestsById(state), [state]);
  const { run } = useAsyncAction();
  const duct = state.network.ducts.find((d) => d.assetId === assetId);
  const mh = state.network.manholes.find((m) => m.assetId === assetId);
  const a = duct || mh;
  if (!a) return null;
  const reqs = isCra(user) ? state.requests.filter((r) => (r.ductIds || []).includes(assetId) || (r.manholeIds || []).includes(assetId)) : [];
  const project = a.projectId ? state.network.projects.find((p) => p.projectId === a.projectId) : null;

  return (
    <aside className="workpanel" aria-label={t("Asset {id}", { id: assetId })}>
      <header>
        <h2 className="id">{assetId}</h2>
        <button className="icon-btn" aria-label={t("Close")} onClick={onClose}>
          <IconClose size={18} />
        </button>
      </header>
      <div className="body">
        <dl className="kv">
          <dt>{t("Type")}</dt>
          <dd>{duct ? t("{class} duct span, {length} m", { class: tx(duct.ductClass), length: duct.lengthM }) : `${tx(mh.mhType)} ${mh.size ? `(${mh.size})` : ""}`}</dd>
          <dt>{t("Location")}</dt>
          <dd>{tx(a.street)}{t(", ")}{t("zone {zone}", { zone: a.zone })}</dd>
          <dt>{t("Lifecycle")}</dt>
          <dd>{t(LIFECYCLE[a.lifecycle].label)}{a.lifecycle !== "IPL" ? `${t(", ")}${t("{pct}% built", { pct: a.progressPct })}` : ""}</dd>
          {project && (
            <>
              <dt>{t("Project")}</dt>
              <dd>{tx(project.name)} ({project.projectId})</dd>
            </>
          )}
          {(a.locked || a.blocked || a.restricted) && (
            <>
              <dt>{t("Flags")}</dt>
              <dd>{[a.locked && "Locked by CRA", a.blocked && "Blocked", a.restricted && "Restricted"].filter(Boolean).map((f) => t(f)).join(t(", "))}</dd>
            </>
          )}
        </dl>
        {can(user, "request:lock") && (
          <div className="btn-row">
            <button className="btn small" onClick={() => run(() => api.setAssetLock(user, assetId, !a.locked), { success: a.locked ? t("{id} unlocked", { id: assetId }) : t("{id} locked - no new requests", { id: assetId }) })}>
              {a.locked ? <IconUnlock size={15} /> : <IconLock size={15} />} {a.locked ? t("Unlock") : t("Lock (dispute / review)")}
            </button>
          </div>
        )}
        {duct ? (
          <CrossSectionView duct={duct} user={user} requestsById={byId} threshold={state.rules.allowedUtilizationPct} />
        ) : (
          <ManholeLayoutView network={state.network} manholeId={assetId} user={user} requestsById={byId} threshold={state.rules.allowedUtilizationPct} />
        )}
        {isCra(user) && (
          <section className="stack" style={{ gap: 6 }}>
            <h3>{t("Requests on this asset ({n})", { n: reqs.length })}</h3>
            {reqs.length === 0 && <p className="small muted" style={{ margin: 0 }}>{t("None.")}</p>}
            {reqs.map((r) => (
              <button key={r.id} className="user-card" onClick={() => navigate(`/cra/review/${r.id}`)}>
                <span className="btn-row" style={{ justifyContent: "space-between" }}>
                  <span className="id">{r.id}</span>
                  <StatusBadge status={r.status} />
                </span>
                <span className="small muted">{t(operatorName(r.operator))}</span>
              </button>
            ))}
          </section>
        )}
      </div>
    </aside>
  );
}
