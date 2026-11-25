import { useState } from "react";
import { Modal } from "./Modal.jsx";
import { Notice } from "./Status.jsx";
import { PasswordInput, PasswordChecklist } from "./PasswordFields.jsx";
import { useToast } from "./Toast.jsx";
import * as authApi from "../auth/authApi.js";
import { passwordProblems } from "../auth/passwordPolicy.js";
import { t } from "../i18n/index.js";

const MESSAGES = {
  INVALID_CURRENT_PASSWORD: "The current password is not correct.",
  SAME_PASSWORD: "Choose a password you have not used for this account.",
  WEAK_PASSWORD: "The password does not meet the rules below.",
  MISMATCH: "The passwords do not match.",
  NETWORK: "The sign-in service cannot be reached. Check your connection and try again.",
};

/** Change password while signed in. Other devices are signed out by the server. */
export function ChangePasswordDialog({ user, onClose }) {
  const [current, setCurrent] = useState("");
  const [pw, setPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const toast = useToast();

  const submit = async (e) => {
    e?.preventDefault();
    setError(null);
    if (!current) return setError("INVALID_CURRENT_PASSWORD");
    if (passwordProblems(pw, { email: user.email }).length) return setError("WEAK_PASSWORD");
    if (pw !== confirm) return setError("MISMATCH");
    setBusy(true);
    try {
      await authApi.changePassword(current, pw);
      toast(t("Password changed. Other devices have been signed out."), "good");
      onClose();
    } catch (err) {
      setError(err.code in MESSAGES ? err.code : "ERROR");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={t("Change password")}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>{t("Cancel")}</button>
          <button className="btn primary" disabled={busy} onClick={submit}>{busy ? t("Saving…") : t("Change password")}</button>
        </>
      }
    >
      <form className="stack" onSubmit={submit} noValidate>
        {error && <Notice tone="critical">{t(MESSAGES[error] || "Something went wrong. Try again.")}</Notice>}
        <input type="email" autoComplete="username" value={user.email} readOnly hidden />
        <PasswordInput label={t("Current password")} value={current} onChange={setCurrent} autoComplete="current-password" autoFocus />
        <PasswordInput label={t("New password")} value={pw} onChange={setPw} autoComplete="new-password" describedBy="cp-rules" />
        <PasswordChecklist password={pw} id="cp-rules" />
        <PasswordInput label={t("Confirm new password")} value={confirm} onChange={setConfirm} autoComplete="new-password" invalid={!!confirm && pw !== confirm} />
        <button hidden />
      </form>
    </Modal>
  );
}
