// app/user/learn.tsx
import { FontAwesome } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { get, ref } from "firebase/database";
import AsyncStorage from "@react-native-async-storage/async-storage";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Modal,
  Platform,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { BannerAd, BannerAdSize } from "react-native-google-mobile-ads";
import YoutubePlayer from "react-native-youtube-iframe";
import { auth, database } from "../../firebase/firebaseConfig";
import { useAds } from "../../utils/adContext";
import { adService, BANNER_AD_UNIT_ID } from "../../utils/adService";
import { checkPremiumStatus, getSubscriptionDetails } from "../../utils/subscriptionUtils";
import { useTheme } from "../../contexts/ThemeContext";

// Config
const AD_EVERY_N_VIDEOS = 3;
const AD_EVERY_N_TOPIC_ROWS = 4;

// Types
type TabType = "videos" | "notes";
type VideoListItem = Video | { type: "ad"; id: string };
type TopicRowItem =
  | { type: "topic-row"; id: string; topics: (StudyTopic | null)[] }
  | { type: "ad"; id: string };

interface Video {
  id: string;
  name: string;
  description: string;
  videoId: string;
  timestamp?: number;
  locked?: boolean;
  lockType?: "free" | "ad" | "subscription";
}

interface StudyTopic {
  id: string;
  name: string;
  icon: string;
  order: number;
  enabled: boolean;
  showAnswers: boolean;
  lockType: "free" | "ad" | "subscription";
}

interface StudyContent {
  id: string;
  topicId: string;
  type: "excel" | "video";
  title: string;
  data?: any[][];
  videoId?: string;
  timestamp: number;
}

export default function LearnScreen() {
  const router = useRouter();
  const { showAds } = useAds();
  const { isDark } = useTheme();
  const [activeTab, setActiveTab] = useState<TabType>("notes");

  // Videos State
  const [videos, setVideos] = useState<Video[]>([]);
  const [filteredVideos, setFilteredVideos] = useState<Video[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [videosSectionLocked, setVideosSectionLocked] = useState(false);
  const [userHasPremium, setUserHasPremium] = useState(false);
  const [userHasVideoAccess, setUserHasVideoAccess] = useState(false);
  const [unlockedVideoIds, setUnlockedVideoIds] = useState<Set<string>>(new Set());
  const [adLoadingId, setAdLoadingId] = useState<string | null>(null);

  // Notes State
  const [studyTopics, setStudyTopics] = useState<StudyTopic[]>([]);
  const [selectedTopic, setSelectedTopic] = useState<string | null>(null);
  const [selectedTopicData, setSelectedTopicData] = useState<StudyTopic | null>(null);
  const [studyContents, setStudyContents] = useState<StudyContent[]>([]);
  const [showAnswers, setShowAnswers] = useState<Record<string, boolean>>({});
  const [showAllAnswers, setShowAllAnswers] = useState(false);
  const [loadingStudy, setLoadingStudy] = useState(false);

  // Cache State
  const [videosCache, setVideosCache] = useState<Video[] | null>(null);
  const [lastVideosFetch, setLastVideosFetch] = useState<number>(0);
  const [studyTopicsCache, setStudyTopicsCache] = useState<StudyTopic[] | null>(null);
  const [lastTopicsFetch, setLastTopicsFetch] = useState<number>(0);
  const [studyContentsCache, setStudyContentsCache] = useState<Record<string, StudyContent[]>>({});

  const VIDEO_CACHE_DURATION = 10 * 60 * 1000;
  const TOPICS_CACHE_DURATION = 15 * 60 * 1000;

  // Ad-injected video list
  const videoListWithAds = useMemo<VideoListItem[]>(() => {
    const result: VideoListItem[] = [];
    filteredVideos.forEach((video, index) => {
      result.push(video);
      if ((index + 1) % AD_EVERY_N_VIDEOS === 0) {
        result.push({ type: "ad", id: `ad_after_${index}` });
      }
    });
    return result;
  }, [filteredVideos]);

  // Ad-injected topic rows (2-col grid)
  const topicListWithAds = useMemo<TopicRowItem[]>(() => {
    const result: TopicRowItem[] = [];
    for (let i = 0; i < studyTopics.length; i += 2) {
      const rowIndex = Math.floor(i / 2);
      result.push({
        type: "topic-row",
        id: `row_${rowIndex}`,
        topics: [studyTopics[i], studyTopics[i + 1] || null],
      });
      if ((rowIndex + 1) % AD_EVERY_N_TOPIC_ROWS === 0) {
        result.push({ type: "ad", id: `ad_after_row_${rowIndex}` });
      }
    }
    return result;
  }, [studyTopics]);

  // Effects
  useEffect(() => {
    checkUserPremiumStatus();
    if (activeTab === "videos") {
      if (videos.length === 0) {
        fetchVideosFromFirebase();
      }
      fetchVideosSectionLockStatus();
    } else if (activeTab === "notes") {
      setLoading(false);
      if (studyTopics.length === 0) fetchStudyTopics();
    }
  }, [activeTab]);

  // Auth / Premium
  const checkUserPremiumStatus = async () => {
    try {
      const user = auth.currentUser;
      if (!user) return;
      const isPremium = await checkPremiumStatus(user.uid);
      setUserHasPremium(isPremium);
      if (isPremium) {
        const details = await getSubscriptionDetails(user.uid);
        // Only yearly plan subscribers get video section access
        setUserHasVideoAccess(details?.duration === "yearly");
      } else {
        setUserHasVideoAccess(false);
      }
    } catch (error) {
      console.error("Error checking premium status:", error);
    }
  };

  // Firebase Fetchers
  const fetchVideosFromFirebase = async () => {
    try {
      const now = Date.now();
      if (videosCache && now - lastVideosFetch < VIDEO_CACHE_DURATION) {
        setVideos(videosCache);
        setFilteredVideos(videosCache);
        setLoading(false);
        return;
      }

      // L1: Check AsyncStorage cache (24hr TTL) before hitting Firebase
      const VIDEOS_STORAGE_KEY = "videosListCache";
      const VIDEOS_STORAGE_TIME_KEY = "videosListCacheTime";
      const VIDEOS_STORAGE_TTL = 24 * 60 * 60 * 1000; // 24 hours

      try {
        const cachedVideos = await AsyncStorage.getItem(VIDEOS_STORAGE_KEY);
        const cachedTime = await AsyncStorage.getItem(VIDEOS_STORAGE_TIME_KEY);
        if (cachedVideos && cachedTime) {
          const age = now - parseInt(cachedTime);
          if (age < VIDEOS_STORAGE_TTL) {
            const videoList: Video[] = JSON.parse(cachedVideos);
            setVideos(videoList);
            setFilteredVideos(videoList);
            setVideosCache(videoList);
            setLastVideosFetch(now);
            setLoading(false);
            return;
          }
        }
      } catch { /* cache miss, fetch from Firebase */ }

      // L2: REST API (server-cached, zero Firebase bandwidth)
      setLoading(true);
      const { contentApi } = await import("../../utils/contentApi");
      const videosData = await contentApi.getVideos();
      if (videosData) {
        const videoList: Video[] = Object.keys(videosData).map((key) => ({
          id: key,
          ...videosData[key],
          lockType: videosData[key].lockType || "free",
        }));
        setVideos(videoList);
        setFilteredVideos(videoList);
        setVideosCache(videoList);
        setLastVideosFetch(now);

        // Persist to AsyncStorage for next app launch
        try {
          await AsyncStorage.setItem(VIDEOS_STORAGE_KEY, JSON.stringify(videoList));
          await AsyncStorage.setItem(VIDEOS_STORAGE_TIME_KEY, now.toString());
        } catch { /* non-critical */ }
      } else {
        setVideos([]);
        setFilteredVideos([]);
      }
    } catch (error) {
      console.error("Error fetching videos:", error);
      setVideos([]);
      setFilteredVideos([]);
    } finally {
      setLoading(false);
    }
  };

  const fetchVideosSectionLockStatus = async () => {
    try {
      // Cache indefinitely — this rarely changes, updated on demand
      const LOCK_KEY = "videosSectionLocked_cache";

      const cachedLock = await AsyncStorage.getItem(LOCK_KEY);
      if (cachedLock !== null) {
        setVideosSectionLocked(JSON.parse(cachedLock));
        return;
      }

      const snapshot = await get(ref(database, "videosSectionLocked"));
      if (snapshot.exists()) {
        const val = snapshot.val();
        setVideosSectionLocked(val);
        AsyncStorage.setItem(LOCK_KEY, JSON.stringify(val)).catch(() => {});
      }
    } catch (error) {
      console.error("Error fetching lock status:", error);
    }
  };

  const fetchStudyTopics = async () => {
    try {
      const now = Date.now();
      if (studyTopicsCache && now - lastTopicsFetch < TOPICS_CACHE_DURATION) {
        setStudyTopics(studyTopicsCache);
        return;
      }

      // L1: AsyncStorage persistent cache (indefinite — data rarely changes, updated on demand)
      const TOPICS_STORAGE_KEY = "studyTopics_cache";

      try {
        const cachedTopics = await AsyncStorage.getItem(TOPICS_STORAGE_KEY);
        if (cachedTopics) {
          const topicsList: StudyTopic[] = JSON.parse(cachedTopics);
          if (topicsList.length > 0) {
            setStudyTopics(topicsList);
            setStudyTopicsCache(topicsList);
            setLastTopicsFetch(now);
            return;
          }
        }
      } catch {}

      // L2: Try REST API first (zero Firebase bandwidth)
      try {
        const { contentApi } = await import("../../utils/contentApi");
        const topicsData = await contentApi.getStudyTopics();
        if (topicsData) {
          const topicsList: StudyTopic[] = Object.entries(topicsData)
            .map(([id, t]: [string, any]) => ({
              id,
              name: t.name || "",
              icon: t.icon || "📚",
              order: t.order || 0,
              enabled: t.enabled !== false,
              showAnswers: t.showAnswers !== false,
              lockType: t.lockType || "free",
            }))
            .filter((topic) => topic.enabled)
            .sort((a, b) => a.order - b.order);

          setStudyTopics(topicsList);
          setStudyTopicsCache(topicsList);
          setLastTopicsFetch(now);
          AsyncStorage.setItem(TOPICS_STORAGE_KEY, JSON.stringify(topicsList)).catch(() => {});
          return;
        }
      } catch {}
    } catch (error) {
      console.error("Error fetching study topics:", error);
    }
  };

  const fetchStudyContents = async (topicId: string) => {
    try {
      const cachedContent = studyContentsCache[topicId];
      if (cachedContent) {
        setStudyContents([...cachedContent]);
        return;
      }

      // L1: AsyncStorage persistent cache per topic (indefinite — updated on demand)
      const CONTENT_KEY = `studyContent_${topicId}`;

      try {
        const cachedData = await AsyncStorage.getItem(CONTENT_KEY);
        if (cachedData) {
          const contentsList: StudyContent[] = JSON.parse(cachedData);
          // Validate cached data before using — corrupt/old format can crash renderer
          const isValid = Array.isArray(contentsList) &&
            contentsList.every(c =>
              c && typeof c === 'object' &&
              typeof c.id === 'string' &&
              (!c.data || Array.isArray(c.data))
            );
          if (isValid && contentsList.length > 0) {
            setStudyContents(contentsList);
            setStudyContentsCache((prev) => ({ ...prev, [topicId]: contentsList }));
            return;
          } else {
            // Invalid/old cache — remove it and fetch fresh
            await AsyncStorage.removeItem(CONTENT_KEY);
          }
        }
      } catch {
        // Corrupt cache — remove and continue to fetch
        await AsyncStorage.removeItem(`studyContent_${topicId}`).catch(() => {});
      }

      setLoadingStudy(true);

      // L2: Try REST API first (zero Firebase bandwidth)
      try {
        const { contentApi } = await import("../../utils/contentApi");
        const contentData = await contentApi.getStudyContent(topicId);
        if (contentData && typeof contentData === 'object') {
          const safeParseRow = (row: any): any[] => {
            if (!row) return [];
            if (Array.isArray(row)) return row;
            if (typeof row === 'object') return Object.values(row);
            return [String(row)];
          };

          const safeParseData = (data: any): any[][] | undefined => {
            if (!data) return undefined;
            try {
              if (Array.isArray(data)) {
                return data.map(safeParseRow);
              }
              if (typeof data === 'object') {
                return Object.values(data).map(safeParseRow);
              }
            } catch { }
            return undefined;
          };

          const contentsList: StudyContent[] = Object.entries(contentData)
            .map(([id, c]: [string, any]) => {
              if (!c || typeof c !== 'object') return null;
              return {
                id,
                topicId,
                type: c.type || 'excel',
                title: c.title || '',
                data: safeParseData(c.data),
                videoId: c.videoId,
                timestamp: typeof c.timestamp === 'number' ? c.timestamp : 0,
              };
            })
            .filter(Boolean)
            .sort((a: any, b: any) => a.timestamp - b.timestamp) as StudyContent[];

          setStudyContents(contentsList);
          setStudyContentsCache((prev) => ({ ...prev, [topicId]: contentsList }));
          AsyncStorage.setItem(CONTENT_KEY, JSON.stringify(contentsList)).catch(() => {});
          return;
        }
      } catch (fetchError) {
        console.error("Error fetching study content:", fetchError);
      }

      // If REST API also failed, show empty
      setStudyContents([]);
    } catch (error) {
      console.error("Error fetching study contents:", error);
    } finally {
      setLoadingStudy(false);
    }
  };

  // Handlers
  const handleSearch = useCallback(
    (query: string) => {
      setSearchQuery(query);
      setFilteredVideos(
        query === ""
          ? videos
          : videos.filter((v) => v.name.toLowerCase().includes(query.toLowerCase()))
      );
    },
    [videos]
  );

  // Open topic modal — with ad/subscription gate
  const openTopicModal = (topic: StudyTopic) => {
    // If same or different topic — first reset to null so React unmounts Modal,
    // then on next tick set new topic so Modal remounts fresh (scroll at top).
    setSelectedTopic(null);
    setStudyContents([]);

    setTimeout(() => {
      setSelectedTopic(topic.id);
      setSelectedTopicData(topic);
      setShowAnswers({});
      setShowAllAnswers(topic.showAnswers);

      const cachedContent = studyContentsCache[topic.id];
      if (cachedContent) {
        setStudyContents([...cachedContent]);
      } else {
        fetchStudyContents(topic.id);
      }
    }, 50);
  };

  const handleTopicSelect = (topic: StudyTopic) => {
    // Premium bypasses all locks
    if (userHasPremium || topic.lockType === "free") {
      openTopicModal(topic);
      return;
    }

    if (topic.lockType === "subscription") {
      Alert.alert(
        "Premium Topic 👑",
        `"${topic.name}" requires a premium subscription.`,
        [
          { text: "Cancel", style: "cancel" },
          { text: "Subscribe", onPress: () => router.push("/user/subscription") },
        ]
      );
      return;
    }
    if (topic.lockType === "ad") {
      Alert.alert(
        "Watch Ad to Unlock 📺",
        `Watch a short ad to access "${topic.name}".`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Watch Ad",
            onPress: async () => {
              setAdLoadingId(topic.id);
              try {
                await adService.showRewardedAd({
                  onAdRewarded: () => {
                    setAdLoadingId(null);
                    openTopicModal(topic);
                  },
                  onAdError: () => {
                    setAdLoadingId(null);
                    Alert.alert(
                      "Ad Not Available",
                      "No ad available right now. Please try again later.",
                      [{ text: "OK" }]
                    );
                  },
                  onAdClosed: () => {
                    setAdLoadingId(null);
                  },
                });
              } catch {
                setAdLoadingId(null);
                Alert.alert("Error", "Could not load ad. Please try again.");
              }
            },
          },
        ]
      );
    }
  };

  const handleWatchAdForVideo = async (video: Video) => {
    Alert.alert(
      "Watch Ad to Unlock",
      `Watch a short ad to unlock "${video.name}".`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Watch Ad",
          onPress: async () => {
            setAdLoadingId(video.id);
            try {
              await adService.showRewardedAd({
                onAdRewarded: () => {
                  setAdLoadingId(null);
                  setUnlockedVideoIds((prev) => new Set([...prev, video.id]));
                },
                onAdError: () => {
                  setAdLoadingId(null);
                  Alert.alert(
                    "Ad Not Available",
                    "No ad available right now. Please try again later.",
                    [{ text: "OK" }]
                  );
                },
                onAdClosed: () => {
                  setAdLoadingId(null);
                },
              });
            } catch {
              setAdLoadingId(null);
              Alert.alert("Error", "Could not load ad. Please try again.");
            }
          },
        },
      ]
    );
  };

  const handleCloseModal = () => {
    setSelectedTopic(null);
    setSelectedTopicData(null);
    setStudyContents([]);
    setShowAnswers({});
  };

  const toggleAllAnswers = () => {
    const next = !showAllAnswers;
    setShowAllAnswers(next);
    const newState: Record<string, boolean> = {};
    studyContents.forEach((c) => {
      newState[c.id] = next;
    });
    setShowAnswers(newState);
  };

  const toggleAnswers = (contentId: string) => {
    setShowAnswers((prev) => ({ ...prev, [contentId]: !prev[contentId] }));
  };

  const shouldLockVideos = videosSectionLocked && !userHasVideoAccess;

  // Helpers
  const getVideoLockState = (video: Video): "unlocked" | "ad" | "subscription" => {
    if (userHasVideoAccess) return "unlocked";
    if (unlockedVideoIds.has(video.id)) return "unlocked";
    if (video.lockType === "ad") return "ad";
    // Per-video explicitly locked → always subscription
    if (video.locked === true || video.lockType === "subscription") return "subscription";
    // Global section lock applies UNLESS admin explicitly set video as demo (locked === false)
    if (videosSectionLocked && video.locked !== false) return "subscription";
    return "unlocked";
  };

  // Render: Video player
  const renderVideoContent = (item: Video) => {
    if (Platform.OS === "web" || !item.videoId) {
      return (
        <View className="w-full aspect-video bg-gray-100 dark:bg-dark-surface justify-center items-center rounded-xl border border-gray-200 dark:border-dark-border">
          <FontAwesome name="youtube-play" size={48} color="#FF0000" />
          <Text className="text-red-500 font-medium text-base mt-2">
            {item.videoId ? "Watch on YouTube" : "No video available"}
          </Text>
        </View>
      );
    }
    return (
      <View className="w-full aspect-video overflow-hidden rounded-xl bg-black">
        <YoutubePlayer
          height={220}
          play={false}
          videoId={item.videoId}
          onError={(error) => console.warn("YouTube Player Error:", error)}
        />
      </View>
    );
  };

  // Render: Video card
  const renderVideoItem = ({ item }: { item: Video }) => {
    const lockState = getVideoLockState(item);
    const isLocked = lockState !== "unlocked";
    const isThisLoading = adLoadingId === item.id;

    return (
      <View
        className={`rounded-3xl p-4 mx-4 mb-4 shadow-sm border-2 ${isLocked ? "border-gray-300 dark:border-gray-600 bg-gray-50 dark:bg-dark-surface" : "border-orange-500 bg-white dark:bg-dark-surface"
          }`}
      >
        {/* Title row */}
        <View className="flex-row items-center mb-2">
          <Text
            className={`flex-1 text-xl font-black text-center ${isLocked ? "text-gray-500 dark:text-gray-400" : "text-text-primary dark:text-dark-text-primary"
              }`}
          >
            {item.name}
          </Text>

          {/* Per-video lock badge */}
          {lockState === "ad" && (
            <View className="bg-light-orange px-3 py-1 rounded-full ml-2">
              <Text className="text-xs font-bold text-orange-600">📺 AD</Text>
            </View>
          )}
          {lockState === "subscription" && (
            <View className="bg-purple-100 px-3 py-1 rounded-full ml-2">
              <Text className="text-xs font-bold text-custom-purple">👑 YEARLY</Text>
            </View>
          )}
        </View>

        {item.description && (
          <View
            className={`rounded-2xl p-3 mb-3 border ${isLocked ? "bg-gray-100 dark:bg-dark-bg border-gray-200 dark:border-dark-border" : "bg-light-orange dark:bg-dark-bg border-orange-200 dark:border-dark-border"
              }`}
          >
            <Text className="text-gray-700 dark:text-gray-300 text-sm leading-5">{item.description}</Text>
          </View>
        )}

        <View className="w-full aspect-video rounded-xl overflow-hidden" style={{ position: 'relative' }}>

          {/* Always render the actual player / thumbnail */}
          {renderVideoContent(item)}

          {/* Overlay only when locked */}
          {isLocked && (
            <View
              style={{
                position: 'absolute',
                top: 0, left: 0, right: 0, bottom: 0,
                backgroundColor: 'rgba(0,0,0,0.55)',
                borderRadius: 12,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {isThisLoading ? (
                <ActivityIndicator size="large" color="#F97316" />
              ) : (
                <View style={{ alignItems: 'center', paddingHorizontal: 24 }}>
                  <FontAwesome name="lock" size={40} color="#FFFFFF" />
                  <Text style={{ color: '#FFFFFF', fontWeight: '600', fontSize: 15, marginTop: 10, textAlign: 'center' }}>
                    {lockState === 'ad'
                      ? 'Watch a short ad to unlock'
                      : userHasPremium
                        ? 'Videos are included with the Yearly plan'
                        : 'This video is available on the Yearly Premium plan'}
                  </Text>
                  {lockState === 'ad' ? (
                    <TouchableOpacity
                      onPress={() => handleWatchAdForVideo(item)}
                      style={{
                        backgroundColor: '#F97316',
                        borderRadius: 12,
                        paddingHorizontal: 24,
                        paddingVertical: 12,
                        marginTop: 14,
                        flexDirection: 'row',
                        alignItems: 'center',
                      }}
                    >
                      <FontAwesome name="play-circle" size={16} color="white" />
                      <Text style={{ color: 'white', fontWeight: 'bold', marginLeft: 8 }}>Watch Ad</Text>
                    </TouchableOpacity>
                  ) : (
                    <TouchableOpacity
                      onPress={() => router.push('/user/subscription')}
                      style={{
                        backgroundColor: '#7C3AED',
                        borderRadius: 12,
                        paddingHorizontal: 24,
                        paddingVertical: 12,
                        marginTop: 14,
                      }}
                    >
                      <Text style={{ color: 'white', fontWeight: 'bold' }}>
                        {userHasPremium ? 'Upgrade to Yearly' : 'Get Yearly Plan'}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
              )}
            </View>
          )}
        </View>
      </View>
    );
  };

  // Render: Video list item (video or banner ad)
  const renderVideoListItem = ({ item }: { item: VideoListItem }) => {
    if ("type" in item && item.type === "ad") {
      if (!showAds) return null;
      return (
        <View style={{ alignItems: "center", overflow: "hidden", width: "100%" }} className="py-2 mx-4 mb-4">
          <BannerAd
            unitId={BANNER_AD_UNIT_ID!}
            size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
            requestOptions={{ requestNonPersonalizedAdsOnly: true }}
          />
        </View>
      );
    }
    return renderVideoItem({ item: item as Video });
  };

  const renderTopicCard = (topic: StudyTopic | null) => {
    if (!topic) return <View style={{ flex: 1, margin: 8 }} />;

    const isLocked =
      (topic.lockType === "ad" || topic.lockType === "subscription") && !userHasPremium;
    const isThisLoading = adLoadingId === topic.id;

    return (
      <TouchableOpacity
        key={topic.id}
        onPress={() => handleTopicSelect(topic)}
        activeOpacity={0.85}
        disabled={isThisLoading}
        style={{ flex: 1, margin: 8 }}
        className="bg-white dark:bg-dark-surface rounded-3xl overflow-hidden shadow-sm"
      >
        <View className="relative" style={{ height: 120 }}>

          {/* Decorative circle — top right, partially clipped by overflow:hidden */}
          <View
            className={`absolute rounded-full ${isLocked ? "bg-gray-100" : "bg-light-orange"}`}
            style={{ width: 120, height: 120, top: -28, right: -40 }}
          />

          {/* Icon block — top left */}
          <View
            className={`absolute rounded-full items-center justify-center ${isLocked ? "bg-gray-300" : "bg-primary"
              }`}
            style={{ width: 46, height: 46, top: 18, left: 18 }}
          >
            {isThisLoading ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : isLocked ? (
              <FontAwesome name="lock" size={18} color="#fff" />
            ) : (
              <Text style={{ fontSize: 22, lineHeight: 28, color: '#fff', fontWeight: '600' }}>{topic.icon}</Text>
            )}

          </View>
        </View>

        {/* ── Label zone ── */}
        <View className="px-4 pb-4 pt-1">
          <Text
            className={`text-base font-extrabold leading-snug ${isLocked ? "text-gray-400" : "text-gray-900 dark:text-gray-50"
              }`}
            numberOfLines={2}
          >
            {topic.name}
          </Text>

          <View className="flex-row items-center mt-1 gap-1">
            <Text
              className={`text-sm font-semibold ${isLocked
                ? topic.lockType === "subscription"
                  ? "text-purple-400"
                  : "text-primary opacity-50"
                : "text-gray-400"
                }`}
            >
              {isLocked
                ? topic.lockType === "subscription"
                  ? "👑 Premium"
                  : "📺 Watch Ad"
                : "Start"}
            </Text>

            {!isLocked && (
              <Text className="text-primary text-sm font-bold">→</Text>
            )}
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  // Render: Topic row (2 cols) or banner ad
  const renderTopicRow = ({ item }: { item: TopicRowItem }) => {
    if (item.type === "ad") {
      if (!showAds) return null;
      return (
        <View style={{ alignItems: "center", overflow: "hidden", width: "100%" }} className="py-3 px-2 mb-2">
          <BannerAd
            unitId={BANNER_AD_UNIT_ID!}
            size={BannerAdSize.ANCHORED_ADAPTIVE_BANNER}
            requestOptions={{ requestNonPersonalizedAdsOnly: true }}
          />
        </View>
      );
    }
    return (
      <View className="flex-row px-2">
        {renderTopicCard(item.topics[0])}
        {renderTopicCard(item.topics[1])}
      </View>
    );
  };

  // Render: Study content item (inside modal)
  const renderStudyContentItem = ({ item }: { item: StudyContent }) => {
    if (item.type === "video" && item.videoId) {
      return (
        <View className="bg-white dark:bg-dark-surface rounded-2xl p-4 mx-4 mb-4 shadow-sm border border-gray-100 dark:border-dark-border">
          <Text className="text-lg font-bold text-gray-800 dark:text-gray-50 mb-2">{item.title}</Text>
          <View className="w-full aspect-video overflow-hidden rounded-xl bg-black">
            <YoutubePlayer
              height={220}
              play={false}
              videoId={item.videoId}
              onError={(error) => console.warn("YouTube Player Error:", error)}
            />
          </View>
        </View>
      );
    }

    if (item.type === "excel" && item.data) {
      const isAnswerVisible = showAnswers[item.id] ?? showAllAnswers;
      const tableData = item.data;
      return (
        <View className="bg-white dark:bg-dark-surface rounded-2xl p-4 mx-4 mb-4 shadow-sm border border-gray-100 dark:border-dark-border">
          <Text className="text-lg font-bold text-gray-800 dark:text-gray-50 mb-3">{item.title}</Text>
          <View style={{ borderWidth: 1, borderColor: isDark ? '#374151' : '#D1D5DB', borderRadius: 8, overflow: 'hidden' }}>
            {tableData.map((row, rowIndex) => {
              // Guard: skip malformed rows
              if (!Array.isArray(row)) return null;
              return (
              <View key={rowIndex} style={{ flexDirection: "row" }}>
                {row.map((cell, cellIndex) => {
                  const isAnswer = cellIndex === 1;
                  const shouldHide = isAnswer && !isAnswerVisible;
                  return (
                    <View
                      key={cellIndex}
                      style={{
                        flex: cellIndex === 0 ? 3 : 2,
                        paddingHorizontal: 12,
                        paddingVertical: 10,
                        backgroundColor: rowIndex === 0
                          ? (isDark ? "#151D27" : "#FFF3E8")
                          : (isDark ? "#111820" : "#FFFFFF"),
                        borderRightWidth: cellIndex < row.length - 1 ? 1 : 0,
                        borderBottomWidth: rowIndex < tableData.length - 1 ? 1 : 0,
                        borderColor: isDark ? "#374151" : "#D1D5DB",
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 14,
                          fontWeight: rowIndex === 0 ? "700" : cellIndex === 0 ? "500" : "400",
                          color:
                            rowIndex === 0
                              ? (isDark ? "#F9FAFB" : "#92400E")
                              : cellIndex === 0
                                ? (isDark ? "#F9FAFB" : "#000000")
                                : (isDark ? "#D1D5DB" : "#4B5563"),
                        }}
                      >
                        {shouldHide ? "•••" : String(cell ?? "")}
                      </Text>
                    </View>
                  );
                })}
              </View>
              );
            })}
          </View>
        </View>
      );
    }

    return null;
  };

  // Empty states
  const renderEmptyVideos = () => (
    <View className="flex-1 justify-center items-center px-8 py-16">
      <FontAwesome name="video-camera" size={64} color="#9CA3AF" />
      <Text className="text-gray-600 dark:text-gray-300 text-lg font-semibold mt-4 text-center">
        No videos found
      </Text>
      <Text className="text-gray-400 text-sm text-center mt-2">
        {searchQuery
          ? "Try adjusting your search terms"
          : "No videos available at the moment"}
      </Text>
    </View>
  );

  const renderEmptyStudy = () => (
    <View className="flex-1 justify-center items-center px-8 py-16">
      <FontAwesome name="book" size={64} color="#9CA3AF" />
      <Text className="text-gray-600 dark:text-gray-300 text-lg font-semibold mt-4 text-center">
        No study materials yet
      </Text>
      <Text className="text-gray-400 text-sm text-center mt-2">
        Content for this topic will appear here when added
      </Text>
    </View>
  );

  // Loading
  if (loading) {
    return (
      <View className="flex-1 justify-center items-center bg-white dark:bg-dark-bg">
        <ActivityIndicator size="large" color="#F05A2A" />

      </View>
    );
  }

  // Render
  return (
    <View className="flex-1 bg-background dark:bg-dark-bg">

      {/* Header */}
      <LinearGradient
        colors={isDark ? ["#F0441F", "#FF6A00"] : ["#FF4B1F", "#FF7A00"]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0 }}
        style={{ marginHorizontal: 4, marginTop: 12, borderRadius: 17, overflow: "hidden" }}
        className="h-[72px]"
      >
        <View className="flex-1 flex-row items-center justify-center px-5">
          <View className="w-[42px] h-[42px] rounded-full bg-white/15 border border-white/30 items-center justify-center mr-3">
            <Image
              source={require("../../assets/icons/learn.png")}
              style={{ width: 20, height: 20 }}
              tintColor="#FFFFFF"
            />
          </View>
          <Text className="text-white text-[22px] font-black tracking-tight">Learning</Text>
          {userHasPremium && (
            <View className="bg-yellow-500 px-2 py-1 rounded-full ml-2">
              <Text className="text-white text-[10px] font-bold">
                {userHasVideoAccess ? "YEARLY" : "MONTHLY"}
              </Text>
            </View>
          )}
        </View>
      </LinearGradient>

      {/* Tab Switcher */}
      <View className="flex-row px-4 py-4 gap-3">
        <TouchableOpacity
          className={`flex-1 py-3 px-5 rounded-3xl items-center ${activeTab === "videos" ? "bg-orange-500" : "bg-light-orange dark:bg-dark-surface"
            }`}
          onPress={() => setActiveTab("videos")}
        >
          <Text
            className={`text-base font-bold ${activeTab === "videos" ? "text-white" : "text-orange-500"
              }`}
          >
            Videos
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          className={`flex-1 py-3 px-5 rounded-3xl items-center ${activeTab === "notes" ? "bg-orange-500" : "bg-light-orange dark:bg-dark-surface"
            }`}
          onPress={() => setActiveTab("notes")}
        >
          <Text
            className={`text-base font-bold ${activeTab === "notes" ? "text-white" : "text-orange-500"
              }`}
          >
            Notes
          </Text>
        </TouchableOpacity>
      </View>

      {/* Videos Tab */}
      {activeTab === "videos" && (
        <>
          {shouldLockVideos && (
            <View className="mx-4 mb-3 bg-orange-50 dark:bg-dark-surface border border-orange-300 dark:border-orange-500 rounded-2xl p-4 flex-row items-center gap-3">
              <FontAwesome name="lock" size={18} color="#F97316" />
              <View className="flex-1">
                <Text className="text-orange-700 dark:text-orange-300 font-bold text-sm">Yearly Plan Required for Full Video Access</Text>
                <Text className="text-orange-600 dark:text-orange-400 text-xs mt-0.5">
                  Some videos are free to watch. Full video access is included with the Yearly Premium plan only.
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => router.push("/user/subscription")}
                className="bg-orange-500 px-3 py-2 rounded-xl"
              >
                <Text className="text-white text-xs font-bold">Subscribe</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Search Bar */}
          <View className="mb-4 mx-4">
            <View className="relative">
              <FontAwesome
                name="search"
                size={18}
                color={isDark ? "#9CA3AF" : "#9CA3AF"}
                style={{ position: "absolute", left: 16, top: 14, zIndex: 1 }}
              />
              <TextInput
                className="bg-white dark:bg-dark-surface text-black dark:text-gray-50 py-3 pl-12 pr-4 rounded-xl text-base border border-gray-200 dark:border-dark-border"
                placeholder="Search videos by name"
                placeholderTextColor={isDark ? "#9CA3AF" : "#6B7280"}
                value={searchQuery}
                onChangeText={handleSearch}
              />
            </View>
          </View>

          {/* Video List */}
          <FlatList
            data={videoListWithAds}
            keyExtractor={(item) => item.id}
            renderItem={renderVideoListItem}
            ListEmptyComponent={renderEmptyVideos}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{
              paddingBottom: 20,
              flexGrow: filteredVideos.length === 0 ? 1 : undefined,
            }}
          />
        </>
      )}

      {/* Notes Tab */}
      {activeTab === "notes" &&
        (studyTopics.length === 0 ? (
          <View className="flex-1 justify-center items-center px-8 py-16">
            <FontAwesome name="book" size={64} color="#9CA3AF" />
            <Text className="text-gray-500 dark:text-gray-400 text-lg font-semibold mt-4 text-center">
              No topics available yet.
            </Text>
            <Text className="text-gray-400 text-sm text-center mt-2">Check back later!</Text>
          </View>
        ) : (
          <FlatList
            data={topicListWithAds}
            keyExtractor={(item) => item.id}
            renderItem={renderTopicRow}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={{
              paddingHorizontal: 8,
              paddingBottom: 40,
              paddingTop: 4,
            }}
            ListHeaderComponent={
              <View className="items-center mb-8 px-4">
                <View style={{ flexDirection: 'row', alignItems: 'center', width: '100%' }}>
                  <View style={{ flex: 1, height: 2, backgroundColor: "#FF5A1F" }} />
                  <Text className="text-white bg-primary rounded-full px-5 py-2 text-lg font-bold text-center mx-3">
                    Choose Topic
                  </Text>
                  <View style={{ flex: 1, height: 2, backgroundColor: "#FF5A1F" }} />
                </View>
              </View>
            }
          />
        ))}

      {/* Notes Full-Screen Modal — rendered only when a topic is selected.
          Conditional rendering (not visible prop) guarantees full unmount on close,
          so FlatList scroll position resets completely on every open. */}
      {selectedTopic !== null && (
        <Modal
          visible={true}
          animationType="slide"
          presentationStyle="fullScreen"
          onRequestClose={handleCloseModal}
        >
          <View className="flex-1 bg-background dark:bg-dark-bg" style={{ paddingTop: Platform.OS === "ios" ? 50 : 28 }}>

            {/* Modal Header */}
            <LinearGradient
              colors={isDark ? ["#F0441F", "#FF6A00"] : ["#FF4B1F", "#FF7A00"]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={{ overflow: "hidden", marginHorizontal: 4, marginTop: 4, borderRadius: 17, height: 72 }}
            >
              <View className="px-4 flex-1 flex-row items-center">
                <TouchableOpacity
                  onPress={handleCloseModal}
                  className="w-10 h-10 items-center justify-center rounded-full bg-white/20"
                >
                  <FontAwesome name="arrow-left" size={18} color="white" />
                </TouchableOpacity>

                <View className="flex-1 mx-3">
                  <Text
                    className="text-white text-xl font-black tracking-tight text-center"
                    numberOfLines={1}
                  >
                    {selectedTopicData?.icon}{"  "}{selectedTopicData?.name}
                  </Text>
                </View>

                {selectedTopicData ? (
                  <TouchableOpacity
                    onPress={toggleAllAnswers}
                    className="w-10 h-10 items-center justify-center rounded-full bg-white/20"
                  >
                    <FontAwesome
                      name={showAllAnswers ? "eye" : "eye-slash"}
                      size={18}
                      style={{ color: '#FFFFFF' }}
                    />
                  </TouchableOpacity>
                ) : (
                  <View style={{ width: 40 }} />
                )}
              </View>
            </LinearGradient>

            {/* Modal Content */}
            {loadingStudy ? (
              <View className="flex-1 justify-center items-center">
                <ActivityIndicator size="large" color="#F05A2A" />
                <Text className="text-gray-500 dark:text-gray-400 mt-3 text-base">Opening study materials...</Text>
              </View>
            ) : studyContents.length === 0 ? (
              renderEmptyStudy()
            ) : (
              <FlatList
                data={studyContents}
                keyExtractor={(item) => item.id}
                renderItem={({ item }) => renderStudyContentItem({ item })}
                contentContainerStyle={{ paddingTop: 16, paddingBottom: 48 }}
                showsVerticalScrollIndicator={false}
                initialNumToRender={5}
                maxToRenderPerBatch={5}
                windowSize={3}
                removeClippedSubviews={true}
              />
            )}
          </View>
        </Modal>
      )}
    </View>
  );
}
