import { ROLES } from "../../domain/constants.js";

// Landing page for each role
export function homeFor(user) {
  const portal = ROLES[user.role]?.portal;
  if (portal === "operator") return "/operator/map";
  if (portal === "external") return "/external/workorders";
  if (user.role === "CRA_INSPECTOR") return "/cra/inspections";
  return "/cra/queue";
}
