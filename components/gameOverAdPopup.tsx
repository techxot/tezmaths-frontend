import React, { useEffect, useRef, useState } from 'react';
import { Modal, View, Text, TouchableOpacity, Alert, ActivityIndicator } from 'react-native';
import { FontAwesome } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { ref, get } from 'firebase/database';
import { database } from '../firebase/firebaseConfig';
import { adService } from '../utils/adService';
import { useAds } from '../utils/adContext';
import { useTheme } from '../contexts/ThemeContext';

interface AdSettings {
  scorecard: boolean;
  gameOver: boolean;
  skips: boolean;
  watchToContinue: boolean;
  revivesPerSession: number;
}

interface GameOverAdPopupProps {
  visible: boolean;
  onContinueWithAd: () => void;
  onSeeScorecard: (totalScore?: number) => void;
  canRevive: boolean;
  score: number;
  hideRevive?: boolean;
  hideScore?: boolean;
  title?: string;
  subtitle?: string;
  icon?: any;
  iconColor?: string;
}

const DEFAULT_AD_SETTINGS: AdSettings = {
  scorecard: true,
  gameOver: true,
  skips: true,
  watchToContinue: true,
  revivesPerSession: 1,
};

let _cachedAdSettings: AdSettings | null = null;
let _cachedAdSettingsTime = 0;
const AD_SETTINGS_TTL = 60 * 60 * 1000; // 1 hour

export default function GameOverAdPopup({
  visible,
  onContinueWithAd,
  onSeeScorecard,
  canRevive,
  score,
  hideRevive = false,
  hideScore = false,
  title = "Game Over!",
  subtitle = "What would you like to do?",
  icon = "gamepad",
  iconColor = "#FF5A1F",
}: GameOverAdPopupProps) {
  const [adSettings, setAdSettings] = useState<AdSettings | null>(_cachedAdSettings);
  const [loading, setLoading] = useState(!_cachedAdSettings);
  const [showingAd, setShowingAd] = useState(false);
  const { showAds } = useAds();
  const { isDark } = useTheme();

  // Prevent double-taps / re-entrancy on the revive button
  const rewardedInFlight = useRef(false);

  // Load ad settings once per visibility open
  useEffect(() => {
    if (visible && (!adSettings || Date.now() - _cachedAdSettingsTime >= AD_SETTINGS_TTL)) {
      loadAdSettings();
    }
  }, [visible]);

  // Reset showingAd if popup is hidden externally
  useEffect(() => {
    if (!visible) {
      setShowingAd(false);
      rewardedInFlight.current = false;
    }
  }, [visible]);

  const loadAdSettings = async () => {
    try {
      // L1: Memory cache
      if (_cachedAdSettings && Date.now() - _cachedAdSettingsTime < AD_SETTINGS_TTL) {
        setAdSettings(_cachedAdSettings);
        setLoading(false);
        return;
      }

      // L2: REST API via contentApi (server-cached, 0 Firebase bandwidth)
      try {
        const { contentApi } = await import('../utils/contentApi');
        const config = await contentApi.getAppConfig();
        if (config?.adSettings) {
          _cachedAdSettings = config.adSettings;
          _cachedAdSettingsTime = Date.now();
          setAdSettings(config.adSettings);
          setLoading(false);
          return;
        }
      } catch (_) {}

      // L3: Firebase RTDB fallback
      setLoading(true);
      const settingsRef = ref(database, 'adSettings');
      const snapshot = await get(settingsRef);
      const val = snapshot.exists() ? snapshot.val() : DEFAULT_AD_SETTINGS;
      _cachedAdSettings = val;
      _cachedAdSettingsTime = Date.now();
      setAdSettings(val);
    } catch {
      setAdSettings(DEFAULT_AD_SETTINGS);
    } finally {
      setLoading(false);
    }
  };

  // ─── Revive with rewarded ad ──────────────────────────────────────────────────

  const handleContinueWithAd = async () => {
    // Guard: revive limit
    if (!canRevive) {
      Alert.alert(
        'Limit Reached',
        `You can only revive ${adSettings?.revivesPerSession ?? 1} time(s) per session.`,
        [{ text: 'OK' }],
      );
      return;
    }

    // Guard: already running
    if (rewardedInFlight.current) return;

    // Premium users skip the ad entirely
    if (!showAds) {
      onContinueWithAd();
      return;
    }

    rewardedInFlight.current = true;
    setShowingAd(true);

    try {
      const rewarded = await adService.showRewardedAd({
        onAdClosed: () => {
          setShowingAd(false);
        },
        onAdError: () => {
          setShowingAd(false);
          rewardedInFlight.current = false;
          Alert.alert(
            'Ad Not Available',
            'No ad is available right now. Please try again later.',
            [{ text: 'OK' }],
          );
        },
      });

      rewardedInFlight.current = false;

      if (rewarded) {
        onContinueWithAd();
      }
      // If not rewarded (user closed early) — stay on Game Over screen, no extra alert.
    } catch {
      setShowingAd(false);
      rewardedInFlight.current = false;
      Alert.alert('Error', 'Failed to load ad. Please try again.');
    }
  };

  // ─── See Scorecard ────────────────────────────────────────────────────────────

  const handleSeeScorecard = () => {
    onSeeScorecard(score);
  };

  // ─── Render ───────────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <Modal visible={visible} transparent animationType="fade">
        <View className="flex-1 bg-black/70 items-center justify-center">
          <View className="bg-white dark:bg-dark-surface rounded-3xl p-8">
            <ActivityIndicator size="large" color="#F97316" />
            <Text className="text-gray-600 dark:text-gray-300 mt-4">Loading...</Text>
          </View>
        </View>
      </Modal>
    );
  }

  if (showingAd) {
    return (
      <Modal visible={visible} transparent animationType="fade">
        <View className="flex-1 bg-black/90 items-center justify-center">
          <View className="bg-white dark:bg-dark-surface rounded-3xl p-8 items-center">
            <ActivityIndicator size="large" color="#F97316" />
            <Text className="text-gray-800 dark:text-gray-50 text-lg font-bold mt-4">Loading ad...</Text>
            <Text className="text-gray-500 dark:text-gray-400 text-sm mt-2">Please wait</Text>
          </View>
        </View>
      </Modal>
    );
  }

  return (
    <Modal visible={visible} transparent animationType="fade">
      <View className="flex-1 bg-black/70 items-center justify-center px-6">
        <View className="bg-white dark:bg-dark-surface rounded-3xl p-6 w-full max-w-md">

          {/* Header */}
          <View className="items-center mb-4">
            <FontAwesome name={icon} size={48} color={iconColor} />
            <Text className="text-3xl font-black text-gray-800 dark:text-gray-50 mt-3 text-center">
              {title}
            </Text>
            {!hideScore && (
              <Text className="text-xl font-bold text-orange-600 mt-2">
                Score: {score}
              </Text>
            )}
          </View>

          <View className="border-t border-gray-200 dark:border-dark-border pt-4 mb-4">
            <Text className="text-gray-600 dark:text-gray-300 text-center text-base">
              {subtitle}
            </Text>
          </View>

          {/* Revive button — shown only when allowed */}
          {!hideRevive && canRevive && (showAds ? adSettings?.watchToContinue : true) && (
            <TouchableOpacity
              className="bg-green-500 py-4 px-6 rounded-2xl mb-3"
              onPress={handleContinueWithAd}
              activeOpacity={0.8}
              style={{
                shadowColor: '#000',
                shadowOffset: { width: 0, height: 2 },
                shadowOpacity: 0.25,
                shadowRadius: 3.84,
                elevation: 5,
              }}
            >
              <View className="flex-row items-center justify-center">
                <FontAwesome name="video-camera" size={20} color="white" />
                <Text className="text-white text-center font-bold text-lg ml-2">
                  {showAds ? 'Continue with Ad' : 'Revive (Free)'}
                </Text>
              </View>
              <Text className="text-white text-center text-xs mt-1 opacity-90">
                {showAds
                  ? `Watch ad to revive (${adSettings?.revivesPerSession}x per session)`
                  : 'Free revive — subscriber benefit'}
              </Text>
            </TouchableOpacity>
          )}

          {/* Revive limit reached */}
          {!hideRevive && !canRevive && (
            <View className="bg-gray-100 dark:bg-gray-800 py-3 px-4 rounded-2xl mb-3">
              <Text className="text-gray-600 dark:text-gray-300 text-center text-sm">
                ❌ Revive limit reached for this session
              </Text>
            </View>
          )}

          {/* Scorecard button */}
          <TouchableOpacity
            onPress={handleSeeScorecard}
            activeOpacity={0.85}
            style={{
              shadowColor: isDark ? '#FF6A00' : '#32153F',
              shadowOffset: { width: 0, height: 2 },
              shadowOpacity: isDark ? 0.12 : 0.10,
              shadowRadius: isDark ? 5 : 4,
              elevation: 3,
            }}
          >
            <LinearGradient
              colors={['#FF5A1F', '#FF6A00']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={{ borderRadius: 16, overflow: 'hidden', paddingVertical: 16, paddingHorizontal: 24 }}
            >
              <View className="flex-row items-center justify-center">
                <FontAwesome name="bar-chart" size={20} color="white" />
                <Text className="text-white text-center font-bold text-base ml-2">
                  See Your Scorecard
                </Text>
              </View>
            </LinearGradient>
          </TouchableOpacity>

          <Text className="text-gray-400 dark:text-gray-500 text-xs text-center mt-4">
            {hideRevive
              ? 'View your results below'
              : canRevive
                ? 'Choose an option to continue'
                : 'You can view your scorecard now'}
          </Text>

        </View>
      </View>
    </Modal>
  );
}