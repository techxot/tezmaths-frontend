// firebase/firebaseConfig.ts
import { initializeApp } from "firebase/app";
import { initializeAuth, getReactNativePersistence, browserLocalPersistence } from "firebase/auth";
import { getDatabase,ref, push } from "firebase/database";
import { getStorage } from "firebase/storage";
import { initializeFirestore } from "firebase/firestore";
import { Platform } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";

// ─── Environment Switch ──────────────────────────────────────────────────────
// Set EXPO_PUBLIC_ENV=staging in .env to use staging database
// Set EXPO_PUBLIC_ENV=production (or leave empty) for live database
const IS_STAGING = process.env.EXPO_PUBLIC_ENV === 'staging';

const productionConfig = {
    apiKey: "AIzaSyBGfk9QuJ7MIwtO3N0dUVUl8J9fHHxtx0Q",
    authDomain: "tezmathsinnovations.firebaseapp.com",
    databaseURL: "https://tezmathsinnovations-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "tezmathsinnovations",
    storageBucket: "tezmathsinnovations.firebasestorage.app",
    messagingSenderId: "235143806197",
    appId: "1:235143806197:web:83038f294f00e2f85a19bc",
    measurementId: "G-GZQ990NRV3"
};

const stagingConfig = {
    apiKey: "AIzaSyC9ThXRmuJk9HQETCVgDiPFOz88jey_Jeo",
    authDomain: "tezmaths-staging.firebaseapp.com",
    databaseURL: "https://tezmaths-staging-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "tezmaths-staging",
    storageBucket: "tezmaths-staging.firebasestorage.app",
    messagingSenderId: "169509446337",
    appId: "1:169509446337:web:2412b26da3ecc16c472a40"
};

const firebaseConfig = IS_STAGING ? stagingConfig : productionConfig;

const app = initializeApp(firebaseConfig);

// Platform-specific auth initialization
let auth;

if (Platform.OS === 'web') {
    // For web browsers (including Windows)
    auth = initializeAuth(app, {
        persistence: browserLocalPersistence,
    });
} else {
    // For React Native (Android, iOS)
    auth = initializeAuth(app, {
        persistence: getReactNativePersistence(AsyncStorage),
    });
}

const database = getDatabase(app);
const storage = getStorage(app);

// Initialize Firestore with memory cache (React Native doesn't support multi-tab persistence)
const firestore = initializeFirestore(app, {});

export { auth, database, storage, app, firestore };