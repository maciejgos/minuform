"use client";

import { GoogleButton, Welcome } from "@minuform/ui/welcome";
import { useEffect, useState } from "react";

export function SignInForm({ message }: { message?: string }) {
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const reset = () => setPending(false);
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);

  return (
    <Welcome message={pending ? "Opening Google sign-in…" : message} pending={pending}>
      <form action="/api/v1/auth/google/start" method="post" onSubmit={() => setPending(true)}>
        <GoogleButton pending={pending} />
      </form>
    </Welcome>
  );
}
