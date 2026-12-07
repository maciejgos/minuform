import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { GoogleButton, Welcome } from "@minuform/ui/welcome";
import { useEffect, useReducer, useRef, useState, type ReactNode } from "react";

type Account = { userId: string; workspaceId: string };
type AuthStatus =
  | { status: "signed_out" | "pending" | "revoked" }
  | { status: "active" | "offline" | "expired"; account: Account }
  | { status: "failed"; message: string };

export function DesktopAuth({ children, signedOut }: {
  signedOut?: (message: string) => ReactNode;
  children: (controls: ReactNode, account: Account, offline: boolean, authStatus: "active" | "offline" | "expired", signOut: ReactNode) => ReactNode;
}) {
  const [{ view, revokedSession }, setView] = useReducer(
    (current: { view?: AuthStatus; revokedSession: boolean }, next: AuthStatus) => ({
      view: next,
      // Starting or failing an attempt changes the feedback, not the underlying session.
      revokedSession: next.status === "pending" || next.status === "failed"
        ? current.revokedSession
        : next.status === "revoked",
    }),
    { revokedSession: false },
  );
  const [working, setWorking] = useState(false);
  const [confirmingSignOut, setConfirmingSignOut] = useState(false);
  const cancelSignOutButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (confirmingSignOut) cancelSignOutButton.current?.focus();
  }, [confirmingSignOut]);
  const [message, setMessage] = useState<string>();
  const eventRevision = useRef(0);
  const [reauthenticating, setReauthenticating] = useState(false);

  useEffect(() => {
    let disposed = false;
    let removeListener: (() => void) | undefined;
    async function initialize() {
      const unlisten = await listen<AuthStatus>("auth-changed", ({ payload }) => {
        if (disposed) return;
        eventRevision.current += 1;
        if (payload.status === "active") setReauthenticating(false);
        setView(payload);
        setMessage(undefined);
      });
      if (disposed) {
        unlisten();
        return;
      }
      removeListener = unlisten;
      const revision = eventRevision.current;
      const status = await invoke<AuthStatus>("auth_status");
      if (!disposed && revision === eventRevision.current) setView(status);
    }
    void initialize().catch(error => {
      if (!disposed) setView({ status: "failed", message: typeof error === "string" ? error : "Session status is unavailable." });
    });
    return () => {
      disposed = true;
      removeListener?.();
    };
  }, []);

  const status = view?.status;
  useEffect(() => {
    if (status !== "active" && status !== "offline" && status !== "expired" && status !== "pending") return;
    let disposed = false;
    let checking = false;
    async function check() {
      if (checking) return;
      checking = true;
      const revision = eventRevision.current;
      try {
        const next = await invoke<AuthStatus>("auth_status");
        if (!disposed && revision === eventRevision.current) {
          // A native callback delivers the result of the pending attempt.
          if (status !== "pending" || next.status === "pending" || next.status === "failed") setView(next);
        }
      } catch (error) {
        if (!disposed) setMessage(typeof error === "string" ? error : "Session status is unavailable.");
      } finally {
        checking = false;
      }
    }
    const interval = window.setInterval(check, status === "pending" ? 5_000 : 30_000);
    window.addEventListener("focus", check);
    window.addEventListener("online", check);
    return () => {
      disposed = true;
      window.clearInterval(interval);
      window.removeEventListener("focus", check);
      window.removeEventListener("online", check);
    };
  }, [status]);

  async function run(command: string, next: AuthStatus) {
    setWorking(true);
    setMessage(undefined);
    const revision = eventRevision.current;
    try {
      await invoke(command);
      if (revision === eventRevision.current) setView(next);
    } catch (error) {
      setMessage(typeof error === "string" ? error : "Minuform couldn’t complete the request.");
    } finally {
      setWorking(false);
    }
  }

  async function backToWorkspace() {
    setWorking(true);
    try {
      await invoke("auth_cancel");
      setView(await invoke<AuthStatus>("auth_status"));
      setReauthenticating(false);
      setMessage(undefined);
    } catch (error) {
      setMessage(typeof error === "string" ? error : "Session status is unavailable.");
    } finally {
      setWorking(false);
    }
  }

  const signOutConfirmation = confirmingSignOut && (
    <div className="account-controls" role="group" aria-label="Confirm sign-out">
      <span>Any running timer and unsynced work will be kept for this account.</span>
      <button className="account-action" disabled={working} onClick={() => {
        setConfirmingSignOut(false);
        void run("auth_sign_out", { status: "signed_out" });
      }}>Confirm sign out</button>
      <button ref={cancelSignOutButton} className="account-action" disabled={working}
        onClick={() => setConfirmingSignOut(false)}>Cancel sign out</button>
    </div>
  );

  if (view?.status === "active" || view?.status === "offline" || view?.status === "expired") {
    return children(
      <div className="shell-account">
        <span className="shell-account-status" role="status">
          {view.status === "offline" ? "Offline" : view.status === "expired" ? "Sync paused" : ""}
        </span>
        {view.status === "expired" && <button className="shell-account-link" disabled={working}
          onClick={() => {
            setReauthenticating(true);
            void run("auth_begin", { status: "pending" });
          }}>Sign in to sync</button>}
        {message && <p className="shell-account-feedback" role="status">{message}</p>}
      </div>,
      view.account,
      view.status !== "active",
      view.status,
      signOutConfirmation || <>
        <button type="button" disabled={working} onClick={() => setConfirmingSignOut(true)}>Sign out</button>
        {message && <p role="alert">{message}</p>}
      </>,
    );
  }

  const pending = status === "pending";
  const feedback = message ?? (pending ? "Continue in your browser, then return to Minuform."
    : view?.status === "failed" ? view.message
    : view?.status === "revoked" ? "This Mac’s session was revoked. Sign in to continue."
    : undefined);

  if (signedOut) return signedOut(feedback ?? (view ? "Open Minuform to sign in and track time." : "Loading your workspace…"));

  return (
    <Welcome message={feedback} pending={pending || working}>
      <GoogleButton pending={!view || pending || working} onClick={() => {
        void run("auth_begin", { status: "pending" });
      }} />
      {reauthenticating && (pending || status === "failed") &&
        <button className="account-action welcome-secondary" disabled={working}
          onClick={() => void backToWorkspace()}>Return to workspace</button>}
      {pending && !reauthenticating && <button className="account-action welcome-secondary" disabled={working}
        onClick={() => void run("auth_cancel", { status: "failed", message: "Sign-in canceled. You can try again." })}>Cancel</button>}
      {revokedSession && !pending && (confirmingSignOut ? signOutConfirmation
        : <button className="account-action welcome-secondary" disabled={working}
          onClick={() => setConfirmingSignOut(true)}>Switch account</button>)}
    </Welcome>
  );
}
