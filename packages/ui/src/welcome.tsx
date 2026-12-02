import type { ReactNode } from "react";

export function Welcome({ children, message, pending }: {
  children: ReactNode;
  message?: string;
  pending?: boolean;
}) {
  return (
    <main className="welcome">
      <section className="welcome-brand" aria-label="Minuform">
        <div className="shell-brand"><span className="shell-mark" aria-hidden="true" />minuform</div>
        <p className="welcome-headline">Your time,<br />in good form.</p>
        <p className="welcome-description">A calm, beautifully simple place to track what matters.</p>
        <div className="welcome-geometry" aria-hidden="true" />
      </section>
      <section className="welcome-entry" aria-labelledby="welcome-title">
        <p className="welcome-kicker">Welcome to Minuform</p>
        <h1 id="welcome-title">Get started.</h1>
        <div className="welcome-action" aria-busy={pending}>
          {children}
        </div>
        <p className="welcome-status" role="status">{message}</p>
      </section>
    </main>
  );
}

export function AppleButton({ pending, onClick }: {
  pending?: boolean;
  onClick?: () => void;
}) {
  return (
    <button className="apple-continue" aria-label="Continue with Apple"
      disabled={pending} type={onClick ? "button" : "submit"} onClick={onClick}>
      <span>Continue with Apple</span>
    </button>
  );
}

const googleMark = new URL("./google-g.png", import.meta.url).href;

export function GoogleButton({ pending, onClick }: {
  pending?: boolean;
  onClick?: () => void;
}) {
  return (
    <button className="google-sign-in" disabled={pending}
      type={onClick ? "button" : "submit"} onClick={onClick}>
      <img src={googleMark} alt="" width={20} height={20}
        onError={event => { event.currentTarget.hidden = true; }} />
      <span>Continue with Google</span>
    </button>
  );
}
