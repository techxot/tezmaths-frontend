import * as Linking from 'expo-linking';
import AsyncStorage from '@react-native-async-storage/async-storage';

export class ReferralHandler {
    private static instance: ReferralHandler;

    public static getInstance(): ReferralHandler {
        if (!ReferralHandler.instance) {
            ReferralHandler.instance = new ReferralHandler();
        }
        return ReferralHandler.instance;
    }

    public async handleDeepLink(url: string): Promise<void> {
        try {
            const { queryParams } = Linking.parse(url);

            let referralCode = null;

            // Format 1: tezmaths://refer?code=USERNAME
            if (queryParams?.code) {
                referralCode = queryParams.code as string;
            }

            // Format 2: Play Store link with referrer parameter
            if (queryParams?.referrer) {
                const referrer = decodeURIComponent(queryParams.referrer as string);
                const match = referrer.match(/utm_campaign%3D([^%&]+)/);
                if (match) {
                    referralCode = match[1];
                }
            }

            if (referralCode) {
                await AsyncStorage.setItem('pendingReferralCode', referralCode);
                await AsyncStorage.setItem('referralTimestamp', Date.now().toString());
            }

        } catch (error) {
            console.error('Error handling deep link:', error);
        }
    }

    public async getPendingReferralCode(): Promise<string | null> {
        try {
            const code = await AsyncStorage.getItem('pendingReferralCode');
            const timestamp = await AsyncStorage.getItem('referralTimestamp');

            if (!code || !timestamp) return null;

            // Check if referral code is still valid (24 hours)
            const now = Date.now();
            const stored = parseInt(timestamp);
            const hoursDiff = (now - stored) / (1000 * 60 * 60);

            if (hoursDiff > 24) {
                await this.clearPendingReferralCode();
                return null;
            }

            return code;
        } catch (error) {
            console.error('Error getting pending referral code:', error);
            return null;
        }
    }

    public async clearPendingReferralCode(): Promise<void> {
        try {
            await AsyncStorage.removeItem('pendingReferralCode');
            await AsyncStorage.removeItem('referralTimestamp');
        } catch (error) {
            console.error('Error clearing referral code:', error);
        }
    }
}
