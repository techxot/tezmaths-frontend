import React, { useState, useCallback, useMemo } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  FlatList,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  Image,
} from 'react-native';
import * as Clipboard from 'expo-clipboard';
import {
  requestAndGetContacts,
  inviteViaWhatsApp,
  inviteViaSMS,
} from '../utils/useContacts';
import { useTheme } from '../contexts/ThemeContext';

interface Contact {
  id: string;
  name: string;
  phone: string;
}

interface Props {
  visible: boolean;
  onClose: () => void;
  referralCode: string;
  shareMessage: string;
}

// ─── Avatar initials helper ────────────────────────────────────────────────────
const getInitials = (name: string) => {
  const parts = name.trim().split(' ');
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
};

const AVATAR_COLORS = [
  '#F97316', '#8B5CF6', '#06B6D4', '#10B981',
  '#EF4444', '#F59E0B', '#3B82F6', '#EC4899',
];

const getAvatarColor = (name: string) => {
  const index = name.charCodeAt(0) % AVATAR_COLORS.length;
  return AVATAR_COLORS[index];
};

// ─── Single Contact Row ────────────────────────────────────────────────────────
const ContactRow = React.memo(({
  contact,
  shareMessage,
  onInvited,
}: {
  contact: Contact;
  shareMessage: string;
  onInvited: (id: string) => void;
}) => {
  const [invited, setInvited] = useState(false);

  const handleWhatsApp = async () => {
    await inviteViaWhatsApp(contact.phone, shareMessage);
    setInvited(true);
    onInvited(contact.id);
  };

  const handleSMS = async () => {
    await inviteViaSMS(contact.phone, shareMessage);
    setInvited(true);
    onInvited(contact.id);
  };

  return (
    <View className="flex-row items-center px-4 py-3 border-b border-gray-100 dark:border-dark-border">
      {/* Avatar */}
      <View
        className="w-11 h-11 rounded-full justify-center items-center mr-3"
        style={{ backgroundColor: getAvatarColor(contact.name) }}
      >
        <Text className="text-white font-bold text-sm">
          {getInitials(contact.name)}
        </Text>
      </View>

      {/* Name & phone */}
      <View className="flex-1">
        <Text className="text-gray-900 dark:text-gray-50 font-semibold text-base" numberOfLines={1}>
          {contact.name}
        </Text>
        <Text className="text-gray-500 dark:text-gray-400 text-sm">{contact.phone}</Text>
      </View>

      {/* Action buttons */}
      {invited ? (
        <View className="bg-green-100 dark:bg-green-900 px-3 py-1.5 rounded-full">
          <Text className="text-green-700 dark:text-green-300 text-xs font-semibold">Invited ✓</Text>
        </View>
      ) : (
        <View className="flex-row gap-2">
          <TouchableOpacity
            onPress={handleWhatsApp}
            className="bg-green-500 px-3 py-1.5 rounded-full"
          >
            <Text className="text-white text-xs font-bold">WA</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleSMS}
            className="bg-blue-500 px-3 py-1.5 rounded-full"
          >
            <Text className="text-white text-xs font-bold">SMS</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
});

// ─── Main Modal ────────────────────────────────────────────────────────────────
export default function ContactsInviteModal({
  visible,
  onClose,
  referralCode,
  shareMessage,
}: Props) {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [invitedIds, setInvitedIds] = useState<Set<string>>(new Set());
  const [copied, setCopied] = useState(false);
  const { isDark } = useTheme();

  // Load contacts when modal opens
  const loadContacts = useCallback(async () => {
    setLoading(true);
    setPermissionDenied(false);
    const { granted, contacts: fetched } = await requestAndGetContacts();
    if (!granted) {
      setPermissionDenied(true);
    } else {
      setContacts(fetched);
    }
    setLoading(false);
  }, []);

  // Trigger load on open
  React.useEffect(() => {
    if (visible) {
      setSearch('');
      setInvitedIds(new Set());
      loadContacts();
    }
  }, [visible]);

  const filteredContacts = useMemo(() => {
    if (!search.trim()) return contacts;
    const q = search.toLowerCase();
    return contacts.filter(
      (c) => c.name.toLowerCase().includes(q) || c.phone.includes(q)
    );
  }, [contacts, search]);

  const handleInvited = useCallback((id: string) => {
    setInvitedIds((prev) => new Set([...prev, id]));
  }, []);

  const handleCopyLink = async () => {
    await Clipboard.setStringAsync(shareMessage);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View className="flex-1 bg-white dark:bg-dark-bg">

        {/* Header */}
        <View className="flex-row items-center justify-between px-4 py-4 border-b border-gray-200 dark:border-dark-border">
          <TouchableOpacity onPress={onClose}>
            <Text className="text-primary font-semibold text-base">Cancel</Text>
          </TouchableOpacity>
          <Text className="text-gray-900 dark:text-gray-50 text-lg font-black">Invite Friends</Text>
          <View style={{ width: 60 }} />
        </View>

        {/* Referral code banner */}
        <View className="mx-4 mt-4 bg-orange-50 dark:bg-dark-surface border border-orange-200 dark:border-dark-border rounded-xl p-3 flex-row items-center justify-between">
          <View>
            <Text className="text-gray-500 dark:text-gray-400 text-xs">Your referral code</Text>
            <Text className="text-primary font-black text-lg tracking-wider">
              {referralCode.toUpperCase()}
            </Text>
          </View>
          <TouchableOpacity
            onPress={handleCopyLink}
            className="bg-primary px-4 py-2 rounded-lg"
          >
            <Text className="text-white font-bold text-sm">
              {copied ? 'Copied ✓' : 'Copy'}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Stats row */}
        {invitedIds.size > 0 && (
          <View className="mx-4 mt-2 bg-green-50 dark:bg-green-900/30 rounded-lg p-2">
            <Text className="text-green-700 dark:text-green-300 text-center text-sm font-semibold">
              🎉 {invitedIds.size} friend{invitedIds.size > 1 ? 's' : ''} invited this session
            </Text>
          </View>
        )}

        {/* Search */}
        {!permissionDenied && !loading && (
          <View className="px-4 py-3">
            <TextInput
              className="bg-gray-100 dark:bg-gray-800 rounded-xl px-4 py-3 text-gray-800 dark:text-gray-50"
              placeholder="Search contacts..."
              placeholderTextColor={isDark ? '#9CA3AF' : '#9CA3AF'}
              value={search}
              onChangeText={setSearch}
              clearButtonMode="while-editing"
            />
          </View>
        )}

        {/* Body */}
        {loading ? (
          <View className="flex-1 justify-center items-center">
            <ActivityIndicator size="large" color="#F97316" />
            <Text className="text-gray-500 dark:text-gray-400 mt-3">Loading contacts...</Text>
          </View>
        ) : permissionDenied ? (
          <View className="flex-1 justify-center items-center px-8">
            <Text className="text-4xl mb-4">📵</Text>
            <Text className="text-gray-800 dark:text-gray-50 font-bold text-lg text-center mb-2">
              Contacts Access Needed
            </Text>
            <Text className="text-gray-500 dark:text-gray-400 text-center mb-6">
              Allow TezMaths to access your contacts so you can invite friends directly.
            </Text>
            <TouchableOpacity
              onPress={loadContacts}
              className="bg-primary px-6 py-3 rounded-xl mb-3 w-full items-center"
            >
              <Text className="text-white font-bold">Allow Access</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={handleCopyLink}
              className="border border-primary px-6 py-3 rounded-xl w-full items-center"
            >
              <Text className="text-primary font-bold">
                {copied ? 'Link Copied ✓' : 'Copy Invite Link Instead'}
              </Text>
            </TouchableOpacity>
          </View>
        ) : filteredContacts.length === 0 ? (
          <View className="flex-1 justify-center items-center">
            <Text className="text-gray-400 dark:text-gray-500 text-base">No contacts found</Text>
          </View>
        ) : (
          <>
            <Text className="px-4 pb-1 text-gray-400 dark:text-gray-500 text-xs">
              {filteredContacts.length} contact{filteredContacts.length !== 1 ? 's' : ''}
            </Text>
            <FlatList
              data={filteredContacts}
              keyExtractor={(item) => item.id}
              renderItem={({ item }) => (
                <ContactRow
                  contact={item}
                  shareMessage={shareMessage}
                  onInvited={handleInvited}
                />
              )}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ paddingBottom: 30 }}
            />
          </>
        )}
      </View>
    </Modal>
  );
}