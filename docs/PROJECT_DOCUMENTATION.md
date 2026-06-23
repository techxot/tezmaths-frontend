
1. INTRODUCTION

TezMaths is a speed mathematics learning mobile application for Android. It offers free and premium tiers with subscriptions processed through Razorpay. The stack consists of a React Native (Expo) mobile app and a Node.js Express backend hosted on Railway, with Firebase for authentication and database.


2. ENVIRONMENTS

2.1 Source Code Repositories
    Azure DevOps (Primary):
        Frontend: https://dev.azure.com/techxot/TezMaths/_git/Tezmaths%20FE
        Backend: https://dev.azure.com/techxot/TezMaths/_git/Tezmaths%20BE

2.2 Production Backend
    Hosting: Railway
    URL: https://tezmaths-prod.up.railway.app
    Health Check: https://tezmaths-prod.up.railway.app/health
    Purpose: Handles payment creation, Razorpay webhook processing, and push notifications.

2.2 Firebase
    Project: tezmathsinnovations
    Console: https://console.firebase.google.com/project/tezmathsinnovations
    Purpose: User authentication, realtime database, cloud messaging, storage.

2.3 Razorpay
    Mode: Live
    Dashboard: https://dashboard.razorpay.com
    Purpose: Payment processing and recurring subscription mandates.

2.4 Google Play Store
    Console: https://play.google.com/console
    Package: com.tezmathsteam.tezmaths
    Current Version: 2.0.2 (versionCode 33)


3. ACCOUNTS AND CREDENTIALS

3.1 Login Accounts

h

3.2 Firebase Client SDK (public, in app source code)
    API Key: AIzaSyBGfk9QuJ7MIwtO3N0dUVUl8J9fHHxtx0Q
    Project ID: tezmathsinnovations
    Database URL: https://tezmathsinnovations-default-rtdb.asia-southeast1.firebasedatabase.app
    Messaging Sender ID: 235143806197

3.2 Firebase Admin SDK (Railway environment variables)
    FIREBASE_PROJECT_ID: tezmathsinnovations
    FIREBASE_CLIENT_EMAIL: (from service account JSON)
    FIREBASE_PRIVATE_KEY: (from service account JSON)
    FIREBASE_DATABASE_URL: https://tezmathsinnovations-default-rtdb.asia-southeast1.firebasedatabase.app

3.3 Razorpay (Railway environment variables)
    RAZORPAY_KEY_ID: rzp_live_Seqt6OOrHHcLci
    RAZORPAY_KEY_SECRET: (from Razorpay Dashboard, Settings, API Keys)
    RAZORPAY_WEBHOOK_SECRET: (from Razorpay Dashboard, Settings, Webhooks)

3.4 Google Sign-In
    Web Client ID: 235143806197-1k7eq1jcq6gc5h6th0opmvtm03gqt7gs.apps.googleusercontent.com

3.5 Play Store Upload Keystore
    File: credentials/android/keystore.jks
    Keystore Password: 9a9f9cbad959f06788140a5064608035
    Key Alias: 358196b81a12b79b525030e3b11c13d0
    Key Password: 292e4c6a9a78bab3602ec55d5537dad1
    Upload Key SHA-1: 10:06:C0:53:E6:AC:23:96:1E:38:71:FA:D5:D9:33:14:8C:4D:A5:3F
    App Signing Key SHA-1 (Google managed): 46:71:B4:60:69:B7:1A:58:8E:10:A9:36:18:41:EA:33:C7:63:62:CA

Both SHA-1 values must be registered in Firebase Console under the Android app fingerprints for Google Sign-In to work.


4. RAZORPAY CONFIGURATION

4.1 Webhook URL
    Active: https://tezmaths-prod.up.railway.app/api/payments/webhook
    Old (disabled): https://tezmaths-backend.autobuysell.in/api/payments/webhook

The webhook URL must always point to your active backend. After payment, Razorpay sends a POST request to this URL. The backend receives it and writes isPremium: true to Firebase. Without a working webhook, payment is collected but premium features do not unlock.

Update location: Razorpay Dashboard, Settings, Webhooks.

4.2 Subscription Plans
    Monthly: plan_SeriuXFlLE4J99 (34 INR/month)
    Annual: plan_SerjnlI9cCblOD (152 INR/year)

4.3 UPI AutoPay Supported Handles

PhonePe UPI handles (@ybl, @ibl, @axl) have limited support for Razorpay UPI AutoPay mandates. As per Razorpay's supported handles documentation, these handles do not support mandates above 15,000 INR. Additionally, in our testing, mandate creation using these PhonePe UPI handles failed even for lower-value amounts (e.g., 34 INR). Therefore, PhonePe UPI handles should not be relied upon for UPI AutoPay mandate creation.

We recommend using supported UPI handles such as @okhdfcbank, @okicici, @okaxis, @oksbi, @paytm, @apl, or @yapl for recurring payments.

Note: This limitation applies only to UPI AutoPay (Recurring Payments/Mandates) and does not affect standard one-time UPI transactions.


5. LOCAL DEVELOPMENT SETUP

5.1 Prerequisites

    Frontend:
        Node.js 20.x (https://nodejs.org)
        npm (comes with Node.js)
        Java 17 (required for Android Gradle builds)
        Android Studio (for Android SDK, emulator, and build tools)
        Git
        EAS CLI (optional): npm install -g eas-cli

    Backend:
        Node.js 20.x
        npm

5.2 Frontend
    cd c:\projects\tezmaths-full\tezmaths
    npm install
    npx expo start

5.2 Backend
    cd c:\projects\tezmaths-full\tezmath-BE\tezmaths-prod
    npm install
    node src/index.js

5.3 Tech Stack
    Mobile: React Native 0.79.6, Expo SDK 53, Expo Router, NativeWind, Zustand
    Backend: Node.js, Express
    Auth: Firebase Auth, Google Sign-In
    Database: Firebase Realtime Database
    Payments: Razorpay (react-native-razorpay)
    Ads: Google AdMob
    Notifications: Firebase Cloud Messaging


6. BUILD AND PUBLISH

6.1 Before Every Build
    Increment versionCode in both app.json and android/app/build.gradle.

6.2 Build Release AAB
    cd c:\projects\tezmaths-full\tezmaths\android
    .\gradlew clean
    .\gradlew bundleRelease

    Output: android\app\build\outputs\bundle\release\app-release.aab

6.3 Publish to Play Store
    1. Open Google Play Console, navigate to Tez Maths
    2. Go to Test and release, then Production
    3. Create new release, upload the AAB file
    4. Add release name and release notes
    5. Click Next, review warnings
    6. Start rollout to Production (100%)
    7. Go to Publishing Overview, click Send changes for review
    8. Wait for Google approval (few hours to one day)


End of Document
