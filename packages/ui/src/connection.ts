import { useSyncExternalStore } from "react";

function subscribeToConnection(refresh: () => void) {
  window.addEventListener("online", refresh);
  window.addEventListener("offline", refresh);
  return () => {
    window.removeEventListener("online", refresh);
    window.removeEventListener("offline", refresh);
  };
}

export function useOnline() {
  return useSyncExternalStore(subscribeToConnection, () => navigator.onLine, () => true);
}
