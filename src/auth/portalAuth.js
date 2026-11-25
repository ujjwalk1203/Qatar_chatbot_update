// Single sign-on through Portal for ArcGIS (OAuth 2.0). CRA's Portal is
// federated with Azure AD over SAML, so users sign in with their CRA / operator
// accounts; DMS roles come from Portal group membership (appConfig.auth.groupRoleMap).

import { appConfig } from "../config/appConfig.js";

export async function portalSignIn() {
  const [{ default: esriId }, { default: OAuthInfo }, { default: Portal }] = await Promise.all([
    import("@arcgis/core/identity/IdentityManager"),
    import("@arcgis/core/identity/OAuthInfo"),
    import("@arcgis/core/portal/Portal"),
  ]);
  const { portalUrl, oauthAppId, groupRoleMap } = appConfig.auth;
  if (!oauthAppId) throw new Error("VITE_OAUTH_APP_ID is not set. Register the app in Portal and add its client ID to .env.local.");

  esriId.registerOAuthInfos([new OAuthInfo({ appId: oauthAppId, portalUrl, popup: false, flowType: "authorization-code" })]);
  const sharing = `${portalUrl}/sharing`;
  try {
    await esriId.checkSignInStatus(sharing);
  } catch {
    await esriId.getCredential(sharing); // redirects to the Portal / Azure AD sign-in page
  }

  const portal = new Portal({ url: portalUrl, authMode: "immediate" });
  await portal.load();
  const groups = await portal.user.fetchGroups();
  const mapped = groups.map((g) => groupRoleMap[g.title]).filter(Boolean);
  if (!mapped.length) throw new Error("Your account is not in any DMS group. Ask the CRA administrator for access.");
  // Highest-privilege role wins
  const order = ["CRA_ADMIN", "CRA_SUPERVISOR", "CRA_REVIEWER", "CRA_INSPECTOR", "OPERATOR_ADMIN", "OPERATOR_USER", "EXTERNAL_STAKEHOLDER"];
  const best = mapped.sort((a, b) => order.indexOf(a.split(":")[0]) - order.indexOf(b.split(":")[0]))[0];
  const [role, operator] = best.split(":");
  return {
    id: `portal:${portal.user.username}`,
    name: portal.user.fullName || portal.user.username,
    email: portal.user.email,
    role,
    operator: operator || null,
    active: true,
    sso: true,
  };
}

export async function portalSignOut() {
  const { default: esriId } = await import("@arcgis/core/identity/IdentityManager");
  esriId.destroyCredentials();
}
