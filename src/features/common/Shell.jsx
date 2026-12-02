import { useMemo, useState, useRef, useEffect } from "react";
import { useAuth } from "../../auth/AuthContext.jsx";
import { useAppState } from "../../hooks/useAppState.js";
import { useRoute, navigate } from "../../router.jsx";
import { ROLES, OPERATORS, OPEN_FOR_REVIEW } from "../../domain/constants.js";
import { can, isCra, isOperator } from "../../domain/permissions.js";
import { notificationsFor } from "../../services/selectors.js";
import { api } from "../../services/api.js";
import { formatDateTime } from "../../domain/dates.js";
import { t, tx } from "../../i18n/index.js";
import { LanguageSwitch } from "../../components/LanguageSwitch.jsx";
import { ChangePasswordDialog } from "../../components/ChangePasswordDialog.jsx";
import { usesPasswordLogin } from "../../auth/authApi.js";
import {
  IconMap, IconList, IconDashboard, IconReview, IconWorkOrders, IconInspection, IconReports, IconHistory, IconSettings,
  IconBell, IconLogout, IconMenu, IconWarning, IconKey,
} from "../../components/icons.js";

const initials = (name) => name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();

export function Shell({ children, full }) {
  const { user, signOut } = useAuth();
  const state = useAppState();
  const route = useRoute();
  const navRef = useRef(null);
  // On phones and tablets the menu is a sideways strip: keep the current page's item in view
  useEffect(() => {
    navRef.current?.querySelector("a.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [route.path]);
  const [collapsed, setCollapsed] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [changingPw, setChangingPw] = useState(false);

  const notes = useMemo(() => notificationsFor(state, user), [state, user]);
  const unread = notes.filter((n) => !n.readBy.includes(user.id));
  const pendingReview = state.requests.filter((r) => OPEN_FOR_REVIEW.includes(r.status) || r.pendingChange).length;
  const actionNeeded = isOperator(user) ? state.requests.filter((r) => r.operator === user.operator && r.status === "REVISION_REQUIRED").length : 0;
  const m = state.maintenance;
  const maintenanceNow = m?.active && new Date(m.start) <= new Date() && new Date() <= new Date(m.end);
  const maintenanceSoon = m?.active && new Date(m.start) > new Date();

  const items = [];
  if (isOperator(user)) {
    items.push({ group: t("Operator portal") });
    items.push({ to: "/operator/map", label: t("Network map & requests"), icon: IconMap });
    items.push({ to: "/operator/requests", label: t("My requests"), icon: IconList, count: actionNeeded });
    items.push({ to: "/operator/dashboard", label: t("Dashboard"), icon: IconDashboard });
  } else if (user.role === "EXTERNAL_STAKEHOLDER") {
    items.push({ group: t("Construction updates") });
    items.push({ to: "/external/workorders", label: t("Work orders"), icon: IconWorkOrders });
    items.push({ to: "/external/map", label: t("Network map"), icon: IconMap });
  } else {
    items.push({ group: t("Regulator portal") });
    if (can(user, "request:review")) items.push({ to: "/cra/queue", label: t("Review queue"), icon: IconReview, count: pendingReview });
    items.push({ to: "/cra/map", label: t("Network map"), icon: IconMap });
    items.push({ to: "/cra/workorders", label: t("Work orders"), icon: IconWorkOrders });
    items.push({ to: "/cra/inspections", label: t("Inspections"), icon: IconInspection });
    items.push({ to: "/cra/reports", label: t("Reports & dashboards"), icon: IconReports });
    if (can(user, "audit:view") || can(user, "admin:rules")) items.push({ group: t("Governance") });
    if (can(user, "audit:view")) items.push({ to: "/cra/audit", label: t("Audit log"), icon: IconHistory });
    if (can(user, "admin:rules")) items.push({ to: "/cra/admin", label: t("Administration"), icon: IconSettings });
  }

  return (
    <div className={`shell ${collapsed ? "nav-collapsed" : ""} ${full ? "map-page" : ""}`}>
      <header className="topbar">
        <button className="icon-btn" aria-label={t("Toggle navigation")} onClick={() => setCollapsed((c) => !c)}>
          <IconMenu size={20} />
        </button>
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 20 20"><circle cx="7" cy="10" r="4.5" fill="none" stroke="#8A1538" strokeWidth="2.2" /><circle cx="13" cy="10" r="4.5" fill="none" stroke="#8A1538" strokeWidth="2.2" /></svg>
          </span>
          {t("Duct Management System")}
          <small>{isCra(user) ? t("Regulator portal") : isOperator(user) ? t("{operator} portal", { operator: t(OPERATORS[user.operator].name) }) : t("Ashghal portal")}</small>
        </div>
        <span className="spacer" />
        <LanguageSwitch />
        <div style={{ position: "relative" }}>
          <button className="icon-btn" aria-label={t("Notifications, {n} unread", { n: unread.length })} onClick={() => setBellOpen((o) => !o)}>
            <IconBell size={20} />
            {unread.length > 0 && <span className="dot">{unread.length > 99 ? "99+" : unread.length}</span>}
          </button>
          {bellOpen && <BellMenu notes={notes} user={user} onClose={() => setBellOpen(false)} />}
        </div>
        <div className="user-chip" title={t(ROLES[user.role].label)}>
          <span className="avatar">{initials(user.name)}</span>
          <span className="name">
            {user.name}
            <span style={{ opacity: 0.75 }}> - {t(ROLES[user.role].label)}</span>
          </span>
        </div>
        {usesPasswordLogin && !user.sso && (
          <button className="icon-btn" aria-label={t("Change password")} title={t("Change password")} onClick={() => setChangingPw(true)}>
            <IconKey size={20} />
          </button>
        )}
        <button className="icon-btn" aria-label={t("Sign out")} title={t("Sign out")} onClick={() => signOut()}>
          <IconLogout size={20} />
        </button>
      </header>
      <nav className="sidenav" ref={navRef} aria-label={t("Main")}>
        {(maintenanceNow || maintenanceSoon) && (
          <div className="alert warning small" style={{ margin: "4px 2px 8px" }}>
            <IconWarning size={16} style={{ flex: "none" }} />
            <span className="label">{maintenanceNow ? t("Maintenance in progress - submissions are paused.") : t("Maintenance from {date}", { date: formatDateTime(m.start) })}</span>
          </div>
        )}
        {items.map((it, i) =>
          it.group ? (
            <div key={i} className="group-label">{it.group}</div>
          ) : (
            <a key={it.to} href={`#${it.to}`} className={route.path.startsWith(it.to) || (it.to === "/cra/queue" && route.path.startsWith("/cra/review")) ? "active" : ""} title={it.label}>
              <it.icon size={19} />
              <span className="label">{it.label}</span>
              {it.count > 0 && <span className="count">{it.count}</span>}
            </a>
          )
        )}
      </nav>
      <main className="main" style={full ? { overflow: "hidden" } : undefined}>
        {children}
      </main>
      {changingPw && <ChangePasswordDialog user={user} onClose={() => setChangingPw(false)} />}
    </div>
  );
}

function BellMenu({ notes, user, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    const onDoc = (e) => !ref.current?.contains(e.target) && onClose();
    setTimeout(() => document.addEventListener("pointerdown", onDoc), 0);
    return () => document.removeEventListener("pointerdown", onDoc);
  }, [onClose]);
  const latest = notes.slice(0, 8);
  const open = (n) => {
    api.markNotificationsRead(user, [n.id]);
    onClose();
    if (n.link) navigate(n.link.replace(/^#/, ""));
  };
  return (
    <div ref={ref} className="panel" style={{ position: "absolute", insetInlineEnd: 0, top: 44, width: 360, color: "var(--ink)", zIndex: 50, boxShadow: "var(--shadow)" }}>
      <header>
        <h3>{t("Notifications")}</h3>
        <button className="btn small ghost" onClick={() => api.markNotificationsRead(user, notes.map((n) => n.id))}>
          {t("Mark all as read")}
        </button>
      </header>
      <ul className="result-list" style={{ maxHeight: 380, overflow: "auto", padding: 6 }}>
        {latest.length === 0 && <li className="empty">{t("No notifications yet.")}</li>}
        {latest.map((n) => (
          <li key={n.id}>
            <button onClick={() => open(n)} style={{ fontWeight: n.readBy.includes(user.id) ? 400 : 600 }}>
              <div>{tx(n.title)}</div>
              <div className="sub">{n.body ? `${tx(n.body).slice(0, 90)} - ` : ""}{formatDateTime(n.ts)}</div>
            </button>
          </li>
        ))}
      </ul>
      <div style={{ padding: 8, borderTop: "1px solid var(--line)" }}>
        <a href="#/notifications" onClick={onClose}>{t("See all notifications")}</a>
      </div>
    </div>
  );
}
