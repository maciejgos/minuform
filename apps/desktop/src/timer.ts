import type { TimerTransport } from "@minuform/contracts";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useMemo } from "react";

const clockSubscribers = new Set<() => void>();
let clockCheck: ReturnType<typeof setInterval> | undefined;
const clockOffset = () => Date.now() - performance.now();

function subscribeToClockChanges(refresh: () => void) {
  clockSubscribers.add(refresh);
  if (clockCheck === undefined) {
    let baseline = clockOffset();
    clockCheck = setInterval(() => {
      const current = clockOffset();
      if (Math.abs(current - baseline) <= 2_000) return;
      baseline = current;
      // Wall time only signals a discontinuity. Rust decides elapsed time and recovery.
      clockSubscribers.forEach(callback => callback());
    }, 1_000);
  }

  return () => {
    clockSubscribers.delete(refresh);
    if (clockSubscribers.size > 0) return;
    clearInterval(clockCheck);
    clockCheck = undefined;
  };
}

export function useDesktopTimer(workspaceId: string) {
  const transport = useMemo<TimerTransport>(() => ({
    read: day => invoke("timer_request", { workspaceId, day }),
    execute: (command, key) => invoke("timer_request", { workspaceId, mutation: { command, key } }),
  }), [workspaceId]);
  const subscribe = useCallback((refresh: () => void, { refreshOnListen = false } = {}) => {
    let disposed = false;
    const unsubscribeClock = subscribeToClockChanges(refresh);
    const subscription = listen<string>("timer-changed", ({ payload }) => {
      if (!disposed && payload === workspaceId) refresh();
    });
    if (refreshOnListen) {
      // The initial read remains useful if native event registration failed.
      const refreshIfMounted = () => { if (!disposed) refresh(); };
      void subscription.then(refreshIfMounted, refreshIfMounted);
    } else {
      void subscription.catch(() => undefined);
    }
    return () => {
      disposed = true;
      unsubscribeClock();
      void subscription.then(remove => remove(), () => undefined);
    };
  }, [workspaceId]);
  return { transport, subscribe };
}
