"use client";
import { useEffect, useState } from "react";
import { authenticatedRequest } from "@/lib/auth-client";
type NativePush = {
  supported: boolean;
  configured: boolean;
  enabled: boolean;
  token: string;
  error: string;
};
declare global {
  interface Window {
    __fcPush?: NativePush;
  }
}
let boundToken = "";
let bindingGeneration = 0;
let registering: Promise<void> | null = null;
async function bind() {
  const native = window.__fcPush;
  if (!native?.enabled || !native.token || native.token === boundToken) return;
  if (registering) return registering;
  const generation = bindingGeneration;
  const pending = authenticatedRequest("/notifications/push/register", {
    method: "POST",
    body: JSON.stringify({ token: native.token }),
  })
    .then(() => {
      if (generation !== bindingGeneration) return;
      boundToken = native.token;
      window.dispatchEvent(new Event("fc-arena:push-bound"));
    })
    .finally(() => {
      if (registering === pending) {
        registering = null;
        if (generation === bindingGeneration && window.__fcPush?.enabled
            && window.__fcPush.token !== native.token) void bind().catch(() => {});
      }
    });
  registering = pending;
  return pending;
}
export function PushSync() {
  useEffect(() => {
    const sync = () => {
      void bind().catch(() => {});
    };
    const reset = () => {
      bindingGeneration++;
      boundToken = "";
      registering = null;
    };
    const signIn = () => { reset(); sync(); };
    sync();
    window.addEventListener("fc-arena:native-push", sync);
    window.addEventListener("fc-arena:signed-out", reset);
    window.addEventListener("fc-arena:signed-in", signIn);
    window.addEventListener("online", sync);
    window.addEventListener("focus", sync);
    return () => {
      window.removeEventListener("fc-arena:native-push", sync);
      window.removeEventListener("fc-arena:signed-out", reset);
      window.removeEventListener("fc-arena:signed-in", signIn);
      window.removeEventListener("online", sync);
      window.removeEventListener("focus", sync);
    };
  }, []);
  return null;
}
export function PhonePushSettings() {
  const [native, setNative] = useState<NativePush | null>(null);
  const [configured, setConfigured] = useState(false);
  const [backendBound, setBackendBound] = useState(false);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    const sync = () => {
      setNative(window.__fcPush ?? null);
      if (window.__fcPush?.error) setMessage(window.__fcPush.error);
    };
    const markBound = () => {
      setBackendBound(true);
    };
    sync();
    window.addEventListener("fc-arena:native-push", sync);
    window.addEventListener("fc-arena:push-bound", markBound);
    void authenticatedRequest<{
      data: {
        configured: boolean;
        bound: boolean;
      };
    }>("/notifications/push/status")
      .then((result) => {
        if (active) {
          setConfigured(result.data.configured);
          setBackendBound(result.data.bound);
        }
      })
      .catch(() => {
        if (active)
          setMessage("Unable to check phone notifications. Reload to retry.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      window.removeEventListener("fc-arena:native-push", sync);
      window.removeEventListener("fc-arena:push-bound", markBound);
    };
  }, []);
  useEffect(() => {
    if (!native?.enabled) return;
    let active = true;
    void bind()
      .then(() => {
        if (active) {
          setBackendBound(true);
          setMessage("Phone notifications enabled for this signed-in account.");
        }
      })
      .catch(() => {
        if (active)
          setMessage(
            "Could not register this device. Sign in again and retry.",
          );
      });
    return () => {
      active = false;
    };
  }, [native]);
  async function disable() {
    setBusy(true);
    let serverSynced = false;
    try {
      // Remove every backend token associated with this authenticated refresh
      // session even if Android cannot currently return its FCM token.
      await authenticatedRequest("/notifications/push/disable-session", {
        method: "POST",
      });
      serverSynced = true;
    } catch {
      serverSynced = false;
    } finally {
      boundToken = "";
      setBackendBound(false);
      setMessage(
        serverSynced
          ? "Phone notifications disabled."
          : "Phone notifications disabled on this device. Server sync will retry when back online.",
      );
      setBusy(false);
      window.location.href = "/native/push-disable";
    }
  }
  const active = Boolean(native?.enabled || backendBound);
  return (
    <section
      aria-label="Phone notifications"
      className="flex flex-col gap-1.5 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-surface)] px-3.5 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className={`inline-block h-2 w-2 shrink-0 rounded-full ${active ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.65)]" : "bg-slate-400"}`}
          />
          <h2 className="theme-text whitespace-nowrap text-sm font-bold leading-none">Phone alerts</h2>
          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${active ? "bg-emerald-500/15 text-emerald-300" : "bg-slate-500/15 text-slate-300"}`}>
            {loading ? "…" : active ? "On" : "Off"}
          </span>
        </div>
        {!loading && native?.supported && native.configured && configured ? (
          <button
            type="button"
            disabled={busy}
            aria-label={active ? "Disable phone notifications" : "Enable phone notifications"}
            className={
              active
                ? "shrink-0 whitespace-nowrap rounded-lg border border-[var(--theme-border)] bg-[var(--theme-elevated)] px-3 py-1.5 text-xs font-bold text-[var(--theme-text)] transition hover:border-sky-400/50 disabled:opacity-50"
                : "shrink-0 whitespace-nowrap rounded-lg border border-sky-400/60 bg-gradient-to-br from-blue-600 to-sky-600 px-3 py-1.5 text-xs font-extrabold text-white shadow-md shadow-blue-950/30 disabled:opacity-50"
            }
            style={{ minHeight: 40 }}
            onClick={() => {
              if (active) void disable();
              else window.location.href = "/native/push-enable";
            }}
          >
            {busy ? "Updating…" : active ? "Turn off" : "Turn on"}
          </button>
        ) : null}
      </div>
      <p role="status" className="theme-muted text-[11px] leading-snug">
        {loading
          ? "Checking device status…"
          : !native?.supported
            ? "Available in the FC ARENA Android app."
            : !native.configured || !configured
              ? "Not available in this release yet."
              : message || "Match reminders & redeem code alerts."}
      </p>
    </section>
  );
}

/** Put the permission/device controls beside the inbox on supported Android builds. */
export function NativePhonePushSettings() {
  const [supported, setSupported] = useState(false);
  useEffect(() => {
    const update = () => setSupported(Boolean(window.__fcPush?.supported));
    void Promise.resolve().then(update);
    window.addEventListener('fc-arena:native-push', update);
    return () => window.removeEventListener('fc-arena:native-push', update);
  }, []);
  return supported ? <PhonePushSettings /> : null;
}
