import { useState, useEffect } from 'react';
import { GoogleSignin } from '@react-native-google-signin/google-signin';
import { GoogleAuthProvider, signInWithCredential } from 'firebase/auth';
import { auth, database } from '../firebase/firebaseConfig';
import { ref, get, set, update } from 'firebase/database';

interface User {
    uid: string;
    email: string | null;
    displayName: string | null;
    photoURL: string | null;
}

interface SignInResult {
    user: User;
    isNewUser: boolean;
    credential?: any;
}

interface UserData {
    fullName: string;
    username: string;
    phoneNumber: string;
    email: string;
    avatar: number;
    isnewuser: boolean;
    streak: number;
    lastCompletionDate: string | null;
    highestCompletedLevelCompleted: number;
    levelsScores: any[];
    referrals: number;
    totalPoints: number;
    photoURL: string;
    providerId: string;
    createdAt: string;
}

export const useSimpleGoogleSignIn = () => {
    const [isLoading, setIsLoading] = useState<boolean>(false);
    const [error, setError] = useState<string | null>(null);
    const [isReady, setIsReady] = useState<boolean>(false);

    useEffect(() => {
        const initializeGoogleSignIn = async (): Promise<void> => {
            try {
                // Configure Google Sign-In
                GoogleSignin.configure({
                    webClientId: '235143806197-1k7eq1jcq6gc5h6th0opmvtm03gqt7gs.apps.googleusercontent.com',
                    offlineAccess: true, // if you want to access Google API on behalf of the user FROM YOUR SERVER
                });

                setIsReady(true);
            } catch (error) {
                setError('Failed to initialize Google Sign-In');
            }
        };

        initializeGoogleSignIn();
    }, []);

    const signInWithGoogle = async (): Promise<SignInResult | null> => {
        try {
            setIsLoading(true);
            setError(null);

            // Check if device supports Google Play Services
            // Wrapped in timeout to prevent hangs on Android 16 (SDK 36)
            await Promise.race([
                GoogleSignin.hasPlayServices({
                    showPlayServicesUpdateDialog: true
                }),
                new Promise((_, reject) =>
                    setTimeout(() => reject(new Error('Play Services check timed out')), 10000)
                ),
            ]);

            // Trigger the sign-in flow
            // Note: removed { prompt: 'select_account' } — unsupported in v15 and can cause
            // silent failures on Android 16 (SDK 36) devices
            // Wrapped in timeout to prevent indefinite hangs on SDK 36
            const signInResult: any = await Promise.race([
                GoogleSignin.signIn(),
                new Promise((_, reject) =>
                    setTimeout(() => reject(new Error('Google Sign-In timed out. Please try again or use email login.')), 30000)
                ),
            ]);

            // Extract ID token (handling both old and new versions of the library)
            let idToken = signInResult.data?.idToken;
            if (!idToken) {
                // Fallback for older versions of google-signin
                idToken = signInResult?.idToken;
            }

            if (!idToken) {
                throw new Error('No ID token found');
            }

            // Create a Google credential with the token
            const googleCredential = GoogleAuthProvider.credential(idToken);

            // Sign in to Firebase with the credential
            const userCredential = await signInWithCredential(auth, googleCredential);
            const firebaseUser = userCredential.user;

            if (!firebaseUser) {
                setError('Firebase authentication failed');
                return null;
            }

            // Check if user exists in database (fetch isolated field to avoid downloading contacts)
            const checkRef = ref(database, `users/${firebaseUser.uid}/profile/createdAt`);
            const snapshot = await get(checkRef);
            const isNewUser = !snapshot.exists();

            // Create user profile if new user
            if (isNewUser) {
                const profileData = {
                    fullName: firebaseUser.displayName || '',
                    username: '', // Will be set during registration
                    phoneNumber: '', // Will be set during registration
                    email: firebaseUser.email || '',
                    avatar: 0, // Default avatar
                    isnewuser: true, // Kept in profile for login checks
                    photoURL: firebaseUser.photoURL || '',
                    providerId: 'google.com',
                    createdAt: new Date().toISOString(),
                };

                const statsData = {
                    streak: 0,
                    highestCompletedLevelCompleted: 0,
                    referrals: 0,
                    totalPoints: 0,
                };

                const metaData = {
                    isnewuser: true,
                };

                // Write to all subnodes atomically
                const updates = {};
                for (const [k, v] of Object.entries(profileData)) {
                    updates[`users/${firebaseUser.uid}/profile/${k}`] = v;
                }
                for (const [k, v] of Object.entries(statsData)) {
                    updates[`users/${firebaseUser.uid}/stats/${k}`] = v;
                }
                for (const [k, v] of Object.entries(metaData)) {
                    updates[`users/${firebaseUser.uid}/meta/${k}`] = v;
                }
                await update(ref(database), updates);
            }

            setError(null);
            return { user: firebaseUser, isNewUser };

        } catch (error: any) {
            // Enhanced logging for production debugging (SDK 36 / Android 16 issues)
            console.error('[GoogleSignIn] Full error:', JSON.stringify({
                code: error.code,
                message: error.message,
                name: error.name,
            }));

            let errorMessage = 'Sign-in failed. Please try again.';

            const code = error.code?.toString?.() ?? '';
            const msg = error.message?.toLowerCase?.() ?? '';

            if (code === 'auth/network-request-failed' || code === '7') {
                errorMessage = 'Network error. Check your internet connection.';
            } else if (code === 'auth/invalid-credential') {
                errorMessage = 'Authentication failed. Please try again.';
            } else if (code === '12501' || code === 'SIGN_IN_CANCELLED') {
                // User cancelled — not an error, don't show message
                return null;
            } else if (code === '10' || code === 'DEVELOPER_ERROR') {
                errorMessage = 'Google Sign-In is temporarily unavailable. Please use email login.';
                console.error('[GoogleSignIn] DEVELOPER_ERROR — SHA-1 mismatch or misconfiguration');
            } else if (code === '12500') {
                errorMessage = 'Google Sign-In failed. Please update Google Play Services.';
            } else if (msg.includes('timed out')) {
                // Timeout from our Promise.race wrapper — common on SDK 36
                errorMessage = 'Google Sign-In timed out. Please try again or use email login.';
                console.error('[GoogleSignIn] Timed out — likely Android 16 (SDK 36) legacy API hang');
            } else if (error?.message) {
                errorMessage = error.message;
            }

            setError(errorMessage);
            return null;
        } finally {
            setIsLoading(false);
        }
    };

    const signOut = async (): Promise<void> => {
        try {
            // 1. Revoke granted consent
            await GoogleSignin.revokeAccess();
            // 2. Sign out of Google SDK
            await GoogleSignin.signOut();
            // 3. Sign out of Firebase
            await auth.signOut();
        } catch (error) {
            // Silently handle sign out errors
        }
    };

    return {
        signInWithGoogle,
        signOut,
        isLoading,
        error,
        isReady
    };
};