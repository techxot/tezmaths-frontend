import { get, ref, update } from "firebase/database";
import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  ScrollView,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { database } from "../../firebase/firebaseConfig";
import { useTheme } from "../../contexts/ThemeContext";

type TabType = "ads" | "pricing" | "features";

interface AdSettings {
  scorecard: boolean;
  gameOver: boolean;
  skips: boolean;
  watchToContinue: boolean;
  revivesPerSession: number;
}

interface PricingPlan {
  id: string;
  label: string;
  price: number;
  duration: string;
  discount: number;
  enabled: boolean;
  benefits: string[];
  razorpayPlanId?: string;
}

interface FeatureLock {
  id: string;
  name: string;
  lockType: "free" | "ad-watch" | "subscription" | "limit";
  freeLimit?: number;
  description: string;
}

const DEFAULT_AD_SETTINGS: AdSettings = {
  scorecard: true,
  gameOver: true,
  skips: true,
  watchToContinue: true,
  revivesPerSession: 1,
};

const DEFAULT_PRICING: PricingPlan[] = [
  { id: "monthly", label: "Monthly", price: 49, duration: "monthly", discount: 0, enabled: true, benefits: [] },
  { id: "yearly", label: "Yearly", price: 299, duration: "yearly", discount: 49, enabled: true, benefits: [] },
];

const DEFAULT_FEATURE_LOCKS: FeatureLock[] = [
  { id: "battle", name: "Random Battle", lockType: "limit", freeLimit: 3, description: "3 battles per day free, unlimited with subscription" },
];

export default function AdsSubscriptionManagement() {
  const { isDark } = useTheme();
  const [activeTab, setActiveTab] = useState<TabType>("ads");
  const [loading, setLoading] = useState(true);

  // Ad Settings
  const [adSettings, setAdSettings] = useState<AdSettings>(DEFAULT_AD_SETTINGS);

  // Pricing Plans
  const [pricingPlans, setPricingPlans] = useState<PricingPlan[]>(DEFAULT_PRICING);
  const [showPricingModal, setShowPricingModal] = useState(false);
  const [editingPricing, setEditingPricing] = useState<PricingPlan | null>(null);

  const [pricingLabel, setPricingLabel] = useState("");
  const [pricingDuration, setPricingDuration] = useState("");
  const [pricingPrice, setPricingPrice] = useState("");
  const [pricingDiscount, setPricingDiscount] = useState("");
  const [pricingEnabled, setPricingEnabled] = useState(true);
  const [pricingBenefits, setPricingBenefits] = useState("");
  const [pricingRazorpayPlanId, setPricingRazorpayPlanId] = useState("");

  // Feature Locks
  const [featureLocks, setFeatureLocks] = useState<FeatureLock[]>(DEFAULT_FEATURE_LOCKS);
  const [showFeatureModal, setShowFeatureModal] = useState(false);
  const [editingFeature, setEditingFeature] = useState<FeatureLock | null>(null);
  const [featureName, setFeatureName] = useState("");
  const [featureLockType, setFeatureLockType] = useState<"free" | "ad-watch" | "subscription" | "limit">("free");
  const [featureFreeLimit, setFeatureFreeLimit] = useState("");
  const [featureDescription, setFeatureDescription] = useState("");

  useEffect(() => {
    loadSettings();
  }, []);

  const loadSettings = async () => {
    try {
      setLoading(true);

      const AsyncStorageModule = await import("@react-native-async-storage/async-storage");
      const Storage = AsyncStorageModule.default;
      const CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hours
      const now = Date.now();

      const cachedRead = async (path: string, cacheKey: string) => {
        try {
          const cached = await Storage.getItem(cacheKey);
          const cachedTime = await Storage.getItem(`${cacheKey}_time`);
          if (cached && cachedTime && now - parseInt(cachedTime) < CACHE_TTL) {
            return JSON.parse(cached);
          }
        } catch { /* cache miss */ }
        const snapshot = await get(ref(database, path));
        if (snapshot.exists()) {
          const data = snapshot.val();
          try {
            await Storage.setItem(cacheKey, JSON.stringify(data));
            await Storage.setItem(`${cacheKey}_time`, now.toString());
          } catch { /* non-critical */ }
          return data;
        }
        return null;
      };

      const adData = await cachedRead("adSettings", "admin_adSettings_cache");
      if (adData) setAdSettings(adData);

      const pricingData = await cachedRead("subscriptionPricing", "admin_pricing_cache");
      if (pricingData) {
        const list: PricingPlan[] = Object.entries(pricingData).map(([id, p]: [string, any]) => ({
          id,
          label: p.label || id,
          price: p.price ?? 0,
          duration: p.duration || id,
          discount: p.discount || 0,
          enabled: p.enabled !== false,
          benefits: Array.isArray(p.benefits) ? p.benefits : [],
          razorpayPlanId: p.razorpayPlanId || "",
        }));
        setPricingPlans(list);
      }

      const locksData = await cachedRead("featureLocks", "admin_featureLocks_cache");
      if (locksData) {
        const locksList: FeatureLock[] = Object.entries(locksData)
          .filter(([id]) => id !== "practice-timer" && id !== "videos")
          .map(([id, f]: [string, any]) => ({
            id,
            name: f.name,
            lockType: f.lockType,
            freeLimit: f.freeLimit,
            description: f.description,
          }));
        setFeatureLocks(locksList);
      }
    } catch (error) {
      console.error("Error loading settings:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleToggleAd = async (key: keyof AdSettings) => {
    try {
      const newSettings = { ...adSettings, [key]: !adSettings[key] };
      setAdSettings(newSettings);
      const adSettingsRef = ref(database, "adSettings");
      await update(adSettingsRef, newSettings);
      Alert.alert("Success", "Ad settings updated");
      // Invalidate appConfig cache
      const { contentApi } = await import("../../utils/contentApi");
      contentApi.invalidate("appConfig").catch(() => {});
    } catch (error) {
      Alert.alert("Error", "Failed to update ad settings");
    }
  };

  const handleUpdateRevives = async (value: string) => {
    try {
      const revives = parseInt(value) || 1;
      const newSettings = { ...adSettings, revivesPerSession: revives };
      setAdSettings(newSettings);
      const adSettingsRef = ref(database, "adSettings");
      await update(adSettingsRef, newSettings);
    } catch (error) {
      console.error("Error updating revives:", error);
    }
  };

  const handleAddPricing = () => {
    setEditingPricing(null);
    setPricingLabel("");
    setPricingDuration("");
    setPricingPrice("");
    setPricingDiscount("");
    setPricingEnabled(true);
    setPricingBenefits("");
    setPricingRazorpayPlanId("");
    setShowPricingModal(true);
  };

  const handleEditPricing = (plan: PricingPlan) => {
    setEditingPricing(plan);
    setPricingLabel(plan.label);
    setPricingDuration(plan.duration);
    setPricingPrice(plan.price != null ? String(plan.price) : "");
    setPricingDiscount(plan.discount != null ? String(plan.discount) : "0");
    setPricingEnabled(plan.enabled);
    setPricingBenefits((plan.benefits ?? []).join("\n"));
    setPricingRazorpayPlanId(plan.razorpayPlanId || "");
    setShowPricingModal(true);
  };

  const handleSavePricing = async () => {
    try {
      if (!pricingLabel || !pricingDuration || !pricingPrice) {
        Alert.alert("Error", "Label, Duration and Price are required");
        return;
      }

      const planId = editingPricing
        ? editingPricing.id
        : pricingDuration.toLowerCase().replace(/[^a-z0-9]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");

      const priceNum = parseFloat(pricingPrice);
      const discountNum = parseFloat(pricingDiscount) || 0;

      if (isNaN(priceNum) || priceNum < 0) {
        Alert.alert("Error", "Please enter a valid price");
        return;
      }

      const planData = {
        label: pricingLabel,
        duration: pricingDuration.toLowerCase().replace(/[^a-z0-9]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, ""),
        price: priceNum,
        discount: isNaN(discountNum) ? 0 : discountNum,
        enabled: pricingEnabled,
        razorpayPlanId: pricingRazorpayPlanId.trim() || null,
        benefits: pricingBenefits
          .split("\n")
          .map((b) => b.trim())
          .filter((b) => b.length > 0),
      };

      const planRef = ref(database, `subscriptionPricing/${planId}`);
      await update(planRef, planData);

      setShowPricingModal(false);
      await loadSettings();
      Alert.alert("Success", "Pricing saved successfully");
      // Invalidate appConfig cache
      const { contentApi } = await import("../../utils/contentApi");
      contentApi.invalidate("appConfig").catch(() => {});
    } catch (error) {
      console.error("Error saving pricing:", error);
      Alert.alert("Error", "Failed to save pricing");
    }
  };

  const handleAddFeature = () => {
    setEditingFeature(null);
    setFeatureName("");
    setFeatureLockType("free");
    setFeatureFreeLimit("");
    setFeatureDescription("");
    setShowFeatureModal(true);
  };

  const handleEditFeature = (feature: FeatureLock) => {
    setEditingFeature(feature);
    setFeatureName(feature.name);
    setFeatureLockType(feature.lockType);
    setFeatureFreeLimit(feature.freeLimit?.toString() ?? "");
    setFeatureDescription(feature.description);
    setShowFeatureModal(true);
  };

  const handleSaveFeature = async () => {
    try {
      if (!featureName || !featureDescription) {
        Alert.alert("Error", "Please fill all fields");
        return;
      }

      const featureId = editingFeature
        ? editingFeature.id
        : featureName.toLowerCase().replace(/[^a-z0-9]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");

      const featureData: any = {
        name: featureName,
        lockType: featureLockType,
        description: featureDescription,
        freeLimit: featureLockType === "limit" && featureFreeLimit ? parseInt(featureFreeLimit) : null,
      };

      const featureRef = ref(database, `featureLocks/${featureId}`);
      await update(featureRef, featureData);

      setShowFeatureModal(false);
      await loadSettings();
      Alert.alert("Success", "Feature lock saved successfully");
    } catch (error) {
      console.error("Error saving feature:", error);
      Alert.alert("Error", "Failed to save feature lock");
    }
  };

  if (loading) {
    return (
      <View className="flex-1 justify-center items-center bg-custom-gray dark:bg-dark-bg">
        <ActivityIndicator size="large" color="#F97316" />
      </View>
    );
  }

  return (
    <View className="flex-1 bg-custom-gray dark:bg-dark-bg">
      {/* Header */}
      <View className="p-6 bg-white dark:bg-dark-surface border-b border-gray-200 dark:border-dark-border">
        <Text className="text-3xl font-bold text-black dark:text-gray-50 text-center mb-2">
          Ads & Subscription
        </Text>
        <Text className="text-gray-600 dark:text-gray-300 text-center">
          Manage monetization and premium features
        </Text>
      </View>

      {/* Tab Buttons */}
      <View className="flex-row bg-white dark:bg-dark-surface border-b border-gray-200 dark:border-dark-border">
        <TouchableOpacity
          className={`flex-1 py-4 ${activeTab === "ads" ? "border-b-2 border-primary" : ""}`}
          onPress={() => setActiveTab("ads")}
        >
          <Text className={`text-center font-semibold ${activeTab === "ads" ? "text-primary" : "text-gray-600 dark:text-gray-300"}`}>
            Ads
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          className={`flex-1 py-4 ${activeTab === "pricing" ? "border-b-2 border-primary" : ""}`}
          onPress={() => setActiveTab("pricing")}
        >
          <Text className={`text-center font-semibold ${activeTab === "pricing" ? "text-primary" : "text-gray-600 dark:text-gray-300"}`}>
            Pricing
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          className={`flex-1 py-4 ${activeTab === "features" ? "border-b-2 border-primary" : ""}`}
          onPress={() => setActiveTab("features")}
        >
          <Text className={`text-center font-semibold ${activeTab === "features" ? "text-primary" : "text-gray-600 dark:text-gray-300"}`}>
            Features
          </Text>
        </TouchableOpacity>
      </View>

      {/* ADS TAB */}
      {activeTab === "ads" && (
        <ScrollView className="flex-1 p-4">
          <View className="bg-white dark:bg-dark-surface rounded-xl p-4 mb-4">
            <Text className="text-xl font-bold mb-4 text-gray-900 dark:text-gray-50">Ad Placements</Text>
            <View className="space-y-3">
              <View className="flex-row items-center justify-between py-3 border-b border-gray-100">
                <View className="flex-1">
                  <Text className="font-semibold text-gray-700 dark:text-gray-200">Scorecard Ads</Text>
                  <Text className="text-xs text-gray-500 dark:text-gray-400 dark:text-gray-400">Show ads on scorecard screen</Text>
                </View>
                <Switch value={adSettings.scorecard} onValueChange={() => handleToggleAd("scorecard")} />
              </View>
              <View className="flex-row items-center justify-between py-3 border-b border-gray-100">
                <View className="flex-1">
                  <Text className="font-semibold text-gray-700 dark:text-gray-200">Game Over Ads</Text>
                  <Text className="text-xs text-gray-500 dark:text-gray-400 dark:text-gray-400">Show ads on game over screen</Text>
                </View>
                <Switch value={adSettings.gameOver} onValueChange={() => handleToggleAd("gameOver")} />
              </View>
              <View className="flex-row items-center justify-between py-3 border-b border-gray-100">
                <View className="flex-1">
                  <Text className="font-semibold text-gray-700 dark:text-gray-200">Skip Ads</Text>
                  <Text className="text-xs text-gray-500 dark:text-gray-400 dark:text-gray-400">Show ads when skipping questions</Text>
                </View>
                <Switch value={adSettings.skips} onValueChange={() => handleToggleAd("skips")} />
              </View>
              <View className="flex-row items-center justify-between py-3 border-b border-gray-100">
                <View className="flex-1">
                  <Text className="font-semibold text-gray-700 dark:text-gray-200">Watch Ad to Continue</Text>
                  <Text className="text-xs text-gray-500 dark:text-gray-400 dark:text-gray-400">Enable ad-watching for extra lives</Text>
                </View>
                <Switch value={adSettings.watchToContinue} onValueChange={() => handleToggleAd("watchToContinue")} />
              </View>
              <View className="py-3">
                <Text className="font-semibold text-gray-700 dark:text-gray-200 mb-2">Revives per Session</Text>
                <Text className="text-xs text-gray-500 dark:text-gray-400 mb-3">How many times users can watch ads to continue</Text>
                <TextInput
                  placeholderTextColor="#6B7280"
                  className="bg-gray-100 dark:bg-gray-700 p-3 rounded-xl"
                  style={{ color: isDark ? "#F9FAFB" : "#000000" }}
                  placeholder="1"
                  value={adSettings.revivesPerSession.toString()}
                  onChangeText={handleUpdateRevives}
                  keyboardType="numeric"
                />
              </View>
            </View>
          </View>
        </ScrollView>
      )}

      {/* PRICING TAB */}
      {activeTab === "pricing" && (
        <View className="flex-1">
          <View className="p-4 flex-row justify-between items-center border-b border-gray-200 dark:border-dark-border">
            <Text className="text-lg font-bold text-black dark:text-gray-50">Pricing ({pricingPlans.length})</Text>
            <TouchableOpacity className="bg-primary px-4 py-2 rounded-lg" onPress={handleAddPricing}>
              <Text className="text-white font-bold">+ Add Plan</Text>
            </TouchableOpacity>
          </View>

          <ScrollView className="flex-1 p-4">
            {pricingPlans.map((plan) => (
              <View key={plan.id} className="bg-white dark:bg-dark-surface p-4 rounded-xl mb-3 border border-gray-200 dark:border-dark-border">
                <View className="flex-row items-center justify-between mb-3">
                  <View>
                    <Text className="text-xl font-bold text-gray-900 dark:text-gray-50">{plan.label}</Text>
                    <Text className="text-xs text-gray-500 dark:text-gray-400 dark:text-gray-400">Duration ID: {plan.duration}</Text>
                    {plan.razorpayPlanId ? (
                      <Text className="text-xs text-blue-500 mt-1">Razorpay: {plan.razorpayPlanId}</Text>
                    ) : (
                      <Text className="text-xs text-red-400 mt-1">No Razorpay Plan ID (One-time only)</Text>
                    )}
                  </View>
                  <View className={`px-3 py-1 rounded-full ${plan.enabled ? "bg-green-100" : "bg-red-100"}`}>
                    <Text className={`text-xs font-bold ${plan.enabled ? "text-green-700" : "text-red-700"}`}>
                      {plan.enabled ? "Active" : "Inactive"}
                    </Text>
                  </View>
                </View>

                <View className="bg-gray-50 dark:bg-gray-800 p-3 rounded-lg mb-3">
                  <View className="flex-row justify-between mb-2">
                    <Text className="text-gray-600 dark:text-gray-300">Original Price:</Text>
                    <Text className="font-bold text-gray-400" style={plan.discount > 0 ? { textDecorationLine: "line-through" } : undefined}>
                      ₹{plan.price}
                    </Text>
                  </View>
                  {plan.discount > 0 && (
                    <View className="flex-row justify-between mb-2">
                      <Text className="text-gray-600 dark:text-gray-300">After {plan.discount}% Off:</Text>
                      <Text className="font-bold text-green-600">
                        ₹{Math.round(plan.price * (1 - plan.discount / 100))}
                      </Text>
                    </View>
                  )}
                </View>

                <TouchableOpacity className="bg-blue-500 py-2 rounded-lg" onPress={() => handleEditPricing(plan)}>
                  <Text className="text-white text-center font-semibold">Edit Pricing</Text>
                </TouchableOpacity>
              </View>
            ))}
          </ScrollView>
        </View>
      )}

      {/* FEATURES TAB */}
      {activeTab === "features" && (
        <View className="flex-1">
          <View className="p-4 border-b border-gray-200 dark:border-dark-border">
            <View className="flex-row justify-between items-center mb-3">
              <Text className="text-lg font-bold text-black dark:text-gray-50">Feature Locks ({featureLocks.length})</Text>
              <TouchableOpacity className="bg-primary px-4 py-2 rounded-lg" onPress={handleAddFeature}>
                <Text className="text-white font-bold">+ Add Lock</Text>
              </TouchableOpacity>
            </View>
          </View>
          <ScrollView className="flex-1 p-4">
            {featureLocks.map((feature) => (
              <View key={feature.id} className="bg-white dark:bg-dark-surface p-4 rounded-xl mb-3 border border-gray-200 dark:border-dark-border">
                <Text className="text-lg font-bold mb-2 text-gray-900 dark:text-gray-50">{feature.name}</Text>
                <Text className="text-sm text-gray-600 dark:text-gray-300 mb-3">{feature.description}</Text>
                <TouchableOpacity className="bg-blue-500 py-2 rounded-lg" onPress={() => handleEditFeature(feature)}>
                  <Text className="text-white text-center font-semibold">Edit Lock</Text>
                </TouchableOpacity>
              </View>
            ))}
          </ScrollView>
        </View>
      )}

      {/* PRICING MODAL */}
      <Modal visible={showPricingModal} transparent={true} animationType="slide" onRequestClose={() => setShowPricingModal(false)}>
        <View className="flex-1 bg-black/50 justify-end">
          <ScrollView>
            <View className="bg-white dark:bg-dark-surface rounded-t-3xl p-6 mt-20">
              <Text className="text-xl font-bold mb-4 text-black dark:text-gray-50">{editingPricing ? "Edit Pricing" : "Add Pricing Plan"}</Text>

              <TextInput
                placeholderTextColor="#6B7280"
                className="bg-gray-100 dark:bg-gray-700 p-4 rounded-xl mb-3" style={{ color: isDark ? "#F9FAFB" : "#000000" }}
                placeholder="Label shown to user (e.g. Monthly, Yearly)"
                value={pricingLabel}
                onChangeText={setPricingLabel}
              />

              <TextInput
                placeholderTextColor="#6B7280"
                className="bg-gray-100 dark:bg-gray-700 p-4 rounded-xl mb-3" style={{ color: isDark ? "#F9FAFB" : "#000000" }}
                placeholder="Duration ID (e.g. monthly, yearly)"
                value={pricingDuration}
                onChangeText={setPricingDuration}
                autoCapitalize="none"
              />

              {/* NEW: RAZORPAY PLAN ID */}
              <Text className="text-sm font-semibold text-gray-700 dark:text-gray-200 mb-1 mt-2">Razorpay Subscription Plan ID</Text>
              <Text className="text-xs text-gray-400 mb-2">Leave empty for one-time payments. Found in Razorpay Dashboard (e.g., plan_SeriuXFlLE4J99).</Text>
              <TextInput
                placeholderTextColor="#6B7280"
                className="bg-gray-100 dark:bg-gray-700 p-4 rounded-xl mb-4" style={{ color: isDark ? "#F9FAFB" : "#000000" }}
                placeholder="plan_xxxxxxxxxxxxx"
                value={pricingRazorpayPlanId}
                onChangeText={setPricingRazorpayPlanId}
                autoCapitalize="none"
              />

              <TextInput
                placeholderTextColor="#6B7280"
                className="bg-gray-100 dark:bg-gray-700 p-4 rounded-xl mb-3" style={{ color: isDark ? "#F9FAFB" : "#000000" }}
                placeholder="Price (e.g. 49)"
                value={pricingPrice}
                onChangeText={setPricingPrice}
                keyboardType="numeric"
              />

              <TextInput
                placeholderTextColor="#6B7280"
                className="bg-gray-100 dark:bg-gray-700 p-4 rounded-xl mb-3" style={{ color: isDark ? "#F9FAFB" : "#000000" }}
                placeholder="Discount (0 if none)"
                value={pricingDiscount}
                onChangeText={setPricingDiscount}
                keyboardType="numeric"
              />

              <Text className="text-sm font-semibold text-gray-700 dark:text-gray-200 mb-1 mt-2">Benefits (one per line)</Text>
              <TextInput
                placeholderTextColor="#6B7280"
                className="bg-gray-100 dark:bg-gray-700 p-4 rounded-xl mb-3" style={{ color: isDark ? "#F9FAFB" : "#000000",minHeight: 100  }}
                placeholder="Benefit 1\nBenefit 2"
                value={pricingBenefits}
                onChangeText={setPricingBenefits}
                multiline
                numberOfLines={4}
                textAlignVertical="top"
               
              />

              <View className="flex-row items-center justify-between mb-4 bg-gray-100 dark:bg-gray-700 p-4 rounded-xl">
                <Text className="font-semibold text-black dark:text-gray-50">Enabled (visible to users)</Text>
                <Switch value={pricingEnabled} onValueChange={setPricingEnabled} />
              </View>

              <View className="flex-row gap-3 pb-8">
                <TouchableOpacity className="flex-1 bg-gray-300 py-3 rounded-xl" onPress={() => setShowPricingModal(false)}>
                  <Text className="text-center font-bold text-gray-900">Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity className="flex-1 bg-primary py-3 rounded-xl" onPress={handleSavePricing}>
                  <Text className="text-white text-center font-bold">Save</Text>
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>

      {/* FEATURE MODAL */}
      <Modal visible={showFeatureModal} transparent={true} animationType="slide" onRequestClose={() => setShowFeatureModal(false)}>
        <View className="flex-1 bg-black/50 justify-end">
          <ScrollView>
            <View className="bg-white dark:bg-dark-surface rounded-t-3xl p-6 mt-20">
              <Text className="text-xl font-bold mb-4 text-black dark:text-gray-50">{editingFeature ? "Edit Feature Lock" : "Add Feature Lock"}</Text>

              <TextInput
                placeholderTextColor="#6B7280"
                className="bg-gray-100 dark:bg-gray-700 p-4 rounded-xl mb-3" style={{ color: isDark ? "#F9FAFB" : "#000000" }}
                placeholder="Feature Name"
                value={featureName}
                onChangeText={setFeatureName}
              />

              <View className="mb-3">
                <Text className="text-sm font-semibold mb-2 text-gray-900 dark:text-gray-50">Lock Type:</Text>
                <View className="flex-row gap-2 flex-wrap">
                  {(["free", "ad-watch", "subscription", "limit"] as const).map((type) => (
                    <TouchableOpacity key={type} className={`px-4 py-2 rounded-xl ${featureLockType === type ? "bg-primary" : "dark:bg-gray-600"}`} onPress={() => setFeatureLockType(type)}>
                      <Text className={`text-sm font-bold ${featureLockType === type ? "text-white" : "text-gray-700 dark:text-gray-200"}`}>{type}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              {featureLockType === "limit" && (
                <TextInput
                  placeholderTextColor="#6B7280"
                  className="bg-gray-100 dark:bg-gray-700 p-4 rounded-xl mb-3" style={{ color: isDark ? "#F9FAFB" : "#000000" }}
                  placeholder="Free Daily Limit (e.g., 3)"
                  value={featureFreeLimit}
                  onChangeText={setFeatureFreeLimit}
                  keyboardType="numeric"
                />
              )}

              <TextInput
                placeholderTextColor="#6B7280"
                className="bg-gray-100 dark:bg-gray-700 p-4 rounded-xl mb-3 h-24" style={{ color: isDark ? "#F9FAFB" : "#000000" }}
                placeholder="Description"
                value={featureDescription}
                onChangeText={setFeatureDescription}
                multiline
                textAlignVertical="top"
              />

              <View className="flex-row gap-3 pb-8">
                <TouchableOpacity className="flex-1 bg-gray-300 py-3 rounded-xl" onPress={() => setShowFeatureModal(false)}>
                  <Text className="text-center font-bold text-gray-900">Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity className="flex-1 bg-primary py-3 rounded-xl" onPress={handleSaveFeature}>
                  <Text className="text-white text-center font-bold">Save</Text>
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}
