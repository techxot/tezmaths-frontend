// utils/GuestModeContext.tsx
import AsyncStorage from "@react-native-async-storage/async-storage";
import { onAuthStateChanged } from "firebase/auth";
import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { auth } from "../firebase/firebaseConfig";

const GUEST_QUIZ_LIMIT = 3;
const GUEST_QUIZ_COUNT_KEY = "guestQuizCount";

interface GuestModeContextType {
  isGuest: boolean;
  guestQuizCount: number;
  incrementQuizCount: () => Promise<void>;
  showRegistrationPrompt: (reason: string) => void;
  registrationPromptVisible: boolean;
  registrationPromptReason: string;
  hideRegistrationPrompt: () => void;
  clearGuestMode: () => void;
}

const GuestModeContext = createContext<GuestModeContextType>({
  isGuest: false,
  guestQuizCount: 0,
  incrementQuizCount: async () => {},
  showRegistrationPrompt: () => {},
  registrationPromptVisible: false,
  registrationPromptReason: "",
  hideRegistrationPrompt: () => {},
  clearGuestMode: () => {},
});

export function GuestModeProvider({ children }: { children: React.ReactNode }) {
  const [isGuest, setIsGuest] = useState(false);
  const [guestQuizCount, setGuestQuizCount] = useState(0);
  const [registrationPromptVisible, setRegistrationPromptVisible] = useState(false);
  const [registrationPromptReason, setRegistrationPromptReason] = useState("");

  // Reactively track anonymous auth state
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (user && user.isAnonymous) {
        setIsGuest(true);
        // Load stored quiz count for this guest session
        try {
          const stored = await AsyncStorage.getItem(GUEST_QUIZ_COUNT_KEY);
          setGuestQuizCount(stored ? parseInt(stored, 10) : 0);
        } catch {
          setGuestQuizCount(0);
        }
      } else {
        setIsGuest(false);
        setGuestQuizCount(0);
        // Clear guest quiz count when user registers / logs in properly
        if (user && !user.isAnonymous) {
          try {
            await AsyncStorage.removeItem(GUEST_QUIZ_COUNT_KEY);
          } catch {
            // ignore
          }
        }
      }
    });

    return () => unsubscribe();
  }, []);

  const incrementQuizCount = useCallback(async () => {
    if (!auth.currentUser?.isAnonymous) return;
    const newCount = guestQuizCount + 1;
    setGuestQuizCount(newCount);
    try {
      await AsyncStorage.setItem(GUEST_QUIZ_COUNT_KEY, newCount.toString());
    } catch {
      // ignore
    }
  }, [guestQuizCount]);

  const showRegistrationPrompt = useCallback((reason: string) => {
    setRegistrationPromptReason(reason);
    setRegistrationPromptVisible(true);
  }, []);

  const hideRegistrationPrompt = useCallback(() => {
    setRegistrationPromptVisible(false);
  }, []);

  // Called immediately on registration success so screens don't wait for
  // onAuthStateChanged to fire before re-rendering as a registered user.
  const clearGuestMode = useCallback(() => {
    setIsGuest(false);
    setGuestQuizCount(0);
  }, []);

  return (
    <GuestModeContext.Provider
      value={{
        isGuest,
        guestQuizCount,
        incrementQuizCount,
        showRegistrationPrompt,
        registrationPromptVisible,
        registrationPromptReason,
        hideRegistrationPrompt,
        clearGuestMode,
      }}
    >
      {children}
    </GuestModeContext.Provider>
  );
}

export function useGuestMode() {
  return useContext(GuestModeContext);
}

export { GUEST_QUIZ_LIMIT };
