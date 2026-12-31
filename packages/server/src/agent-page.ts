import { createHash } from "node:crypto";

// These standalone documents do not pass through the app layout. Keep the
// Quiet Editorial palette here so the pages need no scripts or asset requests.
const style = `
:root {
  color-scheme: light dark;
  --paper: #fafaf8;
  --ink: #252924;
  --muted: #646b61;
  --rule: #e0e4dc;
  --control: #7a8276;
  --accent: #a43c2e;
  --accent-ink: #fff;
  font: 100%/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}
@media (prefers-color-scheme: dark) {
  :root {
    --paper: #202320;
    --ink: #f4f5f0;
    --muted: #aeb5aa;
    --rule: #3a3f39;
    --control: #92998f;
    --accent: #ef9787;
    --accent-ink: #252924;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--paper); color: var(--ink); }
main { max-inline-size: 42rem; margin-inline: auto; padding: clamp(1.25rem, 6vw, 3rem); overflow-wrap: anywhere; }
.brand { display: flex; align-items: center; gap: .5rem; padding-block-end: 1rem; border-block-end: 1px solid var(--rule); font-weight: 700; }
.brand svg { inline-size: 1.75rem; block-size: 1.75rem; flex: none; }
h1 { margin: 1.75rem 0 .5rem; font-size: clamp(1.75rem, 5vw, 2.25rem); line-height: 1.16; letter-spacing: -.028em; text-wrap: balance; }
h2 { margin: 1.5rem 0 .5rem; font-size: 1rem; }
p { margin: 0 0 .75rem; }
.muted { color: var(--muted); font-size: .9375rem; }
.origin { color: var(--ink); font-weight: 600; }
.permissions { list-style: none; margin: 0 0 1.25rem; padding: 0; border-block-end: 1px solid var(--rule); }
.permissions li { border-block-start: 1px solid var(--rule); padding: .625rem 0; }
form { display: flex; flex-wrap: wrap; gap: .625rem; margin-block-start: 1.5rem; }
.button, button { flex: 1 1 9rem; min-block-size: 2.75rem; border: 1px solid var(--control); border-radius: .5rem; padding: .55rem 1rem; font: inherit; font-weight: 650; background: var(--paper); color: var(--ink); cursor: pointer; text-align: center; text-decoration: none; }
button.primary { background: var(--accent); color: var(--accent-ink); border-color: var(--accent); }
a { color: var(--accent); text-underline-offset: .18em; }
button:hover, .button:hover { text-decoration: underline; text-underline-offset: .18em; }
:where(a, button):focus-visible { outline: 2px solid var(--ink); outline-offset: 3px; }
@media (forced-colors: active) { button { border-color: ButtonText; } }
`;
const styleHash = createHash("sha256").update(style).digest("base64");

export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);

export function agentPage(kind: "access" | "action", title: string, content: string, status = 200) {
  const heading = escapeHtml(title);
  const formPolicy = kind === "action" ? " form-action 'self';" : "";
  return new Response(`<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${heading} · Minuform</title><style>${style}</style></head><body><main>
    <div class="brand"><svg aria-hidden="true" viewBox="0 0 100 100" focusable="false">
      <path fill="#DE7058" d="M8 51h29v35H8zM42 14h14a36 36 0 0 1 0 72H42z"/>
    </svg>minuform</div><h1>${heading}</h1>${content}</main></body></html>`, {
    status, headers: { "Cache-Control": "no-store", "Referrer-Policy": "origin",
      "Content-Type": "text/html; charset=utf-8", "X-Frame-Options": "DENY",
      "Content-Security-Policy": `default-src 'none'; style-src 'sha256-${styleHash}';${formPolicy} frame-ancestors 'none'; base-uri 'none'` },
  });
}
