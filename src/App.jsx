import { useEffect, useRef } from "react";
import { AuthProvider, useAuth } from "./auth/AuthContext.jsx";
import { ToastProvider } from "./components/Toast.jsx";
import { useRoute, matchPath, navigate, clearRoute } from "./router.jsx";
import { ROLES } from "./domain/constants.js";
import { Shell } from "./features/common/Shell.jsx";
import { LoginPage } from "./features/common/LoginPage.jsx";
import { NotificationsPage } from "./features/common/NotificationsPage.jsx";
import { OperatorMapPage } from "./features/operator/OperatorMapPage.jsx";
import { MyRequestsPage } from "./features/operator/MyRequestsPage.jsx";
import { OperatorDashboard } from "./features/operator/OperatorDashboard.jsx";
import { ReviewQueuePage } from "./features/cra/ReviewQueuePage.jsx";
import { ReviewPage } from "./features/cra/ReviewPage.jsx";
import { NetworkMapPage } from "./features/cra/NetworkMapPage.jsx";
import { WorkOrdersPage } from "./features/cra/WorkOrdersPage.jsx";
import { InspectionsPage } from "./features/cra/InspectionsPage.jsx";
import { ReportsPage } from "./features/cra/ReportsPage.jsx";
import { AuditPage } from "./features/cra/AuditPage.jsx";
import { AdminPage } from "./features/cra/AdminPage.jsx";
import { can } from "./domain/permissions.js";
import { homeFor } from "./features/common/home.js";
import { t } from "./i18n/index.js";

// Route table: path pattern, page, who may open it
const ROUTES = [
  { path: "/operator/map", page: OperatorMapPage, portal: "operator", full: true },
  { path: "/operator/requests", page: MyRequestsPage, portal: "operator" },
  { path: "/operator/dashboard", page: OperatorDashboard, portal: "operator" },
  { path: "/external/workorders", page: WorkOrdersPage, portal: "external" },
  { path: "/external/map", page: NetworkMapPage, portal: "external", full: true },
  { path: "/cra/queue", page: ReviewQueuePage, portal: "cra" },
  { path: "/cra/review/:id", page: ReviewPage, portal: "cra", full: true },
  { path: "/cra/map", page: NetworkMapPage, portal: "cra", full: true },
  { path: "/cra/workorders", page: WorkOrdersPage, portal: "cra" },
  { path: "/cra/inspections", page: InspectionsPage, portal: "cra" },
  { path: "/cra/reports", page: ReportsPage, portal: "cra" },
  { path: "/cra/audit", page: AuditPage, portal: "cra", allow: (u) => can(u, "audit:view") },
  { path: "/cra/admin", page: AdminPage, portal: "cra", allow: (u) => can(u, "admin:rules") },
  { path: "/notifications", page: NotificationsPage, portal: "any" },
];

function Router() {
  const { user, booting } = useAuth();
  const route = useRoute();

  // When a signed-in user is signed out - by the Sign out button, the idle
  // timeout, a suspended account or an ended session - drop the old page from
  // the address bar, so it goes back to the plain site address.
  const wasSignedIn = useRef(false);
  useEffect(() => {
    if (user) wasSignedIn.current = true;
    else if (wasSignedIn.current && !booting) {
      wasSignedIn.current = false;
      clearRoute();
    }
  }, [user, booting]);
  if (booting) {
    return (
      <div className="boot" role="status">
        <span className="boot-spinner" aria-hidden="true" />
        {t("Restoring your session…")}
      </div>
    );
  }
  if (!user) return <LoginPage />;

  let match = null;
  let params = null;
  for (const r of ROUTES) {
    params = matchPath(r.path, route.path);
    if (params) {
      match = r;
      break;
    }
  }
  const portal = ROLES[user.role]?.portal;
  const allowed = match && (match.portal === "any" || match.portal === portal) && (!match.allow || match.allow(user));
  if (!allowed) {
    queueMicrotask(() => navigate(homeFor(user), { replace: true }));
    return null;
  }
  const Page = match.page;
  return (
    <Shell full={match.full}>
      <Page params={params} query={route.query} />
    </Shell>
  );
}

export function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <Router />
      </AuthProvider>
    </ToastProvider>
  );
}
