import { registerRootComponent } from 'expo';
import { ExpoRoot } from 'expo-router';
import { LogBox } from 'react-native';
import messaging from '@react-native-firebase/messaging';
import * as Notifications from 'expo-notifications';

// ─── CRITICAL: Notification handler must be set at the TOP LEVEL ──────────────
// This MUST run before registerRootComponent. If it's nested inside a component
// (e.g. user/_layout.tsx), notifications arriving before that component mounts
// are silently suppressed by Expo. Setting it here ensures every notification
// — foreground, background, or killed — is handled from the moment the app boots.
Notifications.setNotificationHandler({
    handleNotification: async () => ({
        shouldShowAlert: true,
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
    }),
});

// ─── CRITICAL: Must be registered BEFORE registerRootComponent ────────────────
// Handles FCM messages when app is in background or killed state.
// Without this, background/killed notifications are silently dropped.
// Wrapped in try-catch: if Firebase Messaging native module isn't available
// (e.g. no Google Play Services), the app still boots normally — only
// background notifications stop working on that device.
try {
    messaging().setBackgroundMessageHandler(async (remoteMessage) => {
        console.log('[FCM] Background message received:', JSON.stringify(remoteMessage));
        // The system auto-displays the notification banner for notification payloads.
        // Add custom data processing here if needed (e.g. badge counts, local DB updates).
    });
} catch (error) {
    console.warn('[FCM] Background handler registration failed:', error?.message);
}

LogBox.ignoreLogs([
    'Require cycle:',
]);

const App = () => {
    const ctx = require.context('./app');
    return ExpoRoot({ context: ctx });
};

registerRootComponent(App);
