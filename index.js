import { registerRootComponent } from 'expo';
import { ExpoRoot } from 'expo-router';
import { LogBox } from 'react-native';
import messaging from '@react-native-firebase/messaging';
import * as Notifications from 'expo-notifications';

// Top-level notification handler for foreground notification display.
Notifications.setNotificationHandler({
    handleNotification: async () => ({
        shouldShowAlert: true,
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
    }),
});

// Background/killed FCM message handler registered before root component mount.
try {
    messaging().setBackgroundMessageHandler(async (remoteMessage) => {
        // Notification banner displays automatically; handle background data payload if needed.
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
