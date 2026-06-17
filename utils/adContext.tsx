import React, { createContext, useContext, useEffect, useState } from "react";
import { auth } from "../firebase/firebaseConfig";
import { adService } from "./adService";
import { shouldShowAds } from "./subscriptionUtils";

interface AdContextType {
  showAds: boolean;
  adsLoaded: boolean;
}

const AdContext = createContext<AdContextType>({ showAds: true, adsLoaded: false });

export const AdProvider = ({ children }: { children: React.ReactNode }) => {
  const [showAds, setShowAds] = useState(true);
  const [adsLoaded, setAdsLoaded] = useState(false);

  useEffect(() => {
    const userId = auth.currentUser?.uid;
    if (userId) {
      shouldShowAds(userId)
        .then((result) => {
          setShowAds(result);
          if (result) adService.preloadAds(); // only preload if not subscribed
        })
        .finally(() => setAdsLoaded(true));
    } else {
      // no user — default to showing ads, preload anyway
      adService.preloadAds();
      setAdsLoaded(true);
    }
  }, []);

  return (
    <AdContext.Provider value={{ showAds, adsLoaded }}>
      {children}
    </AdContext.Provider>
  );
};

export const useAds = () => useContext(AdContext);
