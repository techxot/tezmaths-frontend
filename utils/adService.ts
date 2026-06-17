import { Platform } from "react-native";
import {
  RewardedAd,
  RewardedAdEventType,
  InterstitialAd,
  AdEventType,
  TestIds,
} from "react-native-google-mobile-ads";

// ---- Real Ad Unit IDs (Android) ----
const REAL_BANNER_ANDROID = "ca-app-pub-3886322833702238/9661787737";
const REAL_INTERSTITIAL_ANDROID = "ca-app-pub-3886322833702238/7362927452";
const REAL_REWARDED_ANDROID = "ca-app-pub-3886322833702238/3423682442";

const REWARDED_AD_UNIT_ID = Platform.select({
  android: __DEV__ ? TestIds.REWARDED : REAL_REWARDED_ANDROID,
  ios: __DEV__ ? TestIds.REWARDED : TestIds.REWARDED,
  default: TestIds.REWARDED,
});

const INTERSTITIAL_AD_UNIT_ID = Platform.select({
  android: __DEV__ ? TestIds.INTERSTITIAL : REAL_INTERSTITIAL_ANDROID,
  ios: __DEV__ ? TestIds.INTERSTITIAL : TestIds.INTERSTITIAL,
  default: TestIds.INTERSTITIAL,
});

export const BANNER_AD_UNIT_ID = Platform.select({
  android: __DEV__ ? TestIds.BANNER : REAL_BANNER_ANDROID,
  ios: __DEV__ ? TestIds.BANNER : TestIds.BANNER,
  default: TestIds.BANNER,
});

interface AdCallbacks {
  onAdLoaded?: () => void;
  onAdClosed?: () => void;
  onAdRewarded?: () => void;
  onAdError?: (error: any) => void;
}

/**
 * AdService — manages one rewarded and one interstitial ad slot.
 *
 * Design principles:
 *  - Each ad object is fully self-contained: listeners are attached once
 *    when the ad is created, and cleared when it is destroyed.
 *  - "preload" and "show" are strictly separated. showRewardedAd / showInterstitialAd
 *    will load on-demand if nothing is preloaded, but once an ad is showing
 *    no second call can interfere.
 *  - Auto-reload after close/error is done with a small delay to avoid
 *    creating a new ad instance while the old one's teardown is still running.
 */
class AdService {
  // ─── Rewarded ────────────────────────────────────────────────────────────────
  private rewardedAd: RewardedAd | null = null;
  private rewardedReady = false; // true once LOADED has fired
  private rewardedLoading = false;
  private rewardedShowing = false;
  private rewardedUnsubs: (() => void)[] = [];

  // ─── Interstitial ─────────────────────────────────────────────────────────────
  private interstitialAd: InterstitialAd | null = null;
  private interstitialReady = false;
  private interstitialLoading = false;
  private interstitialShowing = false;
  private interstitialUnsubs: (() => void)[] = [];

  // ─── Helpers ──────────────────────────────────────────────────────────────────

  private clearRewardedListeners() {
    this.rewardedUnsubs.forEach((u) => {
      try {
        u();
      } catch {}
    });
    this.rewardedUnsubs = [];
  }

  private clearInterstitialListeners() {
    this.interstitialUnsubs.forEach((u) => {
      try {
        u();
      } catch {}
    });
    this.interstitialUnsubs = [];
  }

  // ─── Rewarded: load ──────────────────────────────────────────────────────────

  /**
   * Load a rewarded ad into the slot. Safe to call multiple times — no-ops if
   * one is already loading, ready, or currently showing.
   */
  loadRewardedAd() {
    if (this.rewardedLoading || this.rewardedReady || this.rewardedShowing)
      return;

    this.rewardedLoading = true;
    this.clearRewardedListeners();

    try {
      const ad = RewardedAd.createForAdRequest(REWARDED_AD_UNIT_ID!);
      this.rewardedAd = ad;

      const unsubLoaded = ad.addAdEventListener(
        RewardedAdEventType.LOADED,
        () => {
          this.rewardedLoading = false;
          this.rewardedReady = true;
        },
      );

      // EARNED_REWARD is only meaningful during a show; we attach a no-op here so
      // the listener slot exists — the real callback is wired in showRewardedAd.
      const unsubReward = ad.addAdEventListener(
        RewardedAdEventType.EARNED_REWARD,
        () => {
          /* handled in showRewardedAd */
        },
      );

      const unsubClosed = ad.addAdEventListener(AdEventType.CLOSED, () => {
        // This fires AFTER show listeners have already handled close; ignore.
      });

      const unsubError = ad.addAdEventListener(AdEventType.ERROR, (err) => {
        console.warn("[AdService] Rewarded preload error:", err);
        this.rewardedLoading = false;
        this.rewardedReady = false;
        this.rewardedShowing = false;
        this.clearRewardedListeners();
        this.rewardedAd = null;
        // Retry after a delay
        setTimeout(() => this.loadRewardedAd(), 30_000);
      });

      this.rewardedUnsubs.push(
        unsubLoaded,
        unsubReward,
        unsubClosed,
        unsubError,
      );
      ad.load();
    } catch (err) {
      console.warn("[AdService] Rewarded createForAdRequest threw:", err);
      this.rewardedLoading = false;
      this.rewardedReady = false;
      this.rewardedAd = null;
    }
  }

  // ─── Rewarded: show ──────────────────────────────────────────────────────────

  /**
   * Show a rewarded ad. Loads on-demand if not yet preloaded.
   * Resolves true if the user earned the reward, false otherwise.
   */
  showRewardedAd(callbacks: AdCallbacks = {}): Promise<boolean> {
    return new Promise((resolve) => {
      // Guard: only one show at a time
      if (this.rewardedShowing) {
        callbacks.onAdError?.(new Error("Rewarded ad already showing"));
        resolve(false);
        return;
      }

      const doShow = () => {
        const ad = this.rewardedAd;
        if (!ad) {
          callbacks.onAdError?.(new Error("Rewarded ad not ready after load"));
          resolve(false);
          this.scheduleRewardedReload();
          return;
        }

        // Tear down the preload listeners; we'll attach show-specific ones.
        this.clearRewardedListeners();

        let rewarded = false;
        let settled = false;

        const finish = (value: boolean) => {
          if (settled) return;
          settled = true;
          resolve(value);
        };

        const unsubReward = ad.addAdEventListener(
          RewardedAdEventType.EARNED_REWARD,
          () => {
            rewarded = true;
            callbacks.onAdRewarded?.();
          },
        );

        const unsubClosed = ad.addAdEventListener(AdEventType.CLOSED, () => {
          this.rewardedShowing = false;
          this.rewardedReady = false;
          this.rewardedAd = null;
          this.clearRewardedListeners();
          callbacks.onAdClosed?.();
          finish(rewarded);
          this.scheduleRewardedReload();
        });

        const unsubError = ad.addAdEventListener(AdEventType.ERROR, (err) => {
          this.rewardedShowing = false;
          this.rewardedReady = false;
          this.rewardedAd = null;
          this.clearRewardedListeners();
          callbacks.onAdError?.(err);
          finish(false);
          this.scheduleRewardedReload();
        });

        this.rewardedUnsubs.push(unsubReward, unsubClosed, unsubError);
        this.rewardedShowing = true;

        ad.show().catch((err) => {
          this.rewardedShowing = false;
          this.rewardedReady = false;
          this.rewardedAd = null;
          this.clearRewardedListeners();
          callbacks.onAdError?.(err);
          finish(false);
          this.scheduleRewardedReload();
        });
      };

      if (this.rewardedReady && this.rewardedAd) {
        // Already loaded — show immediately.
        doShow();
      } else if (this.rewardedLoading && this.rewardedAd) {
        // Currently loading — wait for LOADED then show.
        // We wire a one-shot LOADED listener on top of the existing ad.
        const ad = this.rewardedAd;
        const unsubLoaded = ad.addAdEventListener(
          RewardedAdEventType.LOADED,
          () => {
            // Remove this temporary listener right away
            try {
              unsubLoaded();
            } catch {}
            this.rewardedReady = true;
            this.rewardedLoading = false;
            doShow();
          },
        );
        const unsubErr = ad.addAdEventListener(AdEventType.ERROR, (err) => {
          try {
            unsubErr();
          } catch {}
          callbacks.onAdError?.(err);
          resolve(false);
        });
      } else {
        // Nothing in flight — start a fresh load then show.
        this.rewardedLoading = false;
        this.rewardedReady = false;
        this.rewardedAd = null;
        this.clearRewardedListeners();

        // Temporarily override loadRewardedAd behaviour by manually doing it here
        // so we can hook onAdLoaded / onAdError for the show flow.
        try {
          this.rewardedLoading = true;
          const ad = RewardedAd.createForAdRequest(REWARDED_AD_UNIT_ID!);
          this.rewardedAd = ad;

          let settled = false;
          const finish2 = (value: boolean) => {
            if (settled) return;
            settled = true;
            resolve(value);
          };

          const unsubLoaded = ad.addAdEventListener(
            RewardedAdEventType.LOADED,
            () => {
              this.rewardedLoading = false;
              this.rewardedReady = true;
              doShow();
            },
          );

          const unsubReward = ad.addAdEventListener(
            RewardedAdEventType.EARNED_REWARD,
            () => {
              /* handled inside doShow's listeners */
            },
          );

          const unsubClosed = ad.addAdEventListener(AdEventType.CLOSED, () => {
            /* handled inside doShow's listeners */
          });

          const unsubError = ad.addAdEventListener(AdEventType.ERROR, (err) => {
            this.rewardedLoading = false;
            this.rewardedReady = false;
            this.rewardedAd = null;
            this.clearRewardedListeners();
            callbacks.onAdError?.(err);
            finish2(false);
            this.scheduleRewardedReload();
          });

          this.rewardedUnsubs.push(
            unsubLoaded,
            unsubReward,
            unsubClosed,
            unsubError,
          );
          ad.load();
        } catch (err) {
          this.rewardedLoading = false;
          this.rewardedAd = null;
          callbacks.onAdError?.(err);
          resolve(false);
        }
      }
    });
  }

  private scheduleRewardedReload(delayMs = 2_000) {
    setTimeout(() => this.loadRewardedAd(), delayMs);
  }

  // ─── Interstitial: load ───────────────────────────────────────────────────────

  loadInterstitialAd() {
    if (
      this.interstitialLoading ||
      this.interstitialReady ||
      this.interstitialShowing
    )
      return;

    this.interstitialLoading = true;
    this.clearInterstitialListeners();

    try {
      const ad = InterstitialAd.createForAdRequest(INTERSTITIAL_AD_UNIT_ID!);
      this.interstitialAd = ad;

      const unsubLoaded = ad.addAdEventListener(AdEventType.LOADED, () => {
        this.interstitialLoading = false;
        this.interstitialReady = true;
      });

      const unsubClosed = ad.addAdEventListener(AdEventType.CLOSED, () => {
        /* handled in showInterstitialAd */
      });

      const unsubError = ad.addAdEventListener(AdEventType.ERROR, (err) => {
        console.warn("[AdService] Interstitial preload error:", err);
        this.interstitialLoading = false;
        this.interstitialReady = false;
        this.interstitialShowing = false;
        this.clearInterstitialListeners();
        this.interstitialAd = null;
        setTimeout(() => this.loadInterstitialAd(), 30_000);
      });

      this.interstitialUnsubs.push(unsubLoaded, unsubClosed, unsubError);
      ad.load();
    } catch (err) {
      console.warn("[AdService] Interstitial createForAdRequest threw:", err);
      this.interstitialLoading = false;
      this.interstitialReady = false;
      this.interstitialAd = null;
    }
  }

  // ─── Interstitial: show ──────────────────────────────────────────────────────

  showInterstitialAd(callbacks: AdCallbacks = {}): Promise<boolean> {
    return new Promise((resolve) => {
      if (this.interstitialShowing) {
        callbacks.onAdError?.(new Error("Interstitial ad already showing"));
        resolve(false);
        return;
      }

      const doShow = () => {
        const ad = this.interstitialAd;
        if (!ad) {
          callbacks.onAdError?.(
            new Error("Interstitial ad not ready after load"),
          );
          resolve(false);
          this.scheduleInterstitialReload();
          return;
        }

        this.clearInterstitialListeners();

        let settled = false;
        const finish = (value: boolean) => {
          if (settled) return;
          settled = true;
          resolve(value);
        };

        const unsubClosed = ad.addAdEventListener(AdEventType.CLOSED, () => {
          this.interstitialShowing = false;
          this.interstitialReady = false;
          this.interstitialAd = null;
          this.clearInterstitialListeners();
          callbacks.onAdClosed?.();
          finish(true);
          this.scheduleInterstitialReload();
        });

        const unsubError = ad.addAdEventListener(AdEventType.ERROR, (err) => {
          this.interstitialShowing = false;
          this.interstitialReady = false;
          this.interstitialAd = null;
          this.clearInterstitialListeners();
          callbacks.onAdError?.(err);
          finish(false);
          this.scheduleInterstitialReload();
        });

        this.interstitialUnsubs.push(unsubClosed, unsubError);
        this.interstitialShowing = true;

        ad.show().catch((err) => {
          this.interstitialShowing = false;
          this.interstitialReady = false;
          this.interstitialAd = null;
          this.clearInterstitialListeners();
          callbacks.onAdError?.(err);
          finish(false);
          this.scheduleInterstitialReload();
        });
      };

      if (this.interstitialReady && this.interstitialAd) {
        doShow();
      } else if (this.interstitialLoading && this.interstitialAd) {
        const ad = this.interstitialAd;
        const unsubLoaded = ad.addAdEventListener(AdEventType.LOADED, () => {
          try {
            unsubLoaded();
          } catch {}
          this.interstitialReady = true;
          this.interstitialLoading = false;
          doShow();
        });
        const unsubErr = ad.addAdEventListener(AdEventType.ERROR, (err) => {
          try {
            unsubErr();
          } catch {}
          callbacks.onAdError?.(err);
          resolve(false);
        });
      } else {
        this.interstitialLoading = false;
        this.interstitialReady = false;
        this.interstitialAd = null;
        this.clearInterstitialListeners();

        try {
          this.interstitialLoading = true;
          const ad = InterstitialAd.createForAdRequest(
            INTERSTITIAL_AD_UNIT_ID!,
          );
          this.interstitialAd = ad;

          let settled = false;
          const finish2 = (value: boolean) => {
            if (settled) return;
            settled = true;
            resolve(value);
          };

          const unsubLoaded = ad.addAdEventListener(AdEventType.LOADED, () => {
            this.interstitialLoading = false;
            this.interstitialReady = true;
            doShow();
          });

          const unsubClosed = ad.addAdEventListener(AdEventType.CLOSED, () => {
            /* handled inside doShow's listeners */
          });

          const unsubError = ad.addAdEventListener(AdEventType.ERROR, (err) => {
            this.interstitialLoading = false;
            this.interstitialReady = false;
            this.interstitialAd = null;
            this.clearInterstitialListeners();
            callbacks.onAdError?.(err);
            finish2(false);
            this.scheduleInterstitialReload();
          });

          this.interstitialUnsubs.push(unsubLoaded, unsubClosed, unsubError);
          ad.load();
        } catch (err) {
          this.interstitialLoading = false;
          this.interstitialAd = null;
          callbacks.onAdError?.(err);
          resolve(false);
        }
      }
    });
  }

  private scheduleInterstitialReload(delayMs = 2_000) {
    setTimeout(() => this.loadInterstitialAd(), delayMs);
  }

  // ─── Public utils ─────────────────────────────────────────────────────────────

  preloadAds() {
    this.loadRewardedAd();
    this.loadInterstitialAd();
  }

  destroyAll() {
    this.clearRewardedListeners();
    this.clearInterstitialListeners();
    this.rewardedAd = null;
    this.interstitialAd = null;
    this.rewardedLoading = false;
    this.rewardedReady = false;
    this.rewardedShowing = false;
    this.interstitialLoading = false;
    this.interstitialReady = false;
    this.interstitialShowing = false;
  }
}

export const adService = new AdService();
