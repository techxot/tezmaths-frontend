import AsyncStorage from "@react-native-async-storage/async-storage";
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Appearance, unstable_batchedUpdates, View } from "react-native";

// NativeWind's internal colour-scheme store. Setting it directly lets the
// dark: classes update in the SAME render as the header/footer, instead of
// waiting for Android's slower appearance-change event (which made the
// header/footer switch first and the screen content a moment later).
let nativewindScheme: { set: (v: "light" | "dark") => void } | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  nativewindScheme = require("react-native-css-interop/dist/runtime/native/appearance-observables").systemColorScheme;
} catch {
  nativewindScheme = null;
}

// ── Types ────────────────────────────────────────────────────────────────────

export type Theme = "light" | "dark";

export interface ThemeContextValue {
  theme: Theme;
  isDark: boolean;
  toggleTheme: () => void;
}

// ── Constants ────────────────────────────────────────────────────────────────

const STORAGE_KEY = "themePreference";
const DEFAULT_THEME: Theme = "light";

// ── Context ──────────────────────────────────────────────────────────────────

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

// ── Helpers ──────────────────────────────────────────────────────────────────

function isValidTheme(value: unknown): value is Theme {
  return value === "light" || value === "dark";
}

/**
 * Persist theme to AsyncStorage. On failure, retry once silently.
 */
async function persistTheme(theme: Theme): Promise<void> {
  try {
    await AsyncStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // Retry once silently on write failure
    try {
      await AsyncStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // Give up silently — theme is still applied in-memory
    }
  }
}

// ── Provider ─────────────────────────────────────────────────────────────────

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<Theme>(DEFAULT_THEME);
  const [isLoaded, setIsLoaded] = useState(false);

  // Read stored preference on mount
  useEffect(() => {
    let mounted = true;

    async function loadTheme() {
      try {
        const stored = await AsyncStorage.getItem(STORAGE_KEY);
        if (mounted) {
          if (isValidTheme(stored)) {
            setTheme(stored);
            Appearance.setColorScheme(stored);
          } else {
            // Invalid or missing value — default to light and overwrite
            setTheme(DEFAULT_THEME);
            Appearance.setColorScheme(DEFAULT_THEME);
            if (stored !== null) {
              // Sanitize invalid stored value
              persistTheme(DEFAULT_THEME);
            }
          }
        }
      } catch {
        // Read failure — default to light
        if (mounted) {
          setTheme(DEFAULT_THEME);
          Appearance.setColorScheme(DEFAULT_THEME);
        }
      } finally {
        if (mounted) {
          setIsLoaded(true);
        }
      }
    }

    loadTheme();

    return () => {
      mounted = false;
    };
  }, []);

  // NOTE: We call Appearance.setColorScheme() FIRST so NativeWind v4 starts
  // processing dark: utilities immediately. The React state update follows,
  // and AsyncStorage persistence is deferred to avoid blocking the UI thread.

  const themeRef = useRef<Theme>(theme);
  themeRef.current = theme;
  const pendingToggleRef = useRef(false);

  // Stable function (never changes) so components using it don't re-render needlessly.
  // The heavy re-theme is deferred one frame so the tapped switch/button reacts instantly.
  const toggleTheme = useCallback(() => {
    if (pendingToggleRef.current) return; // ignore double taps while switching
    pendingToggleRef.current = true;
    const next: Theme = themeRef.current === "dark" ? "light" : "dark";
    setTimeout(() => {
      // 1 + 2 in ONE batched render: NativeWind dark: classes AND isDark consumers
      unstable_batchedUpdates(() => {
        nativewindScheme?.set(next);
        setTheme(next);
      });
      // Native side (status bar, system UI). Its later change event sets the
      // same value again, which NativeWind ignores (no second re-render).
      Appearance.setColorScheme(next);
      pendingToggleRef.current = false;
      // 3. Persist in background — non-blocking
      persistTheme(next);
    }, 16);
  }, []);

  const value: ThemeContextValue = useMemo(
    () => ({ theme, isDark: theme === "dark", toggleTheme }),
    [theme, toggleTheme]
  );

  return (
    <ThemeContext.Provider value={value}>
      <View
        className={theme === "dark" ? "dark flex-1" : "flex-1"}
        style={{ backgroundColor: theme === "dark" ? "#080D14" : "#FFFFFF" }}
      >
        {isLoaded ? children : null}
      </View>
    </ThemeContext.Provider>
  );
}

// ── Hook ─────────────────────────────────────────────────────────────────────

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
}
