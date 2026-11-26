import { Modal } from "./Modal.jsx";
import { t } from "../i18n/index.js";

const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** Shown during the last seconds before an idle sign-out. Any activity also keeps the session. */
export function SessionTimeoutDialog({ secondsLeft, onStay, onSignOut }) {
  return (
    <Modal
      title={t("Are you still there?")}
      onClose={onStay}
      footer={
        <>
          <button className="btn" onClick={onSignOut}>{t("Sign out now")}</button>
          <button className="btn primary" onClick={onStay} autoFocus>{t("Stay signed in")}</button>
        </>
      }
    >
      <div className="stack" role="alert">
        <p>{t("For your security, you will be signed out because the portal has been idle.")}</p>
        <p className="session-countdown" aria-live="polite">
          {t("Signing out in {time}", { time: clock(secondsLeft) })}
        </p>
      </div>
    </Modal>
  );
}
