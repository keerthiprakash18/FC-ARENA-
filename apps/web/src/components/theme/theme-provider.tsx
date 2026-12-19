"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePathname } from "next/navigation";
import { MotionConfig } from "motion/react";

import { authenticatedRequest, getCurrentUser } from "@/lib/auth-client";

import {
  applyDisplayMode,
  applyThemePreference,
  DEFAULT_DISPLAY_MODE,
  DEFAULT_THEME_PREFERENCE,
  readCachedDisplayMode,
  readCachedThemePreference,
  type DisplayMode,
  type ThemePreference,
} from "@/lib/theme";

interface ThemeContextValue {
  themePreference: ThemePreference;

  displayMode: DisplayMode;
  resolvedDark: boolean;

  initializing: boolean;

  setThemePreference: (
    theme: ThemePreference,
    persist?: boolean,
  ) => Promise<void>;

  setDisplayMode: (mode: DisplayMode) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

const publicPaths = [
  "/",
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
  "/about",
  "/help",
  "/privacy",
  "/terms",
  "/public",
] as const;

function isPublicPath(pathname: string) {
  return publicPaths.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const themeRevision = useRef(0);
  const pathname = usePathname();
  const [systemDark, setSystemDark] = useState(false);
  useEffect(() => { const query = window.matchMedia("(prefers-color-scheme: dark)"); const sync = () => setSystemDark(query.matches); sync(); query.addEventListener("change", sync); return () => query.removeEventListener("change", sync); }, []);


  const [themePreference, setThemeState] = useState<ThemePreference>(
    DEFAULT_THEME_PREFERENCE,
  );

  const [displayMode, setDisplayModeState] =
    useState<DisplayMode>(DEFAULT_DISPLAY_MODE);

  const [initializing, setInitializing] = useState(true);

  const [syncedAuthenticatedUser, setSyncedAuthenticatedUser] = useState(false);

  useEffect(() => {
    const cached = readCachedThemePreference();

    const cachedMode = readCachedDisplayMode();

    setThemeState(cached);

    setDisplayModeState(cachedMode);

    applyThemePreference(cached, false);

    applyDisplayMode(cachedMode, false);

    setInitializing(false);
  }, []);

  useEffect(() => {
    if (isPublicPath(pathname)) {
      setSyncedAuthenticatedUser(false);

      return;
    }

    if (syncedAuthenticatedUser) {
      return;
    }

    let cancelled = false;
    const revision = themeRevision.current;

    void (async () => {
      try {
        const user = await getCurrentUser();

        if (cancelled) {
          return;
        }

        if (revision === themeRevision.current) {
          setThemeState(user.themePreference);
          applyThemePreference(user.themePreference);
        }

        setSyncedAuthenticatedUser(true);
      } catch {
        // Authenticated pages already own redirect handling.
        // Keep the cached/default theme while they resolve auth.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [pathname, syncedAuthenticatedUser]);

  useEffect(() => {
    if (displayMode !== "SYSTEM") return;
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => applyDisplayMode("SYSTEM", false);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, [displayMode]);

  const setThemePreference = useCallback(
    async (nextTheme: ThemePreference, persist = true) => {
      const previous = themePreference;
      const revision = ++themeRevision.current;

      setThemeState(nextTheme);

      applyThemePreference(nextTheme);

      if (!persist) {
        return;
      }

      try {
        await authenticatedRequest("/auth/preferences/theme", {
          method: "PATCH",

          body: JSON.stringify({
            themePreference: nextTheme,
          }),
        });
      } catch (error) {
        if (revision === themeRevision.current) {
          setThemeState(previous);
          applyThemePreference(previous);
        }

        throw error;
      }
    },
    [themePreference],
  );

  const setDisplayMode = useCallback((nextMode: DisplayMode) => {
    setDisplayModeState(nextMode);

    applyDisplayMode(nextMode);
  }, []);

  const resolvedDark = displayMode === "DARK" || (displayMode === "SYSTEM" && systemDark);
  const value = useMemo(
    () => ({
      themePreference,
      resolvedDark,
      displayMode,
      initializing,
      setThemePreference,
      setDisplayMode,
    }),
    [
      themePreference,
      resolvedDark,
      displayMode,
      initializing,
      setThemePreference,
      setDisplayMode,
    ],
  );

  return (
    <MotionConfig reducedMotion="user">
      <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
    </MotionConfig>
  );
}

export function useTheme() {
  const value = useContext(ThemeContext);

  if (!value) {
    throw new Error("useTheme must be used inside ThemeProvider.");
  }

  return value;
}
