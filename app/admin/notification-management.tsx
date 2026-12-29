import { FontAwesome } from "@expo/vector-icons";
import DateTimePicker from "@react-native-community/datetimepicker";
import { Picker } from "@react-native-picker/picker";
import { get, push, ref, remove, update } from "firebase/database";
import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Modal,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { database } from "../../firebase/firebaseConfig";
import { getPickerItemStyle, useTheme } from "../../contexts/ThemeContext";

interface Notification {
  id: string;
  title: string;
  message: string;
  redirect?: string;
  scheduledTime?: number;
  sentTime?: number;
  status: "scheduled" | "sent" | "draft" | "pending";
  createdAt: number;
}

const REDIRECT_OPTIONS = [
  { label: "None", value: "" },
  { label: "Homepage", value: "homepage" },
  { label: "Battle", value: "battle" },
  { label: "Practice", value: "practice" },
  { label: "Study Wall", value: "study-wall" },
  { label: "Videos", value: "videos" },
  { label: "Leaderboard", value: "leaderboard" },
  { label: "Profile", value: "profile" },
  { label: "Shop", value: "shop" },
];

// Pulsing dot for "sending in progress" indicator
const PulsingDot = () => {
  const opacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.2, duration: 600, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 1, duration: 600, useNativeDriver: true }),
      ])
    ).start();
  }, []);

  return (
    <Animated.View
      style={{
        width: 8,
        height: 8,
        borderRadius: 4,
        backgroundColor: "#F97316",
        opacity,
        marginRight: 6,
      }}
    />
  );
};

export default function NotificationManagement() {
  const { isDark } = useTheme();
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(true);
  const [tokenCount, setTokenCount] = useState<number>(0);
  const [showModal, setShowModal] = useState(false);

  // Sending/action states
  const [isSending, setIsSending] = useState(false);
  const [sendingLabel, setSendingLabel] = useState(""); // e.g. "Sending to 42 devices…"
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [resendingId, setResendingId] = useState<string | null>(null);

  // Form States
  const [notifTitle, setNotifTitle] = useState("");
  const [notifMessage, setNotifMessage] = useState("");
  const [notifRedirect, setNotifRedirect] = useState("");
  const [sendType, setSendType] = useState<"instant" | "scheduled">("instant");
  const [scheduledDate, setScheduledDate] = useState(new Date());
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showTimePicker, setShowTimePicker] = useState(false);

  useEffect(() => {
    loadNotifications();
  }, []);

  const loadNotifications = async () => {
    try {
      setLoading(true);

      // OPTIMIZED: Use RTDB REST shallow fetch to get only keys (not values).
      // shallow=true returns {"key1":true,"key2":true,...} — no token values downloaded.
      // This is ~100 bytes vs potentially 20MB for the full /fcmTokens node.
      try {
        const { auth: fbAuth, app: fbApp } = await import("../../firebase/firebaseConfig");
        const databaseURL = (fbApp.options as any).databaseURL as string;
        const idToken = await fbAuth.currentUser?.getIdToken();
        const url = `${databaseURL}/fcmTokens.json?shallow=true${idToken ? `&auth=${idToken}` : ""}`;
        const res = await fetch(url);
        if (res.ok) {
          const data = await res.json();
          setTokenCount(data ? Object.keys(data).length : 0);
        } else {
          setTokenCount(0);
        }
      } catch (tokenErr) {
        console.warn("Failed to load token count:", tokenErr);
        setTokenCount(0);
      }

      const notifsRef = ref(database, "notifications");
      const snapshot = await get(notifsRef);

      if (snapshot.exists()) {
        const data = snapshot.val();
        const notifsList: Notification[] = Object.entries(data)
          .map(([id, n]: [string, any]) => ({
            id,
            title: n.title || "",
            message: n.message || "",
            redirect: n.redirect || "",
            scheduledTime: n.scheduledTime,
            sentTime: n.sentTime,
            status: n.status || "draft",
            createdAt: n.createdAt || Date.now(),
          }))
          .sort((a, b) => b.createdAt - a.createdAt);

        setNotifications(notifsList);
      }
    } catch (error) {
      console.error("Error loading notifications:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleCreateNotification = () => {
    setNotifTitle("");
    setNotifMessage("");
    setNotifRedirect("");
    setSendType("instant");
    setScheduledDate(new Date());
    setShowModal(true);
  };

  const handleSendNotification = async () => {
    if (isSending) return; // guard against double-tap

    if (!notifTitle.trim() || !notifMessage.trim()) {
      Alert.alert("Error", "Please fill in title and message");
      return;
    }

    try {
      setIsSending(true);

      const notifRef = push(ref(database, "notifications"));
      const notifData: any = {
        title: notifTitle.trim(),
        message: notifMessage.trim(),
        redirect: notifRedirect,
        createdAt: Date.now(),
      };

      if (sendType === "instant") {
        setSendingLabel("Saving notification…");
        notifData.status = "pending";
        notifData.sentTime = Date.now();

        await update(notifRef, notifData);

        setSendingLabel(
          tokenCount > 0
            ? `Sending to ${tokenCount} device${tokenCount !== 1 ? "s" : ""}…`
            : "Sending to all devices…"
        );

        try {
          const fcmResult = await sendPushNotificationToAllUsers(
            notifTitle,
            notifMessage,
            notifRedirect
          );

          if (!fcmResult || fcmResult.sent === 0) {
            await update(notifRef, { status: "draft" });
            setSendingLabel("");
            setIsSending(false);
            Alert.alert(
              "FCM Failed ⚠️",
              `No device received the notification.\n\nSent: ${fcmResult?.sent ?? 0}\nFailed: ${fcmResult?.failure ?? 0}\n\nCheck token registration and backend logs.`
            );
            await loadNotifications();
            return;
          }

          await update(notifRef, { status: "sent", sentTime: Date.now() });

          setShowModal(false);
          Alert.alert(
            "Delivered ✅",
            `Sent: ${fcmResult.sent} device${fcmResult.sent !== 1 ? "s" : ""}\nFailed: ${fcmResult.failure}`
          );
        } catch (fcmError: any) {
          await update(notifRef, { status: "draft" });
          Alert.alert(
            "FCM Failed ⚠️",
            `Notification saved but NOT delivered.\n\nReason: ${fcmError?.message || "Backend error"}\n\nCheck your server logs.`
          );
          console.error("[Notif] FCM delivery failed:", fcmError);
          setShowModal(false);
        }
      } else {
        setSendingLabel("Scheduling notification…");
        notifData.status = "scheduled";
        notifData.scheduledTime = scheduledDate.getTime();

        await update(notifRef, notifData);

        setShowModal(false);
        Alert.alert(
          "Scheduled ✅",
          `Notification scheduled for ${scheduledDate.toLocaleString()}`
        );
      }

      await loadNotifications();
    } catch (error) {
      console.error("Error sending notification:", error);
      Alert.alert("Error", "Failed to send notification");
    } finally {
      setIsSending(false);
      setSendingLabel("");
    }
  };

  const sendPushNotificationToAllUsers = async (
    title: string,
    message: string,
    redirect?: string
  ): Promise<{ sent: number; failure: number }> => {
    const { callAPI } = await import("../../utils/paymentUtils");
    const result = await callAPI("notifications/send", {
      title,
      message,
      redirect: redirect || "",
    });

    if (!result) throw new Error("No response received from server");

    return { sent: result.sent ?? 0, failure: result.failure ?? 0 };
  };

  const handleDeleteNotification = (notifId: string, title: string) => {
    Alert.alert(
      "Delete Notification",
      `Are you sure you want to delete "${title}"?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              setDeletingId(notifId);
              await remove(ref(database, `notifications/${notifId}`));
              await loadNotifications();
            } catch (error) {
              Alert.alert("Error", "Failed to delete notification");
            } finally {
              setDeletingId(null);
            }
          },
        },
      ]
    );
  };

  const handleResendNotification = async (notif: Notification) => {
    Alert.alert("Resend Notification", `Send "${notif.title}" to all users again?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Resend",
        onPress: async () => {
          try {
            setResendingId(notif.id);
            const { callAPI } = await import("../../utils/paymentUtils");
            await callAPI("notifications/resend", {
              notifId: notif.id,
              title: notif.title,
              message: notif.message,
              redirect: notif.redirect || "",
            });
            Alert.alert("Resent ✅", "Notification resent to all devices!");
            await loadNotifications();
          } catch (error: any) {
            Alert.alert("Error", error.message || "Failed to resend notification");
          } finally {
            setResendingId(null);
          }
        },
      },
    ]);
  };

  // ── Status badge config ──────────────────────────────────────────────────────
  const getStatusConfig = (status: Notification["status"]) => {
    switch (status) {
      case "sent":
        return { bg: "bg-green-100", text: "text-green-700", label: "✓ Sent" };
      case "pending":
        return { bg: "bg-blue-100", text: "text-blue-700", label: "📡 Sending…" };
      case "scheduled":
        return { bg: "bg-light-orange", text: "text-orange-700", label: "⏰ Scheduled" };
      default:
        return { bg: "bg-gray-100 dark:bg-gray-700", text: "text-gray-700 dark:text-gray-200", label: "📝 Draft" };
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
          Notification Management
        </Text>
        <Text className="text-gray-600 dark:text-gray-300 text-center">
          Send instant or scheduled messages to users
        </Text>
      </View>

      {/* Create Button */}
      <View className="p-4 bg-white dark:bg-dark-surface border-b border-gray-200 dark:border-dark-border">
        <TouchableOpacity
          className="bg-primary py-3 rounded-xl flex-row items-center justify-center"
          onPress={handleCreateNotification}
          activeOpacity={0.8}
        >
          <FontAwesome name="bell" size={18} color="white" />
          <Text className="text-white font-bold text-lg ml-2">
            Create Notification
          </Text>
        </TouchableOpacity>
      </View>

      {/* Stats */}
      <View className="p-4 bg-white dark:bg-dark-surface border-b border-gray-200 dark:border-dark-border">
        <View className="flex-row justify-around">
          <View className="items-center">
            <Text className="text-2xl font-bold text-blue-600">{tokenCount}</Text>
            <Text className="text-xs text-gray-600 dark:text-gray-300">Devices</Text>
          </View>
          <View className="items-center">
            <Text className="text-2xl font-bold text-green-600">
              {notifications.filter((n) => n.status === "sent").length}
            </Text>
            <Text className="text-xs text-gray-600 dark:text-gray-300">Sent</Text>
          </View>
          <View className="items-center">
            <Text className="text-2xl font-bold text-orange-600">
              {notifications.filter((n) => n.status === "scheduled").length}
            </Text>
            <Text className="text-xs text-gray-600 dark:text-gray-300">Scheduled</Text>
          </View>
          <View className="items-center">
            <Text className="text-2xl font-bold text-gray-600 dark:text-gray-300">
              {notifications.filter((n) => n.status === "draft").length}
            </Text>
            <Text className="text-xs text-gray-600 dark:text-gray-300">Drafts</Text>
          </View>
        </View>
      </View>

      {/* Notifications List */}
      <ScrollView className="flex-1 p-4">
        {notifications.length === 0 ? (
          <View className="bg-white dark:bg-dark-surface p-8 rounded-xl items-center">
            <FontAwesome name="bell-slash" size={48} color="#D1D5DB" />
            <Text className="text-gray-500 dark:text-gray-400 mt-4 text-center">
              No notifications yet
            </Text>
            <Text className="text-gray-400 text-sm text-center mt-2">
              Create your first notification to get started
            </Text>
          </View>
        ) : (
          notifications.map((notif) => {
            const statusCfg = getStatusConfig(notif.status);
            const isDeleting = deletingId === notif.id;
            const isResending = resendingId === notif.id;
            const isBusy = isDeleting || isResending;

            return (
              <View
                key={notif.id}
                className="bg-white dark:bg-dark-surface p-4 rounded-xl mb-3 border border-gray-200 dark:border-dark-border"
                style={{ opacity: isBusy ? 0.6 : 1 }}
              >
                {/* Status Badge + Date */}
                <View className="flex-row items-center justify-between mb-3">
                  <View className={`px-3 py-1 rounded-full flex-row items-center ${statusCfg.bg}`}>
                    {notif.status === "pending" && <PulsingDot />}
                    <Text className={`text-xs font-bold ${statusCfg.text}`}>
                      {statusCfg.label}
                    </Text>
                  </View>
                  <Text className="text-xs text-gray-500 dark:text-gray-400 dark:text-gray-400">
                    {new Date(notif.createdAt).toLocaleDateString()}
                  </Text>
                </View>

                {/* Title */}
                <Text className="text-lg font-bold text-black dark:text-gray-50 mb-2">
                  {notif.title}
                </Text>

                {/* Message */}
                <Text className="text-gray-700 dark:text-gray-200 mb-3" numberOfLines={3}>
                  {notif.message}
                </Text>

                {/* Details */}
                <View className="bg-gray-50 dark:bg-gray-800 p-3 rounded-lg mb-3">
                  {notif.redirect ? (
                    <View className="flex-row items-center mb-2">
                      <FontAwesome name="arrow-right" size={12} color="#6B7280" />
                      <Text className="text-xs text-gray-600 dark:text-gray-300 ml-2">
                        Redirect:{" "}
                        <Text className="font-semibold text-gray-900 dark:text-gray-50">{notif.redirect}</Text>
                      </Text>
                    </View>
                  ) : null}
                  {notif.scheduledTime && notif.status === "scheduled" ? (
                    <View className="flex-row items-center mb-2">
                      <FontAwesome name="clock-o" size={12} color="#6B7280" />
                      <Text className="text-xs text-gray-600 dark:text-gray-300 ml-2">
                        Scheduled:{" "}
                        <Text className="font-semibold text-gray-900 dark:text-gray-50">
                          {new Date(notif.scheduledTime).toLocaleString()}
                        </Text>
                      </Text>
                    </View>
                  ) : null}
                  {notif.sentTime ? (
                    <View className="flex-row items-center">
                      <FontAwesome name="check" size={12} color="#10B981" />
                      <Text className="text-xs text-gray-600 dark:text-gray-300 ml-2">
                        Sent:{" "}
                        <Text className="font-semibold text-gray-900 dark:text-gray-50">
                          {new Date(notif.sentTime).toLocaleString()}
                        </Text>
                      </Text>
                    </View>
                  ) : null}
                </View>

                {/* Actions */}
                <View className="flex-row gap-2">
                  {notif.status === "sent" && (
                    <TouchableOpacity
                      className="flex-1 bg-blue-500 py-2 rounded-lg flex-row items-center justify-center"
                      onPress={() => !isBusy && handleResendNotification(notif)}
                      disabled={isBusy}
                      activeOpacity={0.8}
                    >
                      {isResending ? (
                        <ActivityIndicator size="small" color="white" />
                      ) : (
                        <Text className="text-white text-center font-semibold text-sm">
                          Resend
                        </Text>
                      )}
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    className="flex-1 bg-red-500 py-2 rounded-lg flex-row items-center justify-center"
                    onPress={() =>
                      !isBusy && handleDeleteNotification(notif.id, notif.title)
                    }
                    disabled={isBusy}
                    activeOpacity={0.8}
                  >
                    {isDeleting ? (
                      <ActivityIndicator size="small" color="white" />
                    ) : (
                      <Text className="text-white text-center font-semibold text-sm">
                        Delete
                      </Text>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            );
          })
        )}
      </ScrollView>

      {/* Create/Send Modal */}
      <Modal
        visible={showModal}
        transparent={true}
        animationType="slide"
        onRequestClose={() => !isSending && setShowModal(false)}
      >
        <View className="flex-1 bg-black/50 justify-end">
          <ScrollView>
            <View className="bg-white dark:bg-dark-surface rounded-t-3xl p-6 mt-20">
              <Text className="text-xl font-bold text-black dark:text-gray-50 mb-4">Create Notification</Text>

              <TextInput
                placeholderTextColor="#6B7280"
                style={{ color: isDark ? "#F9FAFB" : "#000000" }}
                className="bg-gray-100 dark:bg-gray-700 p-4 rounded-xl mb-3"
                placeholder="Notification Title"
                value={notifTitle}
                onChangeText={setNotifTitle}
                editable={!isSending}
              />

              <TextInput
                placeholderTextColor="#6B7280"
                style={{ color: isDark ? "#F9FAFB" : "#000000" }}
                className="bg-gray-100 dark:bg-gray-700 p-4 rounded-xl mb-3 h-32"
                placeholder="Notification Message"
                value={notifMessage}
                onChangeText={setNotifMessage}
                multiline
                textAlignVertical="top"
                editable={!isSending}
              />

              <View className="mb-3">
                <Text className="text-sm font-semibold text-black dark:text-gray-50 mb-2">
                  Redirect (Optional):
                </Text>
                <View
                  className="bg-white dark:bg-dark-surface border border-gray-300 dark:border-dark-border rounded-xl overflow-hidden"
                  style={{ opacity: isSending ? 0.5 : 1 }}
                >
                  <Picker
                    mode="dropdown"
                    selectedValue={notifRedirect}
                    onValueChange={setNotifRedirect}
                    enabled={!isSending}
                  >
                    {REDIRECT_OPTIONS.map((option) => (
                      <Picker.Item
                        key={option.value}
                        label={option.label}
                        value={option.value}
                        style={getPickerItemStyle(isDark)}
                      />
                    ))}
                  </Picker>
                </View>
              </View>

              <View className="mb-4">
                <Text className="text-sm font-semibold mb-2 text-gray-900 dark:text-gray-50">Send Type:</Text>
                <View className="flex-row gap-2">
                  <TouchableOpacity
                    className={`flex-1 py-3 rounded-xl ${sendType === "instant" ? "bg-primary" : "bg-gray-200"
                      }`}
                    onPress={() => !isSending && setSendType("instant")}
                    disabled={isSending}
                  >
                    <Text
                      className={`text-center font-bold ${sendType === "instant" ? "text-white" : "text-gray-700 dark:text-gray-200"
                        }`}
                    >
                      ⚡ Send Now
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    className={`flex-1 py-3 rounded-xl ${sendType === "scheduled" ? "bg-primary" : "dark:bg-gray-600"
                      }`}
                    onPress={() => !isSending && setSendType("scheduled")}
                    disabled={isSending}
                  >
                    <Text
                      className={`text-center font-bold ${sendType === "scheduled" ? "text-white" : "text-gray-700 dark:text-gray-200"
                        }`}
                    >
                      ⏰ Schedule
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>

              {sendType === "scheduled" && (
                <View className="mb-4">
                  <Text className="text-sm font-semibold mb-2 text-gray-900 dark:text-gray-50">
                    Schedule Time:
                  </Text>
                  <View className="flex-row gap-2">
                    <TouchableOpacity
                      className="flex-1 bg-gray-100 dark:bg-gray-700 p-4 rounded-xl"
                      onPress={() => !isSending && setShowDatePicker(true)}
                      disabled={isSending}
                    >
                      <Text className="text-center text-gray-700 dark:text-gray-200">
                        📅 {scheduledDate.toLocaleDateString()}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      className="flex-1 bg-gray-100 dark:bg-gray-700 p-4 rounded-xl"
                      onPress={() => !isSending && setShowTimePicker(true)}
                      disabled={isSending}
                    >
                      <Text className="text-center text-gray-700 dark:text-gray-200">
                        ⏰ {scheduledDate.toLocaleTimeString()}
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {showDatePicker && (
                    <DateTimePicker
                      value={scheduledDate}
                      mode="date"
                      display="default"
                      onChange={(event, selectedDate) => {
                        setShowDatePicker(false);
                        if (selectedDate) setScheduledDate(selectedDate);
                      }}
                    />
                  )}

                  {showTimePicker && (
                    <DateTimePicker
                      value={scheduledDate}
                      mode="time"
                      display="default"
                      onChange={(event, selectedDate) => {
                        setShowTimePicker(false);
                        if (selectedDate) setScheduledDate(selectedDate);
                      }}
                    />
                  )}
                </View>
              )}

              {/* In-progress banner — shown only while sending */}
              {isSending && (
                <View
                  className="flex-row items-center bg-orange-50 border border-orange-200 rounded-xl px-4 py-3 mb-4"
                >
                  <ActivityIndicator size="small" color="#F97316" />
                  <Text className="ml-3 text-orange-700 font-semibold text-sm flex-1">
                    {sendingLabel || "Working…"}
                  </Text>
                </View>
              )}

              <View className="flex-row gap-3">
                {/* Cancel disabled while sending so user can't accidentally dismiss mid-flight */}
                <TouchableOpacity
                  className={`flex-1 py-3 rounded-xl ${isSending ? "bg-gray-100 dark:bg-gray-700" : "bg-gray-300"
                    }`}
                  onPress={() => !isSending && setShowModal(false)}
                  disabled={isSending}
                  activeOpacity={0.8}
                >
                  <Text
                    className={`text-center font-bold ${isSending ? "text-gray-300" : "text-gray-800 dark:text-gray-100 dark:text-gray-100"
                      }`}
                  >
                    Cancel
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  className={`flex-1 py-3 rounded-xl flex-row items-center justify-center ${isSending ? "bg-orange-300" : "bg-primary"
                    }`}
                  onPress={handleSendNotification}
                  disabled={isSending}
                  activeOpacity={0.8}
                >
                  {isSending ? (
                    <>
                      <ActivityIndicator size="small" color="white" />
                      <Text className="text-white font-bold ml-2">
                        {sendType === "instant" ? "Sending…" : "Scheduling…"}
                      </Text>
                    </>
                  ) : (
                    <Text className="text-white font-bold">
                      {sendType === "instant" ? "Send Now" : "Schedule"}
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}
