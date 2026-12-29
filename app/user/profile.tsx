import { DataManager } from "@/utils/DataManager";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { GoogleSignin } from "@react-native-google-signin/google-signin";
import * as Clipboard from "expo-clipboard";
import { LinearGradient } from "expo-linear-gradient";
import { useFocusEffect, useRouter } from "expo-router";
import { signOut } from "firebase/auth";
import {
  get,
  ref,
  update,
} from "firebase/database";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Linking,
  RefreshControl,
  ScrollView,
  Share,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { BannerAd, BannerAdSize } from "react-native-google-mobile-ads";
import ContactsInviteModal from "../../components/ContactsInviteModal";
import SoundManager from "../../components/soundManager";
import { useTheme } from "../../contexts/ThemeContext";
import { auth, database } from "../../firebase/firebaseConfig";
import { useGuestMode } from "../../utils/GuestModeContext";
import UserListenerService from "../../utils/UserListenerService";
import { useAds } from "../../utils/adContext";
import { BANNER_AD_UNIT_ID } from "../../utils/adService";
import { API_URL } from "../../utils/apiConfig";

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

const WHATSAPP_CHANNEL_ID = "0029VbB2IgH4inoh6HrLao13";

const SOCIAL_LINKS = {
  instagram: "https://www.instagram.com/tez_maths",
  telegram: "https://t.me/tezmathscalculation",
  facebook: "https://www.facebook.com/profile.php?id=61575655602905",
  whatsappApp: `whatsapp://channel/${WHATSAPP_CHANNEL_ID}`,
  whatsappWeb: `https://www.whatsapp.com/channel/${WHATSAPP_CHANNEL_ID}`,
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

const openLink = (url: string) =>
  Linking.openURL(url).catch((error) => console.warn("Could not open link:", error));

// Opens the channel in the WhatsApp app, or on the website when WhatsApp is not installed.
const openWhatsAppChannel = () =>
  Linking.openURL(SOCIAL_LINKS.whatsappApp).catch(() => openLink(SOCIAL_LINKS.whatsappWeb));

// ─── Component ────────────────────────────────────────────────────────────────

export default function ProfileScreen() {
  const currentUserId = auth.currentUser?.uid;
  const router = useRouter();
  const { showAds } = useAds();
  const { isDark } = useTheme();
  const { isGuest } = useGuestMode();

  // ─── State ─────────────────────────────────────────────────────────────────

  const [userData, setUserData] = useState<any>({
    fullName: auth.currentUser?.displayName || "",
    username: "",
    email: auth.currentUser?.email || "",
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

  const fetchUserRank = async (force: boolean = false) => {
    try {
      const now = Date.now();
      const uid = currentUserId || auth.currentUser?.uid;
      if (!uid) return;

      // 1. Fast: If Leaderboard cache is already in memory, use it directly (0 network)
      const cachedLb = DataManager.getLeaderboardData();
      if (Array.isArray(cachedLb) && cachedLb.length > 0) {
        const me = cachedLb.find((u: any) => u.id === uid || u.userId === uid);
        if (me?.rank > 0) {
          setUserRank(me.rank);
          rankCacheRef.current = me.rank;
          return;
        }
      }

      if (!force && rankCacheRef.current && now - lastRankFetchRef.current < RANK_CACHE_DURATION) {
        setUserRank(rankCacheRef.current);
        return;
      }

      // 2. Get user's actual highScore (checks memory, state, or phone storage)
      let myScore = UserListenerService.getInstance().getLastData()?.highScore || userData.highScore || 0;
      if (!myScore) {
        const raw = await AsyncStorage.getItem("userData");
        if (raw) myScore = JSON.parse(raw)?.highScore || 0;
      }

      // 3. Fetch top 10 from API
      const user = auth.currentUser;
      if (!user) return;
      const idToken = await user.getIdToken();
      const res = await fetch(`${API_URL}/api/leaderboard`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!res.ok) return;
      const data = await res.json();

      const top10 = Array.isArray(data.leaderboard) ? data.leaderboard : [];
      const effectiveScore = myScore > 0 ? myScore : (data.currentUser?.highScore || 0);

      // Compare user's score against other players in top 10
      const otherTop10 = top10.filter((u: any) => u.userId !== uid && u.id !== uid);
      const lastTopScore = otherTop10.length > 0 ? (otherTop10[otherTop10.length - 1]?.highScore || 0) : 0;
      let rank = 0;

      // User qualifies for Top 10 only if their score meets/beats the 10th player cutoff
      if (effectiveScore > 0 && (otherTop10.length < 10 || effectiveScore >= lastTopScore)) {
        const betterCount = otherTop10.filter((u: any) => (u.highScore || 0) > effectiveScore).length;
        rank = betterCount < 10 ? betterCount + 1 : (data.currentUser?.rank || 11);
      } else if (data.currentUser?.rank) {
        // Outside Top 10 — accurately displays server-calculated global rank (e.g. #15, #42, etc.)
        rank = data.currentUser.rank;
      }

      if (rank > 0) {
        setUserRank(rank);
        rankCacheRef.current = rank;
        lastRankFetchRef.current = now;
      }

      if (myScore > 0 && myScore > userData.highScore) {
        setUserData((prev) => ({ ...prev, highScore: myScore }));
      }
    } catch (error) {
      console.error("[PROFILE] Failed to fetch user rank:", error);
    }
  };

  // ─── Data Helpers ──────────────────────────────────────────────────────────

  const formatUserData = (data: any) => {
    const referrals = typeof data.referrals === "number" ? data.referrals : 0;
    const totalPoints = typeof data.totalPoints === "number" ? data.totalPoints : 0;

    let avatarValue = 0;
    if (typeof data.avatar === "number") avatarValue = data.avatar;
    else if (typeof data.avatar === "string") avatarValue = parseInt(data.avatar) || 0;
    const avatar = avatarValue >= 0 && avatarValue <= 5 ? avatarValue : 0;

    return {
      fullName: data.fullName || auth.currentUser?.displayName || "Unavailable",
      username: data.username || "Unavailable",
      email: data.email || auth.currentUser?.email || "Unavailable",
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

  // ─── Effects ───────────────────────────────────────────────────────────────

  // Automatically refresh profile and rank when navigating to Profile tab
  useFocusEffect(
    useCallback(() => {
      const cached = UserListenerService.getInstance().getLastData();
      if (cached && (cached.fullName || cached.username)) {
        setUserData(formatUserData(cached));
      }
      if (currentUserId) {
        fetchUserRank(false);
      }
    }, [currentUserId, userData.highScore])
  );

  useEffect(() => {
    const cached = DataManager.getUserData() || UserListenerService.getInstance().getLastData();
    if (cached && (cached.fullName || cached.username)) {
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
      // When highScore updates, automatically recalculate rank without restarting app
      if (typeof data?.highScore === "number" && data.highScore > 0) {
        rankCacheRef.current = null;
        fetchUserRank(true);
      }
    });

    return () => unsubscribe();
  }, [currentUserId]);

  const loadUserData = async () => {
    try {
      setLoading(true);
      const userId = auth.currentUser?.uid;
      if (!userId) { setLoading(false); return; }

      // Use in-memory user cache to avoid duplicate network reads.
      const cached = UserListenerService.getInstance().getLastData();
      if (cached && Object.keys(cached).length > 0) {
        const formattedData = formatUserData(cached);
        setUserData(formattedData);
        await AsyncStorage.setItem("userData", JSON.stringify(formattedData));
        setLoading(false);
        return;
      }

      // Fallback: fetch via centralized UserListenerService (0 duplicate reads)
      const merged = (await UserListenerService.getInstance().getData(userId)) || {};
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
    rankCacheRef.current = null;
    try {
      await loadUserData();
      await fetchUserRank(true);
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
          // Use increment() — eliminates the read-before-write pattern
          const { increment } = await import("firebase/database");
          await update(ref(database, `users/${userId}/stats`), {
            referralsSent: increment(1),
          });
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
          k === `userProgress_cacheTime${userId}` ||
          k.startsWith(`userProgress_globalMaxLevel_${userId}`)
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
          k.startsWith('subscriptionPricingCache') ||
          k.startsWith('userProgress_') ||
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

  // ─── Guest Mode — show registration prompt instead of profile ─────────────

  if (isGuest) {
    return (
      <View className="flex-1 bg-white dark:bg-dark-bg justify-center items-center px-8">
        {/* Gradient header to keep visual consistency */}
        <LinearGradient
          colors={isDark ? ["#F0441F", "#FF6A00"] : ["#F05A2A", "#E04010"]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={{ position: "absolute", top: 0, left: 0, right: 0, overflow: "hidden" }}
        >
          <View className="px-4 py-4">
            <View className="flex-row items-center gap-2">
              <Image
                source={require("../../assets/icons/profile.png")}
                style={{ width: 22, height: 22 }}
                tintColor={isDark ? "#F05A2A" : "#FFFFFF"}
              />
              <Text className={`text-2xl font-black ${isDark ? "text-primary" : "text-white"}`}>
                My Profile
              </Text>
            </View>
          </View>
        </LinearGradient>

        <Text style={{ fontSize: 64 }}>🎓</Text>
        <Text className="text-2xl font-black text-center text-gray-900 dark:text-gray-50 mt-4 mb-3">
          Create Your Account
        </Text>
        <Text className="text-base text-center text-gray-600 dark:text-gray-300 mb-8 leading-6">
          Create your account to track your progress, save scores, and battle friends
        </Text>

        <TouchableOpacity
          onPress={() => router.push("/signup")}
          className="bg-primary rounded-2xl py-4 items-center w-full mb-3"
          activeOpacity={0.85}
        >
          <Text className="text-white font-black text-base tracking-wide">Register Now</Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => router.push("/login")}
          className="border border-primary rounded-2xl py-4 items-center w-full"
          activeOpacity={0.85}
        >
          <Text className="text-primary font-bold text-base">Log In</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // ─── Render ────────────────────────────────────────────────────────────────

  return (
    <View className="flex-1 bg-background dark:bg-dark-bg">

      {/* ── Gradient Header — "My Profile" ─────────────────────────────── */}
      <LinearGradient
        colors={isDark ? ["#F0441F", "#FF6A00"] : ["#FF4B1F", "#FF7A00"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={{ overflow: "hidden", marginHorizontal: 4, marginTop: 12, borderRadius: 17 }}
        className="h-[72px]"
      >
        <View className="flex-1 flex-row items-center px-5">
          <View className="w-[42px] h-[42px] rounded-full bg-white/15 border border-white/30 items-center justify-center mr-3">
            <Image
              source={require("../../assets/icons/profile.png")}
              style={{ width: 20, height: 20 }}
              tintColor="#FFFFFF"
            />
          </View>
          <View>
            <Text className="text-white text-[22px] font-black tracking-tight">My Profile</Text>
            <Text className="text-white/80 text-[11px]">Manage your account and track your progress</Text>
          </View>
        </View>
      </LinearGradient>

      <ScrollView
        className="flex-1 bg-white dark:bg-dark-bg"
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor="#F97316" colors={["#F97316"]} progressBackgroundColor={isDark ? "#111820" : "#ffffff"} />
        }
      >
        <View className="px-4 pt-3 pb-6 flex flex-col gap-3">

          {/* ── Profile Card ─────────────────────────────────────────────── */}
          <View className="bg-white dark:bg-dark-surface border border-border-warm dark:border-dark-border rounded-2xl p-4">
            <View className="flex-row items-center gap-3">
              {/* Avatar with camera overlay */}
              <View style={{ position: "relative" }}>
                <View className="w-20 h-20 rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden border-2 border-[#F4D8CB] dark:border-dark-border">
                  <Image
                    source={getAvatarSource()}
                    style={{ width: "100%", height: "100%" }}
                    resizeMode="cover"
                  />
                </View>
                <TouchableOpacity
                  onPress={handleEditProfile}
                  style={{
                    position: "absolute",
                    bottom: 0,
                    right: 0,
                    backgroundColor: "#F05A2A",
                    borderRadius: 12,
                    width: 24,
                    height: 24,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ color: "white", fontSize: 12 }}>📷</Text>
                </TouchableOpacity>
              </View>

              {/* Name + username + logout */}
              <View className="flex-1">
                <View className="flex-row items-center gap-2">
                  <Text className="text-xl font-black text-text-primary dark:text-dark-text-primary">{userData.fullName}</Text>
                  <TouchableOpacity onPress={handleEditProfile}>
                    <Image
                      source={require("../../assets/icons/edit-profile.png")}
                      style={{ width: 16, height: 16 }}
                      tintColor={isDark ? "#D1D5DB" : "#000"}
                    />
                  </TouchableOpacity>
                </View>
                <Text className="text-gray-600 dark:text-gray-300 text-sm mt-0.5">@{userData.username}</Text>
                <TouchableOpacity
                  onPress={handleLogout}
                  className="bg-primary px-4 py-1.5 rounded-lg mt-2 self-start"
                >
                  <Text className="text-white font-bold text-xs tracking-wide">LOG OUT</Text>
                </TouchableOpacity>
              </View>

              {/* Arrow button */}
              <TouchableOpacity
                onPress={handleEditProfile}
                className="w-9 h-9 rounded-full bg-primary items-center justify-center"
              >
                <Text className="text-white text-base font-bold">›</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* ── Your Stats ───────────────────────────────────────────────── */}
          <View className="border border-border-warm dark:border-dark-border rounded-xl bg-white dark:bg-dark-surface overflow-hidden">
            <View className="flex-row items-center gap-2 px-4 py-3 border-b border-border-warm dark:border-dark-border bg-surface-alt dark:bg-dark-elevated">
              <Text className="text-primary text-lg">📈</Text>
              <Text className="text-xl font-semibold text-text-primary dark:text-dark-text-primary">Your Stats</Text>
            </View>
            <View className="flex-row justify-between p-4">
              {/* High Score */}
              <View className="items-center flex-1">
                <View className="w-12 h-12 rounded-full bg-[#F4F4F5] dark:bg-[#151D27] items-center justify-center mb-2">
                  <Text className="text-xl">⭐</Text>
                </View>
                <Text className="text-2xl font-black text-text-primary dark:text-dark-text-primary">
                  {userData.highScore % 1 !== 0
                    ? Math.round(userData.highScore * 10) / 10
                    : userData.highScore || 0}
                </Text>
                <Text className="text-text-secondary dark:text-dark-text-secondary text-sm">High Score</Text>
              </View>
              {/* Total Points */}
              <View className="items-center flex-1 border-x border-gray-200 dark:border-dark-border">
                <View className="w-12 h-12 rounded-full bg-[#F4F4F5] dark:bg-[#151D27] items-center justify-center mb-2">
                  <Text className="text-xl">🏆</Text>
                </View>
                <Text className="text-2xl font-black text-text-primary dark:text-dark-text-primary">
                  {formatNumber(userData.totalPoints || 0)}
                </Text>
                <Text className="text-text-secondary dark:text-dark-text-secondary text-sm">Total Points</Text>
              </View>
              {/* Ranking */}
              <View className="items-center flex-1">
                <View className="w-12 h-12 rounded-full bg-[#F4F4F5] dark:bg-[#151D27] items-center justify-center mb-2">
                  <Text className="text-xl">🏅</Text>
                </View>
                <Text className="text-2xl font-black text-text-primary dark:text-dark-text-primary">
                  #{userRank > 0 ? userRank : "—"}
                </Text>
                <Text className="text-text-secondary dark:text-dark-text-secondary text-sm">Ranking</Text>
              </View>
            </View>
          </View>

          {/* Banner Ad */}
          {showAds && (
            <View
              style={{
                alignItems: "center",
                height: bannerLoaded ? undefined : 0,
                overflow: "hidden",
                width: "100%",
              }}
            >
              <BannerAd
                unitId={BANNER_AD_UNIT_ID!}
                size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
                requestOptions={{ requestNonPersonalizedAdsOnly: true }}
                onAdLoaded={() => setBannerLoaded(true)}
                onAdFailedToLoad={() => setBannerLoaded(false)}
              />
            </View>
          )}

          {/* ── Refer & Earn ─────────────────────────────────────────────── */}
          <View className="bg-white dark:bg-dark-surface border border-border-warm dark:border-dark-border rounded-2xl p-4">
            {/* Header row */}
            <View className="flex-row items-start justify-between mb-1">
              <View className="flex-row items-center gap-2">
                <Text className="text-xl">🎁</Text>
                <Text className="text-xl font-semibold text-text-primary dark:text-dark-text-primary">Refer & Earn</Text>
              </View>
              <View className="w-8 h-8 bg-primary rounded-full items-center justify-center">
                <Text className="text-white font-black text-base">+</Text>
              </View>
            </View>
            <Text className="text-gray-600 dark:text-gray-300 text-sm mb-3">
              Share TezMaths with your friends & Earn 100 Points on each download!
            </Text>

            {/* Referral Code box */}
            <Text className="text-sm text-text-secondary dark:text-dark-text-secondary mb-1">Your Referral Code</Text>
            <View className="flex-row items-center border border-dashed border-border-warm dark:border-dark-border rounded-xl px-4 py-3 mb-3">
              <Text className="flex-1 text-primary font-black text-lg tracking-widest">
                {userData.username.toUpperCase()}
              </Text>
              <TouchableOpacity
                onPress={handleCopyMessage}
                className="bg-primary px-4 py-1.5 rounded-lg"
              >
                <Text className="text-white font-bold text-sm">COPY</Text>
              </TouchableOpacity>
            </View>

            {copied && (
              <View className="bg-green-50 dark:bg-green-900/20 border border-green-300 dark:border-green-700 rounded-lg px-3 py-2 mb-3">
                <Text className="text-green-700 dark:text-green-400 text-center text-sm font-medium">
                  ✓ Referral code copied!
                </Text>
              </View>
            )}

            {/* Action buttons side by side */}
            <View className="flex-row gap-3 mb-4">
              <TouchableOpacity
                onPress={handleShareMessage}
                className="flex-1 flex-row items-center justify-center gap-2 border border-border-warm dark:border-dark-border rounded-xl py-3 px-2"
              >
                <Image
                  source={require("../../assets/icons/share.png")}
                  style={{ width: 14, height: 14 }}
                  tintColor="#F05A2A"
                />
                <Text className="text-primary font-bold text-xs" numberOfLines={1}>SHARE LINK</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setShowInviteModal(true)}
                className="flex-1 flex-row items-center justify-center gap-1 bg-green-500 rounded-xl py-3 px-2"
              >
                <Text className="text-white text-sm">👤</Text>
                <Text className="text-white font-bold text-xs" numberOfLines={1} adjustsFontSizeToFit>INVITE FROM CONTACTS</Text>
              </TouchableOpacity>
            </View>

            {/* Stats row */}
            <View className="flex-row justify-between pt-3 border-t border-gray-200 dark:border-dark-border">
              <View className="items-center flex-1">
                <Text className="text-xl font-black text-text-primary dark:text-dark-text-primary">
                  {formatNumber(userData.referralsSent)}
                </Text>
                <Text className="text-text-secondary dark:text-dark-text-secondary text-sm">Sent</Text>
              </View>
              <View className="items-center flex-1 border-x border-gray-200 dark:border-dark-border">
                <Text className="text-xl font-black text-text-primary dark:text-dark-text-primary">
                  {formatNumber(userData.referrals)}
                </Text>
                <Text className="text-text-secondary dark:text-dark-text-secondary text-sm">Joined</Text>
              </View>
              <View className="items-center flex-1">
                <Text className="text-xl font-black text-text-primary dark:text-dark-text-primary">
                  {formatNumber(userData.totalPoints)}
                </Text>
                <Text className="text-text-secondary dark:text-dark-text-secondary text-sm">Points</Text>
              </View>
            </View>
          </View>

          {/* ── Connect With Us ───────────────────────────────────────────── */}
          <View className="bg-white dark:bg-dark-surface border border-gray-200 dark:border-dark-border rounded-2xl p-4">
            <Text className="font-semibold text-xl text-text-primary dark:text-dark-text-primary border-b border-gray-200 dark:border-dark-border pb-3 mb-4">
              Connect With Us
            </Text>
            <View className="flex-row justify-around">
              <TouchableOpacity
                onPress={() => openLink(SOCIAL_LINKS.instagram)}
                activeOpacity={0.7}
              >
                <Image source={require("../../assets/social/instagram.png")} style={{ width: 48, height: 48 }} />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => openLink(SOCIAL_LINKS.telegram)}
                activeOpacity={0.7}
              >
                <Image source={require("../../assets/social/telegram.png")} style={{ width: 48, height: 48 }} />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={openWhatsAppChannel}
                activeOpacity={0.7}
              >
                <Image source={require("../../assets/social/whatsapp.png")} style={{ width: 48, height: 48 }} />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => openLink(SOCIAL_LINKS.facebook)}
                activeOpacity={0.7}
              >
                <Image source={require("../../assets/social/facebook.png")} style={{ width: 48, height: 48 }} />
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
