// Password policy shared by the sign-in screens and the mock auth service.
// The ASP.NET Core API enforces the same rules through IdentityOptions
// (see cra-dms-api/Program.cs), so the checklist users see matches the server.

export const PASSWORD_RULES = [
  { id: "length", label: "At least 10 characters", test: (p) => p.length >= 10 },
  { id: "upper", label: "An upper-case letter (A-Z)", test: (p) => /[A-Z]/.test(p) },
  { id: "lower", label: "A lower-case letter (a-z)", test: (p) => /[a-z]/.test(p) },
  { id: "digit", label: "A number (0-9)", test: (p) => /\d/.test(p) },
  { id: "symbol", label: "A symbol, such as ! @ # $", test: (p) => /[^A-Za-z0-9]/.test(p) },
];

/** Rules not met by the password (empty array = acceptable). */
export function passwordProblems(password, { email } = {}) {
  const p = password || "";
  const failed = PASSWORD_RULES.filter((r) => !r.test(p)).map((r) => r.label);
  const local = (email || "").split("@")[0].toLowerCase();
  if (local.length >= 3 && p.toLowerCase().includes(local)) failed.push("Must not contain your e-mail name");
  return failed;
}
