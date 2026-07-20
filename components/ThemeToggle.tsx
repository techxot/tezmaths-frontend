import React from "react";
import { Image, Switch, Text, View, ViewStyle } from "react-native";

import { useTheme } from "../contexts/ThemeContext";

interface ThemeToggleProps {
  style?: ViewStyle;
  compact?: boolean; // For admin header — smaller inline version
}

export default function ThemeToggle({ style, compact = false }: ThemeToggleProps) {
  const { isDark, toggleTheme } = useTheme();

  // Compact version for admin header bar
  if (compact) {
    return (
      <View className="flex-row items-center gap-2" style={style}>
        <Text className="text-white text-xs font-bold">
          {isDark ? "🌙" : "☀️"}
        </Text>
        <Switch
          value={isDark}
          onValueChange={toggleTheme}
          trackColor={{ false: "rgba(255,255,255,0.3)", true: "rgba(255,255,255,0.5)" }}
          thumbColor={isDark ? "#1A1A2E" : "#F97316"}
          style={{ transform: [{ scaleX: 0.8 }, { scaleY: 0.8 }] }}
        />
      </View>
    );
  }

  // Full version for profile screen — professional settings-style row
  return (
    <View
      className="flex-row items-center justify-between px-5 py-4"
      style={style}
    >
      <View className="flex-row items-center gap-3">
        <View className={`w-10 h-10 rounded-full items-center justify-center ${isDark ? "bg-gray-700" : "bg-light-orange"}`}>
          <Text className="text-lg">{isDark ? "🌙" : "☀️"}</Text>
        </View>
        <View>
          <Text className="text-base font-bold text-gray-900 dark:text-gray-50">
            {isDark ? "Dark Mode" : "Light Mode"}
          </Text>
          <Text className="text-xs text-gray-500 dark:text-gray-400">
            {isDark ? "Tap to switch to light" : "Tap to switch to dark"}
          </Text>
        </View>
      </View>
      <Switch
        value={isDark}
        onValueChange={toggleTheme}
        trackColor={{ false: "#D1D5DB", true: "#F05A2A" }}
        thumbColor="#FFFFFF"
      />
    </View>
  );
}
