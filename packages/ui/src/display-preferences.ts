import { useEffect, useSyncExternalStore } from "react";

type Appearance = "system" | "light" | "dark";
const appearanceKey = "minuform.appearance";
const elapsedKey = "minuform.menu-bar.elapsed";
const changed = "minuform-display-changed";

function notify(callback: () => void) {
  window.addEventListener(changed, callback);
  window.addEventListener("storage", callback);
  return () => {
    window.removeEventListener(changed, callback);
    window.removeEventListener("storage", callback);
  };
}

function read(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function write(key: string, value: string) {
  localStorage.setItem(key, value);
  window.dispatchEvent(new Event(changed));
}

function appearance(): Appearance {
  const value = read(appearanceKey);
  return value === "light" || value === "dark" ? value : "system";
}

export function useAppearance() {
  const value = useSyncExternalStore(notify, appearance, (): Appearance => "system");
  return [value, (next: Appearance) => write(appearanceKey, next)] as const;
}

export function DisplayAppearance() {
  useEffect(() => {
    function apply() {
      document.documentElement.dataset.appearance = appearance();
    }
    const remove = notify(apply);
    apply();
    return remove;
  }, []);
  return null;
}

export function useMenuBarElapsed() {
  const value = useSyncExternalStore(notify, () => read(elapsedKey) === "true", () => false);
  return [value, (next: boolean) => write(elapsedKey, String(next))] as const;
}
