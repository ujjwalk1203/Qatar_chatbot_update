import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../../auth/AuthContext.jsx";
import { useAppState } from "../../hooks/useAppState.js";
import { mapFeatures } from "../../services/selectors.js";
import { MapWorkspace } from "../../map/MapWorkspace.jsx";
import { IconReserve, IconAccess, IconBlockage } from "../../components/icons.js";
import { ReservationPanel } from "./ReservationPanel.jsx";
import { AccessPanel } from "./AccessPanel.jsx";
import { BlockagePanel } from "./BlockagePanel.jsx";
import { t } from "../../i18n/index.js";

const TASKS = [
  { id: "reserve", label: "Duct space & splice reservation", icon: IconReserve },
  { id: "access", label: "Manhole access request", icon: IconAccess },
  { id: "blockage", label: "Report a blockage", icon: IconBlockage },
];

export function OperatorMapPage({ query }) {
  const { user } = useAuth();
  const state = useAppState();
  const mapRef = useRef(null);
  const [selection, setSelection] = useState([]);
  const revising = query.revise ? state.requests.find((r) => r.id === query.revise && r.operator === user.operator) : null;
  const [task, setTask] = useState(revising ? (revising.type === "DUCT_RESERVATION" ? "reserve" : "access") : query.task || null);
  const features = useMemo(() => mapFeatures(state, user, "status"), [state, user]);
  const taskTools = useMemo(() => TASKS.map((x) => ({ ...x, label: t(x.label) })), []);

  // Open a request on the map (from My requests or a notification)
  const focusId = query.focus || query.revise;
  useEffect(() => {
    const req = focusId && state.requests.find((r) => r.id === focusId && r.operator === user.operator);
    if (!req) return;
    const ids = req.type === "DUCT_RESERVATION" ? [...req.ductIds, ...req.manholeIds] : req.manholeIds;
    setSelection(ids);
    let tries = 0;
    const t = setInterval(() => {
      if (mapRef.current?.ready || ++tries > 40) {
        clearInterval(t);
        mapRef.current?.zoomToAssets(ids);
      }
    }, 250);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId]);

  const hint = !task && selection.length === 0 ? t("Select duct spans or manholes (S or B), then choose a request tool on the right.") : null;

  return (
    <MapWorkspace
      ref={mapRef}
      features={features}
      selection={selection}
      onSelectionChange={setSelection}
      taskTools={taskTools}
      activeTask={task}
      onTask={setTask}
      hint={hint}
    >
      {task === "reserve" && <ReservationPanel user={user} state={state} selection={selection} setSelection={setSelection} revising={revising?.type === "DUCT_RESERVATION" ? revising : null} mapRef={mapRef} onClose={() => setTask(null)} />}
      {task === "access" && <AccessPanel user={user} state={state} selection={selection} setSelection={setSelection} revising={revising?.type === "MANHOLE_ACCESS" ? revising : null} mapRef={mapRef} onClose={() => setTask(null)} />}
      {task === "blockage" && <BlockagePanel user={user} state={state} selection={selection} onClose={() => setTask(null)} />}
    </MapWorkspace>
  );
}
