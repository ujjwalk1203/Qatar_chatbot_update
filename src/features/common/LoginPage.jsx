import { useEffect, useRef, useState } from "react";
import { LoginNetworkArt } from "./LoginNetworkArt.jsx";
import { useAuth } from "../../auth/AuthContext.jsx";
import { useAppState } from "../../hooks/useAppState.js";
import { ROLES, OPERATORS } from "../../domain/constants.js";
import { api } from "../../services/api.js";
import { appConfig } from "../../config/appConfig.js";
import * as authApi from "../../auth/authApi.js";
import { passwordProblems } from "../../auth/passwordPolicy.js";
import { Notice } from "../../components/Status.jsx";
import { PasswordInput, PasswordChecklist } from "../../components/PasswordFields.jsx";
import { LanguageSwitch } from "../../components/LanguageSwitch.jsx";
import { IconArrowLeft, IconMail, IconShield } from "../../components/icons.js";
import { formatDateTime } from "../../domain/dates.js";
import { t, tx } from "../../i18n/index.js";

// Sign-in, forgot password (e-mail -> 6-digit code -> new password).
// Error codes from the auth API are turned into messages here, so the screen
// does not depend on the server's wording or language.
function messageFor(e) {
  switch (e?.code) {
    case "INVALID_CREDENTIALS":
      return t("Incorrect e-mail or password.");
    case "LOCKED_OUT":
      return t("Too many failed attempts. The account is locked until {time}. Try again later or reset your password.", {
        time: e.data?.lockedUntil ? formatDateTime(e.data.lockedUntil) : "-",
      });
    case "ACCOUNT_DISABLED":
      return t("This account is suspended. Contact the CRA DMS administrator.");
    case "NETWORK":
      return t("The sign-in service cannot be reached. Check your connection and try again.");
    case "TOO_MANY_REQUESTS":
      return t("Too many attempts from this device. Wait a minute and try again.");
    case "INVALID_CODE":
      return e.data?.attemptsLeft
        ? t("The code is not correct. {n} attempts left.", { n: e.data.attemptsLeft })
        : t("The code is not correct.");
    case "CODE_EXPIRED":
      return t("The code has expired or was entered wrongly too many times. Ask for a new code.");
    case "INVALID_RESET_TOKEN":
      return t("This reset session has expired. Start again.");
    case "SAME_PASSWORD":
      return t("Choose a password you have not used for this account.");
    case "WEAK_PASSWORD":
      return t("The password does not meet the rules below.");
    default:
      return t("Something went wrong. Try again.");
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function LoginPage() {
  const { mode, notice } = useAuth();
  const [view, setView] = useState("signin"); // signin | forgot | code | password | done
  const [email, setEmail] = useState("");
  const [picked, setPicked] = useState(0); // counts demo-account clicks
  const [resetToken, setResetToken] = useState(null);

  return (
    <div className="login">
      <aside className="login-side">
        <svg width="56" height="56" viewBox="0 0 20 20" aria-hidden="true"><circle cx="7" cy="10" r="4.5" fill="none" stroke="#fff" strokeWidth="1.6" /><circle cx="13" cy="10" r="4.5" fill="none" stroke="#fff" strokeWidth="1.6" /></svg>
        <h1>{t("Duct Management System")}</h1>
        <p>{t("Communications Regulatory Authority - government telecom duct infrastructure, from detailed design to in-service cables.")}</p>
        <p className="small">{t("Licensed operators view duct capacity and request space or manhole access. CRA reviews, approves and keeps the Utility Network record up to date.")}</p>
        <LoginNetworkArt />
        <p className="small" style={{ opacity: 0.7 }}>{t("Prototype build - sample data for West Bay, Doha.")}</p>
      </aside>
      <main className="login-main">
        <div className="login-card stack">
          <div className="login-head">
            <span className="login-badge" aria-hidden="true"><IconShield size={20} /></span>
            <LanguageSwitch variant="full" />
          </div>
          {notice && view === "signin" && <Notice tone="warning">{typeof notice === "string" ? tx(notice) : t(notice.text, notice.params)}</Notice>}

          {mode === "portal" ? (
            <SsoOnly />
          ) : view === "signin" ? (
            <SignInForm email={email} setEmail={setEmail} picked={picked} onForgot={() => setView("forgot")} />
          ) : view === "forgot" ? (
            <ForgotForm email={email} setEmail={setEmail} onSent={() => setView("code")} onBack={() => setView("signin")} />
          ) : view === "code" ? (
            <CodeForm email={email} onVerified={(tok) => { setResetToken(tok); setView("password"); }} onBack={() => setView("forgot")} />
          ) : view === "password" ? (
            <NewPasswordForm email={email} resetToken={resetToken} onDone={() => setView("done")} onRestart={() => setView("forgot")} />
          ) : (
            <div className="stack">
              <h1>{t("Password changed")}</h1>
              <Notice tone="good">{t("Your password has been changed and you have been signed out on other devices. Sign in with your new password.")}</Notice>
              <button className="btn primary" onClick={() => setView("signin")}>{t("Back to sign in")}</button>
            </div>
          )}
        </div>
        {mode === "demo" && view === "signin" && <DemoAccounts
            onPick={(u) => {
              setEmail(u.email);
              setPicked((n) => n + 1);
            }}
          />}
      </main>
    </div>
  );
}

function SsoOnly() {
  const { signInPortal } = useAuth();
  const [error, setError] = useState("");
  return (
    <div className="stack">
      <h1>{t("Sign in")}</h1>
      <p className="muted" style={{ margin: 0 }}>{t("Use your CRA or operator account.")}</p>
      {error && <Notice tone="critical">{tx(error)}</Notice>}
      <button className="btn primary" onClick={() => signInPortal().catch((e) => setError(e.message))}>
        {t("Sign in with CRA single sign-on")}
      </button>
    </div>
  );
}

function SignInForm({ email, setEmail, picked, onForgot }) {
  const { signIn } = useAuth();
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const passRef = useRef(null);

  // Move to the password field when the e-mail is already filled in: on opening
  // the form, or after clicking a demo account - never while the user is typing
  // the e-mail (that used to jump to the password after the first letter).
  useEffect(() => {
    if (email && !password) passRef.current?.querySelector("input")?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked]);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    if (!EMAIL_RE.test(email.trim()) || !password) {
      setError({ code: "INVALID_INPUT" });
      return;
    }
    setBusy(true);
    try {
      await signIn(email, password, remember);
    } catch (err) {
      setError(err);
      setPassword("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <div>
        <h1>{t("Sign in")}</h1>
        <p className="muted" style={{ margin: "4px 0 0" }}>{t("Sign in with your DMS account e-mail and password.")}</p>
      </div>
      {error && (
        <Notice tone="critical">
          <span role="alert">{error.code === "INVALID_INPUT" ? t("Enter your e-mail address and password.") : messageFor(error)}</span>
        </Notice>
      )}
      <label className="field">
        <span>{t("E-mail")}</span>
        <input className="input" type="email" dir="ltr" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus={!email} required />
      </label>
      <div ref={passRef}>
        <PasswordInput label={t("Password")} value={password} onChange={setPassword} autoComplete="current-password" />
      </div>
      <div className="btn-row" style={{ justifyContent: "space-between" }}>
        <label className="check small">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> {t("Keep me signed in on this device")}
        </label>
        <button type="button" className="link-btn" onClick={onForgot}>{t("Forgot password?")}</button>
      </div>
      <button className="btn primary block" disabled={busy}>{busy ? t("Signing in…") : t("Sign in")}</button>
      <p className="small muted" style={{ margin: 0 }}>{t("After 5 wrong passwords the account is locked for 15 minutes.")}</p>
    </form>
  );
}

function ForgotForm({ email, setEmail, onSent, onBack }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const submit = async (e) => {
    e.preventDefault();
    if (!EMAIL_RE.test(email.trim())) return setError({ code: "INVALID_EMAIL" });
    setBusy(true);
    setError(null);
    try {
      await authApi.forgotPassword(email);
      onSent();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="stack" onSubmit={submit} noValidate>
      <BackLink onClick={onBack} label={t("Back to sign in")} />
      <div>
        <h1>{t("Forgot your password?")}</h1>
        <p className="muted" style={{ margin: "4px 0 0" }}>{t("Enter the e-mail address of your DMS account. We will send you a 6-digit code to set a new password.")}</p>
      </div>
      {error && <Notice tone="critical">{error.code === "INVALID_EMAIL" ? t("Enter a valid e-mail address.") : messageFor(error)}</Notice>}
      <label className="field">
        <span>{t("E-mail")}</span>
        <input className="input" type="email" dir="ltr" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
      </label>
      <button className="btn primary block" disabled={busy}>{busy ? t("Sending…") : t("Send code")}</button>
    </form>
  );
}

function CodeForm({ email, onVerified, onBack }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [wait, setWait] = useState(60);
  const [resent, setResent] = useState(false);
  const [inbox, setInbox] = useState(null);

  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  // Demo mode: show the e-mail the mock service "sent"
  useEffect(() => {
    authApi.demoInbox(email).then(setInbox);
  }, [email, resent]);

  const verify = async (e) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) return setError({ code: "FORMAT" });
    setBusy(true);
    setError(null);
    try {
      const { resetToken } = await authApi.verifyResetCode(email, code);
      onVerified(resetToken);
    } catch (err) {
      setError(err);
      setCode("");
    } finally {
      setBusy(false);
    }
  };

  const resend = async () => {
    setError(null);
    try {
      const r = await authApi.forgotPassword(email);
      setWait(r?.resendAfterSeconds || 60);
      setResent((x) => !x);
    } catch (err) {
      setError(err);
    }
  };

  return (
    <form className="stack" onSubmit={verify} noValidate>
      <BackLink onClick={onBack} label={t("Use a different e-mail")} />
      <div>
        <h1>{t("Enter the code")}</h1>
        <p className="muted" style={{ margin: "4px 0 0" }}>
          {t("If an account exists for {email}, we have sent a 6-digit code to it. The code is valid for 10 minutes.", { email })}
        </p>
      </div>
      {error && <Notice tone="critical">{error.code === "FORMAT" ? t("The code has 6 digits.") : messageFor(error)}</Notice>}
      <label className="field">
        <span>{t("6-digit code")}</span>
        <input
          className="input code-input"
          dir="ltr"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
          autoFocus
          aria-describedby="code-help"
        />
        <span className="hint" id="code-help">{t("Check your spam folder if the e-mail has not arrived.")}</span>
      </label>
      <button className="btn primary block" disabled={busy || code.length !== 6}>{busy ? t("Checking…") : t("Continue")}</button>
      <div className="btn-row small">
        <span className="muted">{t("Didn't get it?")}</span>
        <button type="button" className="link-btn" onClick={resend} disabled={wait > 0}>
          {wait > 0 ? t("Send a new code in {n} s", { n: wait }) : t("Send a new code")}
        </button>
      </div>
      {authApi.isDemoAuth && (
        <div className="demo-inbox" aria-live="polite">
          <div className="small"><IconMail size={15} /> <strong>{t("Demo inbox")}</strong> - {t("in production this e-mail is delivered to {email}.", { email })}</div>
          {inbox ? (
            <>
              <div className="small muted" dir="auto">{inbox.subject}</div>
              <div className="demo-code" dir="ltr">{inbox.code}</div>
            </>
          ) : (
            <div className="small muted">{t("No e-mail: this address has no active DMS account.")}</div>
          )}
        </div>
      )}
    </form>
  );
}

function NewPasswordForm({ email, resetToken, onDone, onRestart }) {
  const [pw, setPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const problems = passwordProblems(pw, { email });
  const mismatch = confirm && pw !== confirm;

  const submit = async (e) => {
    e.preventDefault();
    if (problems.length) return setError({ code: "WEAK_PASSWORD", data: { errors: problems } });
    if (pw !== confirm) return setError({ code: "MISMATCH" });
    setBusy(true);
    setError(null);
    try {
      await authApi.resetPassword(resetToken, pw);
      onDone();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <div>
        <h1>{t("Set a new password")}</h1>
        <p className="muted" style={{ margin: "4px 0 0" }} dir="auto">{t("For {email}", { email })}</p>
      </div>
      {error && (
        <Notice tone="critical">
          {error.code === "MISMATCH" ? t("The passwords do not match.") : messageFor(error)}
          {error.code === "WEAK_PASSWORD" && error.data?.errors?.some((x) => x.startsWith("Must not")) && <div>{t("Must not contain your e-mail name")}</div>}
          {error.code === "INVALID_RESET_TOKEN" && (
            <div><button type="button" className="link-btn" onClick={onRestart}>{t("Ask for a new code")}</button></div>
          )}
        </Notice>
      )}
      <PasswordInput label={t("New password")} value={pw} onChange={setPw} autoComplete="new-password" autoFocus describedBy="pw-rules" />
      <PasswordChecklist password={pw} id="pw-rules" />
      <PasswordInput label={t("Confirm new password")} value={confirm} onChange={setConfirm} autoComplete="new-password" invalid={!!mismatch} />
      {mismatch && <span className="small" style={{ color: "var(--critical)" }}>{t("The passwords do not match.")}</span>}
      <button className="btn primary block" disabled={busy}>{busy ? t("Saving…") : t("Save new password")}</button>
    </form>
  );
}

function BackLink({ onClick, label }) {
  return (
    <button type="button" className="link-btn back-link" onClick={onClick}>
      <IconArrowLeft size={15} className="flip-rtl" /> {label}
    </button>
  );
}

// Demo mode: sample accounts to try each role (all use the demo password)
function DemoAccounts({ onPick }) {
  const state = useAppState();
  const users = state.users.filter((u) => u.active && !u.mustSetPassword);
  const groups = [
    [t("Telecom service providers"), users.filter((u) => ROLES[u.role].portal === "operator")],
    [t("CRA staff"), users.filter((u) => ROLES[u.role].portal === "cra")],
    [t("External stakeholders"), users.filter((u) => ROLES[u.role].portal === "external")],
  ];
  return (
    <section className="stack demo-accounts" style={{ gap: 12 }}>
      <div>
        <h2>{t("Demo accounts")}</h2>
        <p className="small muted" style={{ margin: "2px 0 0" }}>
          {t("Choose an account to fill in its e-mail. The demo password for every sample account is")} <code dir="ltr">{appConfig.auth.demoPassword}</code>
        </p>
      </div>
      {groups.map(([title, list]) => (
        <div key={title} className="stack" style={{ gap: 6 }}>
          <h3>{title}</h3>
          <div className="user-grid">
            {list.map((u) => (
              <button key={u.id} type="button" className="user-card" onClick={() => onPick(u)}>
                <strong>{u.name}</strong>
                <span className="small muted">
                  {t(ROLES[u.role].label)}
                  {u.operator ? `${t(", ")}${t(OPERATORS[u.operator].name)}` : u.organisation ? `${t(", ")}${tx(u.organisation)}` : ""}
                </span>
                <span className="small muted" dir="ltr">{u.email}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
      <p className="small muted">
        {t("Tip: open the operator portal in one browser tab and the regulator portal in another - changes appear in both.")}{" "}
        <button
          className="btn small ghost"
          onClick={async () => {
            if (!confirm(t("Reset all demo data to the starting point?"))) return;
            await authApi.resetDemoAuth();
            await api.resetDemoData();
          }}
        >
          {t("Reset demo data")}
        </button>
      </p>
    </section>
  );
}
