import AsyncStorage from "@react-native-async-storage/async-storage";
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { Appearance, AppState, View } from "react-native";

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

  // Sync Appearance API whenever theme changes (after initial load)
  useEffect(() => {
    if (isLoaded) {
      Appearance.setColorScheme(theme);
    }
  }, [theme, isLoaded]);

  // Re-apply theme when app resumes from background (Android resets color scheme)
  const themeRef = useRef(theme);
  themeRef.current = theme;

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        Appearance.setColorScheme(themeRef.current);
      }
    });

    return () => {
      subscription.remove();
    };
  }, []);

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
        {children}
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
