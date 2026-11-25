// Role-based access control and operator data isolation (tender 3.3.1, 3.4.1, 3.5).

const CAN = {
  "request:create": ["OPERATOR_ADMIN", "OPERATOR_USER"],
  "request:postApproval": ["OPERATOR_ADMIN", "OPERATOR_USER"],
  "request:review": ["CRA_REVIEWER", "CRA_SUPERVISOR", "CRA_ADMIN"],
  "request:override": ["CRA_SUPERVISOR", "CRA_ADMIN"],
  "request:bulk": ["CRA_SUPERVISOR", "CRA_ADMIN"],
  "request:lock": ["CRA_REVIEWER", "CRA_SUPERVISOR", "CRA_ADMIN"],
  "workorder:manage": ["CRA_REVIEWER", "CRA_SUPERVISOR", "CRA_ADMIN"],
  "workorder:progress": ["EXTERNAL_STAKEHOLDER", "CRA_REVIEWER", "CRA_SUPERVISOR", "CRA_ADMIN"],
  "inspection:assign": ["CRA_REVIEWER", "CRA_SUPERVISOR", "CRA_ADMIN"],
  "inspection:record": ["CRA_INSPECTOR", "CRA_REVIEWER", "CRA_SUPERVISOR", "CRA_ADMIN"],
  "admin:users": ["CRA_ADMIN"],
  "admin:rules": ["CRA_ADMIN"],
  "admin:notifications": ["CRA_ADMIN"],
  "admin:data": ["CRA_ADMIN"],
  "audit:view": ["CRA_ADMIN", "CRA_SUPERVISOR"],
  "reports:cra": ["CRA_ADMIN", "CRA_SUPERVISOR", "CRA_REVIEWER", "CRA_INSPECTOR"],
  "operatorUsers:manage": ["OPERATOR_ADMIN"],
};

export function can(user, action) {
  return !!user && (CAN[action] || []).includes(user.role);
}

export const isOperator = (user) => user?.role === "OPERATOR_ADMIN" || user?.role === "OPERATOR_USER";
export const isCra = (user) => user?.role?.startsWith("CRA_");
export const isExternal = (user) => user?.role === "EXTERNAL_STAKEHOLDER";

// Operators only ever see their own organisation's requests.
export function visibleRequests(user, requests) {
  if (isCra(user)) return requests;
  if (isOperator(user)) return requests.filter((r) => r.operator === user.operator);
  return [];
}

// What an operator may see about a cable in a shared duct
export function describeCableForViewer(cable, user) {
  if (isCra(user) || cable.operator === user?.operator) return cable;
  return { ...cable, operator: null, reservationId: null, label: "Occupied (other licensee)" };
}
