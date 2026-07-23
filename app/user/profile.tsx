import AsyncStorage from "@react-native-async-storage/async-storage";
import { GoogleSignin } from "@react-native-google-signin/google-signin";
import * as Clipboard from "expo-clipboard";
import { useRouter } from "expo-router";
import { signOut } from "firebase/auth";
import {
  get,
  ref,
  update,
} from "firebase/database";
import UserListenerService from "../../utils/UserListenerService";
import { API_URL } from "../../utils/apiConfig";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  ImageBackground,
  Linking,
  RefreshControl,
  ScrollView,
  Share,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { BannerAd, BannerAdSize } from "react-native-google-mobile-ads";
import SoundManager from "../../components/soundManager";
import { auth, database } from "../../firebase/firebaseConfig";
import { BANNER_AD_UNIT_ID } from "../../utils/adService";
import { useAds } from "../../utils/adContext";
import ContactsInviteModal from "../../components/ContactsInviteModal";
import { useTheme } from "../../contexts/ThemeContext";
import { DataManager } from "@/utils/DataManager";

// ─── Config ───────────────────────────────────────────────────────────────────

const shareConfig = {
  additionalText:
    "🧮 Discover TezMaths - the ultimate free math-boosting app! Features multiple quizzes, proven tricks, comprehensive guides, and so much more to supercharge your mathematical skills! 🚀",
  playStoreLink:
    "https://play.google.com/store/apps/details?id=com.tezmathsteam.tezmaths",
  downloadText:
    "📲 Download TezMaths now and unlock your mathematical potential!",
  hashtags:
    "#TezMaths #MathQuiz #BrainTraining #Education #MathSkills #LearningApp #FreeApp",
};

const avatarOptions = [
  { id: 0, source: require("../../assets/avatars/avatar1.jpg") },
  { id: 1, source: require("../../assets/avatars/avatar2.jpg") },
  { id: 2, source: require("../../assets/avatars/avatar3.jpg") },
  { id: 3, source: require("../../assets/avatars/avatar4.jpg") },
  { id: 4, source: require("../../assets/avatars/avatar5.jpg") },
  { id: 5, source: require("../../assets/avatars/avatar6.jpg") },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────

const formatNumber = (num: number): string => {
  if (num >= 1000000) return (num / 1000000).toFixed(1).replace(/\.0$/, "") + "M";
  if (num >= 1000) return (num / 1000).toFixed(1).replace(/\.0$/, "") + "K";
  return num.toString();
};

// ─── Component ────────────────────────────────────────────────────────────────

export default function ProfileScreen() {
  const currentUserId = auth.currentUser?.uid;
  const router = useRouter();
  const { showAds } = useAds();
  const { isDark, toggleTheme } = useTheme();

  // ─── State ─────────────────────────────────────────────────────────────────

  const [userData, setUserData] = useState<any>({
    fullName: "Unavailable",
    username: "Unavailable",
    email: "Unavailable",
    referrals: 0,
    referralsSent: 0,
    points: 0,
    totalPoints: 0,
    xp: 0,
    highScore: 0,
    highestCompletedLevelCompleted: 0,
    avatar: 0,
    currentLevel: 0,
    completedLevelsCount: 0,
  });
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [userRank, setUserRank] = useState<number>(0);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [bannerLoaded, setBannerLoaded] = useState(false);
  // ─── Rank Cache ────────────────────────────────────────────────────────────

  const rankCacheRef = React.useRef<number | null>(null);
  const lastRankFetchRef = React.useRef<number>(0);
  const RANK_CACHE_DURATION = 5 * 60 * 1000;

  // ─── Avatar ────────────────────────────────────────────────────────────────

  const getAvatarSource = () => {
    const avatar = avatarOptions.find((av) => av.id === userData.avatar);
    return avatar ? avatar.source : avatarOptions[0].source;
  };

  // ─── Rank Fetch ────────────────────────────────────────────────────────────

  const fetchUserRank = async () => {
    try {
      const now = Date.now();
      if (rankCacheRef.current && now - lastRankFetchRef.current < RANK_CACHE_DURATION) {
        setUserRank(rankCacheRef.current);
        return;
      }

      const user = auth.currentUser;
      if (!user) {
        setUserRank(0);
        return;
      }

      const idToken = await user.getIdToken();

      const response = await fetch(`${API_URL}/api/leaderboard`, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
      });

      if (!response.ok) {
        console.error("[PROFILE] Leaderboard endpoint returned:", response.status);
        setUserRank(0);
        return;
      }

      const data = await response.json();
      let rank = 0;

      // Check if user is in the top 10 leaderboard array
      const inTop10 = data.leaderboard?.find(
        (entry: any) => entry.userId === currentUserId
      );

      if (inTop10) {
        rank = inTop10.rank;
      } else if (data.currentUser) {
        // User is outside top 10 — use the currentUser field
        rank = data.currentUser.rank;
      }

      const finalRank = rank > 0 ? rank : 0;
      setUserRank(finalRank);
      rankCacheRef.current = finalRank;
      lastRankFetchRef.current = now;
    } catch (error) {
      console.error("[PROFILE] Failed to fetch user rank:", error);
      setUserRank(0);
    }
  };

  // ─── Effects ───────────────────────────────────────────────────────────────

  useEffect(() => {
    if (currentUserId && userData.highScore !== undefined) {
      const timeoutId = setTimeout(() => fetchUserRank(), 1000);
      return () => clearTimeout(timeoutId);
    }
  }, [currentUserId, userData.highScore]);

  useEffect(() => {
    const cached = DataManager.getUserData();
    if (cached) {
      setUserData(formatUserData(cached));
      setLoading(false);
    } else {
      AsyncStorage.getItem("userData").then((stored) => {
        if (stored) {
          setUserData(formatUserData(JSON.parse(stored)));
          setLoading(false);
        }
      });
    }

    const userId = auth.currentUser?.uid;
    if (!userId) { setLoading(false); return; }

    const service = UserListenerService.getInstance();
    const unsubscribe = service.subscribe((data) => {
      const formattedData = formatUserData(data);
      setUserData(formattedData);
      setLoading(false);
      AsyncStorage.setItem("userData", JSON.stringify(formattedData));
    });

    return () => unsubscribe();
  }, [currentUserId]);

  // ─── Data Helpers ──────────────────────────────────────────────────────────

  const formatUserData = (data: any) => {
    const referrals = typeof data.referrals === "number" ? data.referrals : 0;
    const totalPoints = typeof data.totalPoints === "number" ? data.totalPoints : 0;

    let avatarValue = 0;
    if (typeof data.avatar === "number") avatarValue = data.avatar;
    else if (typeof data.avatar === "string") avatarValue = parseInt(data.avatar) || 0;
    const avatar = avatarValue >= 0 && avatarValue <= 5 ? avatarValue : 0;

    return {
      fullName: data.fullName || "Unavailable",
      username: data.username || "Unavailable",
      email: data.email || "Unavailable",
      referrals,
      referralsSent: data.referralsSent || 0,
      points: data.points ?? 0,
      totalPoints,
      xp: data.xp ?? 0,
      highScore: data.highScore ?? 0,
      highestCompletedLevelCompleted: data.highestCompletedLevelCompleted ?? 0,
      avatar,
      currentLevel: data.currentLevel,
      completedLevelsCount: data.completedLevels
        ? Object.values(data.completedLevels).filter((l) => l === true).length
        : 0,
    };
  };

  const loadUserData = async () => {
    try {
      setLoading(true);
      const userId = auth.currentUser?.uid;
      if (!userId) { setLoading(false); return; }

      const [profileSnap, statsSnap] = await Promise.all([
        get(ref(database, `users/${userId}/profile`)),
        get(ref(database, `users/${userId}/stats`)),
      ]);
      const merged = {
        ...(profileSnap.exists() ? profileSnap.val() : {}),
        ...(statsSnap.exists() ? statsSnap.val() : {}),
      };
      const formattedData = formatUserData(merged);
      setUserData(formattedData);
      await AsyncStorage.setItem("userData", JSON.stringify(formattedData));
      setLoading(false);
    } catch (error) {
      console.error("[PROFILE] Failed to load user data:", error);
      setLoading(false);
    }
  };

  // ─── Handlers ──────────────────────────────────────────────────────────────

  const handleRefresh = async () => {
    setRefreshing(true);
    setBannerLoaded(false);
    try {
      await loadUserData();
      await fetchUserRank();
    } catch (error) {
      console.error("[PROFILE] Error refreshing data:", error);
    } finally {
      setRefreshing(false);
    }
  };

  const handleCopyMessage = async () => {
    try {
      const shareMessage = `${shareConfig.additionalText}
  
🎯 Use my referral code: ${userData.username.toUpperCase()}
👆 Get bonus points when you sign up!

${shareConfig.playStoreLink}

${shareConfig.downloadText}

${shareConfig.hashtags}`;

      await Clipboard.setStringAsync(shareMessage);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (error) {
      console.error("[PROFILE] Failed to copy share message:", error);
    }
  };

  const handleShareMessage = async () => {
    try {
      const playStoreUrl = `https://play.google.com/store/apps/details?id=com.tezmathsteam.tezmaths&referrer=utm_source%3Duser%26utm_campaign%3D${userData.username.toUpperCase()}`;

      const shareMessage = `${shareConfig.additionalText}

🎯 Use my referral code: ${userData.username.toUpperCase()}
👆 Get bonus points when you sign up!

${playStoreUrl}

${shareConfig.downloadText}

${shareConfig.hashtags}`;

      const result = await Share.share({
        message: shareMessage,
        title: "🧮 Join me on TezMaths!",
      });

      if (result.action === Share.sharedAction || !result.action) {
        const userId = auth.currentUser?.uid;
        if (userId) {
          const userStatsRef = ref(database, `users/${userId}/stats`);
          const snapshot = await get(userStatsRef);
          const prevCount = snapshot.exists() ? (snapshot.val().referralsSent || 0) : 0;
          await update(userStatsRef, { referralsSent: prevCount + 1 });
        }
      }
    } catch (error) {
      console.error("[PROFILE] Failed to share message:", error);
    }
  };

  const handleEditProfile = () => router.push("/user/edit-profile");

  const USER_SPECIFIC_CACHE_KEYS = [
    "userData",
    "showStreakPopup",
    "totalPoints",
    "currentLevel",
    "highestLevelReached",
    "examData",
  ];

  const handleLogout = async () => {
    const LEVEL_STORAGE_KEY = "highestLevelReached";

    await SoundManager.stopSound("levelSoundEffect");
    await SoundManager.stopSound("clappingSoundEffect");
    await SoundManager.stopSound("victorySoundEffect");
    await SoundManager.stopSound("failSoundEffect");

    try {
      const userId = auth.currentUser?.uid;
      if (userId) {
        const storedLevel = await AsyncStorage.getItem(LEVEL_STORAGE_KEY);
        const highestCompletedLevel = Number(storedLevel) || 0;
        await update(ref(database, `users/${userId}/stats`), {
          highestCompletedLevelCompleted: highestCompletedLevel,
        });

        // Clear uid-scoped progress caches for this user (all topics)
        const allKeys = await AsyncStorage.getAllKeys();
        const progressKeys = allKeys.filter(k => 
          k.startsWith(`userProgress_cache_${userId}`) || 
          k.startsWith(`userProgress_cacheTime_${userId}`) ||
          k === `userProgress_cache${userId}` ||
          k === `userProgress_cacheTime${userId}`
        );
        if (progressKeys.length > 0) {
          await AsyncStorage.multiRemove(progressKeys);
        }

        // Remove presence BEFORE signOut (auth is still valid here)
        try {
          const { removeUserPresence } = await import("../../utils/firebaseService");
          await removeUserPresence(userId);
        } catch (_) { }
      }

      // Stop the centralized user listener before sign-out
      UserListenerService.getInstance().stop();

      // Clean up battleManager BEFORE signOut so presence removal has auth
      try {
        const { battleManager } = await import("../../utils/battleManager");
        battleManager.cleanup();
      } catch (_) { }

      await signOut(auth);

      try {
        await GoogleSignin.signOut();
      } catch (googleError) { }

      // Aggressive cache cleanup to free storage for next login
      try {
        const allKeys = await AsyncStorage.getAllKeys();
        const disposableKeys = allKeys.filter(k =>
          // quizCache_level_* IS cleared on logout (user switching accounts)
          k.startsWith('quizCache_level_') ||
          k.startsWith('battleState_') ||
          k.startsWith('roomData_') ||
          k.startsWith('playerData_') ||
          k.startsWith('subscriptionCache_') ||
          k.startsWith('subscriptionCacheTime_') ||
          k.startsWith('userProgress_cache') ||
          k.startsWith('userProgress_cacheTime') ||
          k === 'preGeneratedQuestions' ||
          k === 'cachedQuizzes' ||
          k === 'quizzesCacheTime'
        );
        if (disposableKeys.length > 0) {
          await AsyncStorage.multiRemove(disposableKeys);
        }
      } catch (_) { }

      // Clear user-specific keys
      await AsyncStorage.multiRemove(USER_SPECIFIC_CACHE_KEYS);

      // Clear in-memory user data — quiz question pools are kept (global, reusable)
      DataManager.setUserData(null);
      DataManager.setLeaderboardData([]);

      router.replace("/");
    } catch (error) {
      console.error("[PROFILE] Logout failed:", error);
      // Best-effort cleanup even on error
      DataManager.setUserData(null);
      router.replace("/");
    }
  };

  const buildShareMessage = () =>
    `${shareConfig.additionalText}

🎯 Use my referral code: ${userData.username.toUpperCase()}
👆 Get bonus points when you sign up!

https://play.google.com/store/apps/details?id=com.tezmathsteam.tezmaths&referrer=utm_source%3Duser%26utm_campaign%3D${userData.username.toUpperCase()}

${shareConfig.downloadText}

${shareConfig.hashtags}`;

  // ─── Loading ───────────────────────────────────────────────────────────────

  if (loading) {
    return (
      <View className="flex-1 bg-white dark:bg-dark-bg justify-center items-center">
        <ActivityIndicator size="large" color="#F05A2A" />
      </View>
    );
  }

  // ─── Render ────────────────────────────────────────────────────────────────

  return (
    <View className="flex-1 bg-white dark:bg-dark-bg">
      {/* Header */}
      <ImageBackground
        source={require("../../assets/gradient.jpg")}
        style={{ overflow: "hidden", marginTop: 20 }}
      >
        <View className="px-4 py-4">
          <View className="flex-row justify-center items-center gap-2">
            <Image
              source={require("../../assets/icons/profile.png")}
              style={{ width: 24, height: 24 }}
              tintColor="#FF6B35"
            />
            <Text className="text-white text-3xl font-black">My Profile</Text>
          </View>
        </View>
      </ImageBackground>

      <ScrollView
        className="flex-1 bg-white dark:bg-dark-bg"
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor="#F97316" colors={["#F97316"]} progressBackgroundColor={isDark ? "#25253A" : "#ffffff"} />
        }
      >
        <View className="bg-white dark:bg-dark-bg px-4 pt-4 pb-6 flex flex-col">

          {/* Profile Card */}
          <View className="bg-white dark:bg-dark-surface border border-primary rounded-2xl p-5 shadow-sm mb-3">
            <View className="flex-row items-center justify-between">
              <View className="flex-row items-center flex-1">
                <View className="w-16 h-16 bg-gray-200 dark:bg-gray-700 rounded-full mr-4 justify-center items-center overflow-hidden">
                  <Image
                    source={getAvatarSource()}
                    className="w-full h-full"
                    resizeMode="cover"
                  />
                </View>
                <View className="flex-1">
                  <View className="flex flex-row items-center gap-2">
                    <Text className="text-2xl font-black text-custom-purple dark:text-gray-50">
                      {userData.fullName}
                    </Text>
                    <TouchableOpacity onPress={handleEditProfile}>
                      <Image
                        source={require("../../assets/icons/edit-profile.png")}
                        style={{ width: 18, height: 18 }}
                        tintColor={isDark ? "#D1D5DB" : "#000"}
                      />
                    </TouchableOpacity>
                  </View>
                  <View className="flex flex-row items-center gap-2 mt-1">
                    <Text className="text-gray-600 dark:text-gray-300 text-base">
                      @{userData.username}
                    </Text>
                    <TouchableOpacity
                      onPress={handleLogout}
                      className="bg-primary px-2 py-0.5 rounded-md"
                    >
                      <Text className="text-white font-semibold text-xs">
                        LOG OUT
                      </Text>
                    </TouchableOpacity>
                  </View>
                </View>
              </View>
              {/* Theme toggle icon */}
              <TouchableOpacity
                onPress={toggleTheme}
                className={`w-10 h-10 rounded-full items-center justify-center ${isDark ? "bg-indigo-900/50" : "bg-orange-50"}`}
              >
                <Text className="text-lg">{isDark ? "🌙" : "☀️"}</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Stats Section */}
          <View className="border border-primary rounded-xl bg-white dark:bg-dark-surface overflow-hidden mb-3">
            <Text className="text-custom-purple dark:text-gray-50 text-xl w-full text-center font-black py-3 border-b border-primary bg-orange-50/50 dark:bg-primary/10">
              Your Stats
            </Text>
            <View className="flex-row justify-between p-4">
              <View className="items-center flex-1">
                <Text className="text-2xl font-black text-custom-purple dark:text-gray-50">
                  {userData.highScore % 1 !== 0
                    ? Math.round(userData.highScore * 10) / 10
                    : userData.highScore || 0}
                </Text>
                <Text className="text-custom-purple dark:text-gray-300 text-sm">High Score</Text>
              </View>
              <View className="items-center flex-1 border-x border-gray-200 dark:border-dark-border">
                <Text className="text-2xl font-black text-custom-purple dark:text-gray-50">
                  {formatNumber(userData.totalPoints || 0)}
                </Text>
                <Text className="text-custom-purple dark:text-gray-300 text-sm">Total Points</Text>
              </View>
              <View className="items-center flex-1">
                <Text className="text-2xl font-black text-custom-purple dark:text-gray-50">
                  #{userRank > 0 ? (userRank) : "—"}
                </Text>
                <Text className="text-custom-purple dark:text-gray-300 text-sm">Ranking</Text>
              </View>
            </View>
          </View>

          {/* Banner Ad — only rendered for free users */}
          {/* {showAds && (
            <View className="items-center mb-3">
              <BannerAd
                unitId={BANNER_AD_UNIT_ID!}
                size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
                requestOptions={{ requestNonPersonalizedAdsOnly: true }}
              />
            </View>
          )} */}

          {/* Banner Ad — only rendered for free users */}
{showAds && (
  <View
    style={{
      alignItems: "center",
      height: bannerLoaded ? undefined : 0,
      marginBottom: bannerLoaded ? 12 : 0,
      overflow: "hidden",
    }}
  >
    <BannerAd
      unitId={BANNER_AD_UNIT_ID!}
      size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
      requestOptions={{
        requestNonPersonalizedAdsOnly: true,
      }}
      onAdLoaded={() => setBannerLoaded(true)}
      onAdFailedToLoad={() => setBannerLoaded(false)}
    />
  </View>
)}

          {/* Refer & Earn Section */}
          <View className="mb-3">
          <ImageBackground
            source={require("../../assets/gradient.jpg")}
            style={{ borderRadius: 20, overflow: "hidden" }}
          >
            <View className="rounded-2xl p-6">
              <View className="flex-col gap-2 mb-4">
                <View className="flex flex-row w-full justify-between">
                  <Text className="text-white text-3xl font-black">
                    Refer & Earn
                  </Text>
                  <View className="w-8 h-8 bg-primary rounded-full justify-center items-center">
                    <Text className="text-white font-bold">+</Text>
                  </View>
                </View>
                <Text className="text-gray-300 text-sm flex-wrap">
                  Share TezMaths with your friends & Earn 100 Points on each
                  download!
                </Text>
              </View>

              <View className="bg-white/5 rounded-xl p-4 mb-4">
                <View className="flex-row justify-between items-center">
                  <Text className="text-white font-semibold">
                    {userData.username.toUpperCase()}
                  </Text>
                  <TouchableOpacity onPress={handleCopyMessage}>
                    <View className="bg-primary px-3 py-1 rounded">
                      <Text className="text-white text-md font-semibold">
                        Copy
                      </Text>
                    </View>
                  </TouchableOpacity>
                </View>
              </View>

              <View className="flex-row justify-between mb-4">
                <View className="items-center">
                  <Text className="text-white text-xl font-bold">
                    {formatNumber(userData.referralsSent)}
                  </Text>
                  <Text className="text-gray-400 text-sm">Sent</Text>
                </View>
                <View className="items-center">
                  <Text className="text-white text-xl font-bold">
                    {formatNumber(userData.referrals)}
                  </Text>
                  <Text className="text-gray-400 text-sm">Joined</Text>
                </View>
                <View className="items-center">
                  <Text className="text-white text-xl font-bold">
                    {formatNumber(userData.totalPoints)}
                  </Text>
                  <Text className="text-gray-400 text-sm">Points</Text>
                </View>
              </View>

              <View className="flex-row gap-3">
                <TouchableOpacity
                  onPress={() => setShowInviteModal(true)}
                  className="bg-primary py-3 rounded-xl flex-1"
                >
                  <Text className="text-white text-center font-bold">
                    INVITE FROM CONTACTS
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={handleShareMessage}
                  className="bg-white/20 py-3 px-4 rounded-xl"
                >
                  <Text className="text-white text-center font-bold">↗</Text>
                </TouchableOpacity>
              </View>
              {copied && (
                <View className="bg-green-100 border border-green-400 rounded-lg p-2 mt-3">
                  <Text className="text-green-800 text-center font-medium text-sm">
                    Referral code copied to clipboard!
                  </Text>
                </View>
              )}
            </View>
          </ImageBackground>
          </View>

          {/* Social Links */}
          <View className="bg-white dark:bg-dark-surface rounded-2xl p-4 border border-gray-200 dark:border-dark-border">
            <Text className="font-bold text-2xl text-custom-purple dark:text-gray-50 text-center border-b border-gray-200 dark:border-dark-border pb-3 mb-4">
              LINKS
            </Text>
            <View className="flex-row justify-around">
              <TouchableOpacity
                onPress={() => Linking.openURL("https://whatsapp.com/channel/0029VbB2IgH4inoh6HrLao13")}
                activeOpacity={0.7}
              >
                <Image
                  source={require("../../assets/social/whatsapp.png")}
                  style={{ width: 52, height: 52 }}
                />
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => Linking.openURL("https://www.instagram.com/tez_maths")}
                activeOpacity={0.7}
              >
                <Image
                  source={require("../../assets/social/instagram.png")}
                  style={{ width: 52, height: 52 }}
                />
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => Linking.openURL("https://www.facebook.com/profile.php?id=61575655602905")}
                activeOpacity={0.7}
              >
                <Image
                  source={require("../../assets/social/facebook.png")}
                  style={{ width: 52, height: 52 }}
                />
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => Linking.openURL("https://t.me/tezmathscalculation")}
                activeOpacity={0.7}
              >
                <Image
                  source={require("../../assets/social/telegram.png")}
                  style={{ width: 52, height: 52 }}
                />
              </TouchableOpacity>
            </View>
          </View>

        </View>
      </ScrollView>
      <ContactsInviteModal
        visible={showInviteModal}
        onClose={() => setShowInviteModal(false)}
        referralCode={userData.username}
        shareMessage={buildShareMessage()}
      />
    </View>
  );
}
