// components/RegistrationPromptModal.tsx
import React from "react";
import {
  Modal,
  Text,
  TouchableOpacity,
  View,
} from "react-native";

interface RegistrationPromptModalProps {
  visible: boolean;
  onClose: () => void;
  onRegister: () => void;
  reason: string;
}

const benefits = [
  "Play all 64 levels",
  "Battle with friends",
  "Save your scores",
  "Track your streak",
];

export default function RegistrationPromptModal({
  visible,
  onClose,
  onRegister,
  reason,
}: RegistrationPromptModalProps) {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      {/* Overlay */}
      <View className="flex-1 bg-black/60 justify-center items-center px-6">
        {/* Card */}
        <View className="bg-white dark:bg-dark-surface rounded-3xl p-6 w-full max-w-sm shadow-2xl">
          {/* Icon */}
          <View className="items-center mb-3">
            <Text style={{ fontSize: 48 }}>🎓</Text>
          </View>

          {/* Title */}
          <Text className="text-2xl font-black text-center text-gray-900 dark:text-gray-50 mb-2">
            Unlock More!
          </Text>

          {/* Reason */}
          {!!reason && (
            <Text className="text-sm text-center text-gray-600 dark:text-gray-300 mb-4">
              {reason}
            </Text>
          )}

          {/* Benefits list */}
          <View className="mb-5 gap-2">
            {benefits.map((benefit) => (
              <View key={benefit} className="flex-row items-center gap-2">
                <Text className="text-primary font-bold text-base">✓</Text>
                <Text className="text-gray-800 dark:text-gray-200 text-sm">{benefit}</Text>
              </View>
            ))}
          </View>

          {/* Register Now button */}
          <TouchableOpacity
            onPress={onRegister}
            className="bg-primary rounded-2xl py-3.5 items-center mb-3"
            activeOpacity={0.85}
          >
            <Text className="text-white font-black text-base tracking-wide">
              Register Now
            </Text>
          </TouchableOpacity>

          {/* Maybe Later */}
          <TouchableOpacity onPress={onClose} activeOpacity={0.7} className="items-center py-1">
            <Text className="text-gray-500 dark:text-gray-400 text-sm font-medium">
              Maybe Later
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}
