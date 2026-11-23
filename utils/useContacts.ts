import * as Contacts from "expo-contacts";
import * as Notifications from "expo-notifications";
import { Linking } from "react-native";
import { safeUpdate, getUserProfileRef, getUserContactsRef } from "../utils/firebaseService";

// ─── Sync permissions to RTDB (no prompt) ─────────────────────────────────────
export const syncPermissionsToRTDB = async (userId: string) => {
  const { status: contactsStatus } = await Contacts.getPermissionsAsync();
  const { status: notifStatus } = await Notifications.getPermissionsAsync();

  return await safeUpdate(getUserProfileRef(userId), {
    permissions: {
      contacts: contactsStatus,
      notifications: notifStatus,
      updatedAt: new Date().toISOString(),
    },
  });
};

// ─── Save contacts snapshot to RTDB after permission granted ──────────────────
const saveContactsToRTDB = async (
  userId: string,
  contacts: { id: string; name: string; phone: string }[],
) => {
  try {
    const list: Record<string, { name: string; phone: string }> = {};
    contacts.forEach((c) => {
      // key = last 10 digits of phone — safe Firebase key, no special chars
      const key = c.phone.replace(/\D/g, "").slice(-10);
      if (key.length >= 7) list[key] = { name: c.name, phone: c.phone };
    });
    // Save to isolated users/{userId}/contacts node (NOT inside profile)
    await safeUpdate(getUserContactsRef(userId), {
      permissionGranted: true,
      savedAt: Date.now(),
      totalCount: contacts.length,
      list,
    });
    // Clean up legacy contacts under profile if present, so profile reads stay lightweight
    try {
      const { database } = await import("../firebase/firebaseConfig");
      const { ref, remove } = await import("firebase/database");
      await remove(ref(database, `users/${userId}/profile/contacts`));
    } catch (_) {}
  } catch (err) {
    console.warn("saveContactsToRTDB failed:", err);
  }
};

export const requestAndGetContacts = async (): Promise<{
  granted: boolean;
  contacts: { id: string; name: string; phone: string }[];
}> => {
  const { status } = await Contacts.requestPermissionsAsync();

  if (status !== "granted") {
    // Record denial so admin can see permission was denied
    try {
      const { auth, database } = await import("../firebase/firebaseConfig");
      const uid = auth.currentUser?.uid;
      if (uid) {
        await safeUpdate(getUserContactsRef(uid), {
          permissionGranted: false,
          savedAt: Date.now(),
        });
        const { ref, remove } = await import("firebase/database");
        await remove(ref(database, `users/${uid}/profile/contacts`)).catch(() => {});
      }
    } catch (_) {}
    return { granted: false, contacts: [] };
  }

  const { data } = await Contacts.getContactsAsync({
    fields: [Contacts.Fields.Name, Contacts.Fields.PhoneNumbers],
    sort: Contacts.SortTypes.FirstName,
  });

  const contacts = data
    .filter((c) => c.name && c.phoneNumbers && c.phoneNumbers.length > 0)
    .map((c) => ({
      id: c.id ?? Math.random().toString(),
      name: c.name!,
      phone: normalizePhone(c.phoneNumbers![0].number ?? ""),
    }))
    .filter((c) => c.phone.length >= 7);

  // ✅ Fire-and-forget — never blocks the UI or contact modal
  const { auth } = await import("../firebase/firebaseConfig");
  const uid = auth.currentUser?.uid;
  if (uid) saveContactsToRTDB(uid, contacts);

  return { granted: true, contacts };
};

// ─── Normalize phone for WhatsApp (remove spaces, dashes, brackets) ────────────
export const normalizePhone = (phone: string): string => {
  return phone.replace(/[\s\-().+]/g, "");
};

// ─── Invite via WhatsApp ───────────────────────────────────────────────────────
export const inviteViaWhatsApp = async (phone: string, message: string) => {
  const encoded = encodeURIComponent(message);
  const url = `whatsapp://send?phone=${phone}&text=${encoded}`;
  const canOpen = await Linking.canOpenURL(url);
  if (canOpen) {
    await Linking.openURL(url);
  } else {
    // WhatsApp not installed — open web fallback
    await Linking.openURL(
      `https://api.whatsapp.com/send?phone=${phone}&text=${encoded}`,
    );
  }
};

// ─── Invite via SMS ────────────────────────────────────────────────────────────
export const inviteViaSMS = async (phone: string, message: string) => {
  const encoded = encodeURIComponent(message);
  await Linking.openURL(`sms:${phone}?body=${encoded}`);
};
