import AsyncStorage from "@react-native-async-storage/async-storage";
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { View } from "react-native";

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
          } else {
            // Invalid or missing value — default to light and overwrite
            setTheme(DEFAULT_THEME);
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

  // NOTE: We deliberately do NOT call Appearance.setColorScheme() here.
  // Writing to Appearance creates a race condition on Android — the OS can
  // override it when the screen turns off/on or the app comes from background,
  // causing random dark/light flashes. Our theme is managed entirely in React
  // state (AsyncStorage → useState) so we don't need to touch the Appearance API.

  const toggleTheme = useCallback(() => {
    setTheme((current) => {
      const next: Theme = current === "dark" ? "light" : "dark";
      persistTheme(next);
      return next;
    });
  }, []);

  const value: ThemeContextValue = {
    theme,
    isDark: theme === "dark",
    toggleTheme,
  };

  return (
    <ThemeContext.Provider value={value}>
      <View
        className={theme === "dark" ? "dark flex-1" : "flex-1"}
        style={{ backgroundColor: theme === "dark" ? "#1A1A2E" : "#FFFFFF" }}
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
