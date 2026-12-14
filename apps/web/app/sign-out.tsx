"use client";

import { useState, type FormEvent } from "react";

export function SignOut() {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function signOut(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    setPending(true);
    setFailed(false);
    try {
      const response = await fetch(form.action, { method: "POST", redirect: "manual" });
      if (response.type !== "opaqueredirect") throw new Error("Sign-out failed");
      window.location.assign("/sign-in");
    } catch {
      setPending(false);
      setFailed(true);
    }
  }

  return (
    <form action="/api/v1/auth/sign-out" method="post" onSubmit={signOut}>
      <button className="account-action" type="submit" aria-disabled={pending}>{pending ? "Signing out…" : "Sign out"}</button>
      {failed && <p role="alert" className="settings-feedback">Couldn’t sign out. Try again.</p>}
    </form>
  );
}
