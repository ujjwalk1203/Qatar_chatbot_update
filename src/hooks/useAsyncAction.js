import { useState, useCallback } from "react";
import { useToast } from "../components/Toast.jsx";

// Wraps an API call: busy flag, error details, success toast.
export function useAsyncAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const toast = useToast();

  const run = useCallback(
    async (fn, { success, onDone } = {}) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fn();
        if (success) toast(typeof success === "function" ? success(res) : success, "good");
        onDone?.(res);
        return res;
      } catch (e) {
        setError({ message: e.message, details: e.details || [] });
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [toast]
  );
  return { run, busy, error, setError };
}
