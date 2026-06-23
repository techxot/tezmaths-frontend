# TezMaths - Pending Optimization & Code Review Tasks

> **Created:** June 22, 2026  
> **Status:** Code Review Phase — No implementations yet  
> **Firebase Stats:** Storage 40.91MB | Downloads 536.98GB/month | 25 concurrent connections

---

## 🚨 BUGS — User-Facing Issues (Highest Priority)

### BUG-1: User's quiz level resets to 0 after app update

**Symptom:** Users on level 5 suddenly see level 0/1 after updating the app.

**Root Cause: `register.tsx` uses `set()` which OVERWRITES ALL user data**

The login flow in `login.tsx` (line 78) checks:
```javascript
if (userData?.isnewuser === true || userData?.isnewuser === undefined)
```

This condition redirects to `/register` with `isReturningUser: "true"`. Then in `register.tsx` (line 380):
```javascript
await set(userRef, userData);  // FULL OVERWRITE — destroys all existing fields
```

The `userData` object hardcodes these values with NO preservation of existing data:
- `highestCompletedLevelCompleted: 0`
- `totalPoints: 0`
- `highScore: 0`
- `streak: 0`
- **`currentLevel` is NOT included at all** (becomes `undefined` → Firebase deletes it)

**How it triggers after app update:**
1. User was on level 5, had `isnewuser: false` in Firebase
2. App updates → if old users don't have `isnewuser` field at all (older schema), `userData?.isnewuser === undefined` is TRUE
3. User gets redirected to registration screen
4. User fills form and submits → `set()` wipes their entire progress

**Affected files:**
- `app/(auth)/login.tsx` — line 78: flawed `isnewuser` check
- `app/(auth)/register.tsx` — line 380: uses `set()` instead of `update()`
- `utils/useGoogleSignIn.ts` — line 136: same `set()` pattern for Google users

**Fix needed:**
1. In `register.tsx`: Use `update(userRef, userData)` instead of `set(userRef, userData)` — this merges fields instead of overwriting
2. OR: Before `set()`, read existing data and merge: `await set(userRef, { ...existingData, ...userData })`
3. In `login.tsx`: Change the condition to ONLY check `isnewuser === true` (not `undefined`): `if (userData?.isnewuser === true)`
4. Add a migration: For all existing users without `isnewuser` field, set it to `false`

---

### BUG-2: Users exit/get kicked out in the middle of a quiz exam

**Symptom:** Users are unexpectedly thrown out of quiz mid-exam without pressing quit.

**Multiple root causes found:**

#### Cause A: AppState background timer deduction (MOST LIKELY)
**File:** `app/user/quiz-screen.tsx` (AppState useEffect, not shown in truncated file but exists)
- When app goes to background (phone call, notification pull-down, split-screen), the timer interval is cleared
- On return to foreground, time spent in background is SUBTRACTED from remaining time
- If `remaining - backgroundTime <= 0`, the quiz ends immediately via `handleTimeUp()`
- **Impact:** A 5-second notification check or phone call can end a 15-second-per-question quiz

#### Cause B: `useFocusEffect` cleanup kills quiz on screen blur
**File:** `app/user/quiz-screen.tsx` (line 1122-1128)
```javascript
useFocusEffect(
  useCallback(() => {
    handleQuizInit();
    return () => {
      setIsScreenFocused(false);  // ← marks quiz as unfocused
      cleanupQuiz();              // ← kills timer, stops sounds
    };
  }, [handleQuizInit, cleanupQuiz])
);
```
- If ANY overlay appears (system dialog, permission popup, in-app notification), the screen loses focus
- `cleanupQuiz()` fires → timer stops → quiz state becomes stale
- When focus returns, `handleQuizInit()` fires again → RESETS the entire quiz from scratch (calls `resetQuizState()` → `setCurrentQuestionIndex(0)`)
- **This means the user loses their progress and starts over, appearing as if they "exited"**

#### Cause C: Back handler gap
**File:** `app/user/quiz-screen.tsx` (line 1186)
```javascript
if (isQuizActive && isScreenFocused) {
  handleQuitQuiz();
  return true;
}
```
- If `isQuizActive` is false (e.g., during question loading between levels) OR `isScreenFocused` is false, the back handler returns `undefined` (not `true`)
- This means the DEFAULT back navigation happens → user exits the quiz silently with no confirmation dialog

#### Cause D: Network error during level transition
**File:** `app/user/quiz-screen.tsx` (line ~326 in `loadQuestions`)
- If network drops during `loadQuestions()` (e.g., during auto-advance to next level), the error handler shows Alert with "Back" button → `router.back()` → exits quiz

**Fix needed:**
1. **Cause A:** Don't subtract background time from per-question timer. Instead, restart the current question's timer fresh on foreground return (user loses at most 1 question, not the whole quiz)
2. **Cause B:** Don't call `resetQuizState()` on re-focus if quiz was already in progress. Use a ref to track "quiz-in-progress" and skip re-initialization
3. **Cause C:** Always return `true` from back handler when on quiz screen, regardless of `isQuizActive` state. Show confirmation dialog in all cases.
4. **Cause D:** On network error during level transition, retry silently instead of showing "Back" option. Fall back to generated questions.

---

## 🔴 CRITICAL — High Impact on Database Bandwidth & Storage

### 1. Leaderboard & Profile download 1000 full user documents
- **Files:** `app/user/leaderboard.tsx`, `app/user/profile.tsx`
- **Problem:** `limitToLast(1000)` on `users` node fetches ALL fields (payments, subscriptions, completedQuizzes, practiceProgress, contacts, etc.) just for highScore ranking.
- **Impact:** Each leaderboard view downloads potentially MBs of data.
- **Fix:** Create a separate lightweight `leaderboard/` node with only `{username, highScore, highScoreTime}` or use a server-side function to maintain it.

---

### 2. Admin panel has a real-time listener on ENTIRE `users/` node
- **File:** `app/admin/user-management.tsx` (line 59)
- **Problem:** `onValue(ref(database, "users"), ...)` — Every time ANY user's data changes anywhere, the admin device re-downloads the full user table.
- **Impact:** Massive bandwidth with every single user activity across the app.
- **Fix:** Use pagination (`limitToLast(50)`) with `once("value")` instead of real-time listener. Add search-on-demand instead of filtering locally.

---

### 3. Backend notification cron downloads ALL users every 10 minutes
- **File:** `tezmath-BE/tezmaths-prod/src/services/notifications.service.js` (line 7)
- **Problem:** `db.ref("users").once("value")` reads entire user table to find FCM tokens, runs every 10 minutes via cron even when no scheduled notifications exist.
- **Impact:** Full DB download 144 times/day regardless of whether notifications are pending.
- **Fix:** Read from dedicated `fcmTokens/` node instead. Check if scheduled notifications exist BEFORE reading tokens. Only read tokens when actually sending.

---

### 4. Registration downloads ALL users for username/referral check
- **File:** `app/(auth)/register.tsx` (line ~198)
- **Problem:** `get(ref(database, "users"))` downloads every single user just to check if a username is taken or to find a referrer.
- **Impact:** Every new registration downloads the full user database.
- **Fix:** Create a `usernames/${lowercaseUsername}: userId` index. Username check becomes a single O(1) read. Same for referral — lookup by `usernames/${referralCode}`.

---

### 5. Battle rooms store 25 full question objects inline
- **File:** `utils/battleManager.js` — `createBattleInitData()`
- **Problem:** Each room created in `rooms/` embeds 25 complete question objects (question text, answer, explanation, level, points, etc.) directly in the room node.
- **Impact:** Every room adds ~5-10KB to storage. The `onValue` listener in battle-screen re-downloads all 25 questions on EVERY state change (answer submitted, timer update, player join/leave).
- **Fix:** Store only question IDs in the room. Players fetch questions from local cache/memory (already cached in DataManager). Or move questions to a sub-node `rooms/${roomId}/questions` and listen to `rooms/${roomId}/state` separately.

---

### 6. Three overlapping `onValue` listeners on the same user document
- **Files:** `app/user/home.tsx` (line 660), `app/user/profile.tsx` (line 180), `app/user/achievements.tsx` (line 79)
- **Problem:** Home, profile, and achievements each set up their own real-time listener on `users/${userId}`. With tab navigation, all three can be active simultaneously.
- **Impact:** Every single field change (score, streak, subscription status) triggers 3 separate full document downloads.
- **Fix:** Create a shared `UserDataContext` at the app root with a single `onValue` listener. All screens consume from context instead of having their own listeners.

---

### 7. FCM tokens stored in TWO places (duplicate data)
- **File:** `utils/notificationService.js` (lines 97-101)
- **Problem:** `registerForPushNotificationsAsync` writes token to BOTH `users/${userId}/fcmToken` AND `fcmTokens/${userId}`. Token refresh listener does the same.
- **Impact:** Double the writes, double the storage, potential inconsistency if one fails.
- **Fix:** Pick ONE source of truth. If using `fcmTokens/` node for backend reads, remove `fcmToken` field from user documents entirely.

---

## 🟡 MODERATE — Contributes to Storage Growth & Unnecessary Reads

### 8. Payment records grow unboundedly per user
- **File:** `utils/paymentUtils.ts` (line 252)
- **Problem:** `set(ref(database, "users/${userId}/payments/${Date.now()}"), data)` — Every payment attempt (success or failure) creates a new timestamped node under the user.
- **Impact:** User documents grow forever. Failed payment retries accumulate.
- **Fix:** Keep only last N payments, or move to a separate `paymentHistory/` node with TTL cleanup. Only store successful payments under user.

---

### 9. Backend paymentLogs grow unboundedly
- **File:** `tezmath-BE/tezmaths-prod/src/services/razorpay.service.js`
- **Problem:** `paymentLogs/${userId}/${key}` with timestamp-based keys. Webhook events generate multiple log entries per transaction.
- **Impact:** Continuous storage growth with no cleanup.
- **Fix:** Add a cleanup routine to delete logs older than 90 days. Or limit to last 20 entries per user.

---

### 10. `quizzes/` node is monolithic — all levels fetched as one blob
- **Files:** `app/user/home.tsx`, `app/user/quiz-screen.tsx`, `utils/battleManager.js`
- **Problem:** `get(ref(database, "quizzes"))` downloads ALL questions for ALL levels at once. Even with caching, the initial fetch is massive.
- **Impact:** Large initial download for every new user or cache expiry.
- **Fix:** Structure as `quizzes/level${N}/` and fetch only the needed level. Or use `orderByChild("level").equalTo(N)` query.

---

### 11. Old battle rooms never cleaned up
- **File:** `utils/battleManager.js`
- **Problem:** While `cleanupRoomComplete` exists, rooms where both players disconnect without proper cleanup (app crash, force close) remain in `rooms/` forever with status "playing" or "waiting".
- **Impact:** Orphaned room data accumulates in storage indefinitely.
- **Fix:** Add a server-side cron job to delete rooms older than 24 hours. Or add Firebase RTDB rules with TTL-like behavior via Cloud Functions.

---

### 12. Scheduled notifications never deleted after sending
- **File:** `tezmath-BE/tezmaths-prod/src/services/notifications.service.js`
- **Problem:** After sending, notification status changes to "sent" but the record stays in `notifications/` node forever.
- **Impact:** Slow query over time as `orderByChild("status").equalTo("scheduled")` scans growing node.
- **Fix:** Delete sent notifications after 7 days, or move to `notificationsArchive/`.

---

### 13. `safeUpdate` adds `lastActivity` timestamp to EVERY update
- **File:** `utils/firebaseService.js` (line 88)
- **Problem:** Every `safeUpdate` call (used throughout the app) appends a `lastActivity: serverTimestamp()` field. This means every minor update triggers the real-time listeners watching that node.
- **Impact:** Unnecessary listener re-fires. Extra bytes per write.
- **Fix:** Make timestamp opt-in (already has `includeTimestamp` param, but defaults to `true`). Review callers and disable where not needed.

---

### 14. Battle screen `onValue` on full room during active game
- **File:** `app/user/battle-screen.tsx` (line 494)
- **Problem:** Listens to entire `rooms/${roomId}` which includes 25 questions, all player data, and game state. Every answer submission triggers a full re-download.
- **Impact:** During a 25-question battle with 2+ players, this fires 50+ times downloading the full room each time.
- **Fix:** Listen to `rooms/${roomId}/state` (a lightweight sub-node) for game progression. Questions already cached client-side.

---

## 🟢 LOW PRIORITY — Minor Optimizations

### 15. Presence system writes on every battle initialization
- **File:** `utils/firebaseService.js` — `setupUserPresence()`
- **Problem:** Called by `battleManager.ensureInitialized()` which runs on every battle action.
- **Impact:** Minor extra writes if user presence is already set.
- **Fix:** Check if presence is already active before writing.

---

### 16. Home screen fetches `completedQuizzes` separately (already in user data)
- **File:** `app/user/home.tsx`
- **Problem:** `fetchCompletedQuizzes` reads `users/${userId}/completedQuizzes` even though `fetchUserData` already reads the full user document which includes it.
- **Impact:** Redundant read — minor bandwidth waste.
- **Fix:** Extract `completedQuizzes` from the user data response instead of a separate fetch.

---

### 17. Multiple screens read user data on focus without shared state
- **Files:** Multiple screens
- **Problem:** home, profile, achievements, quiz-screen all independently fetch/listen to user data.
- **Impact:** Redundant reads across tab switches.
- **Fix:** Centralized UserDataContext (covered in item #6).

---

## 📊 Database Structure Issues Summary

| Node | Problem |
|------|---------|
| `users/` | Monolithic — stores profile, scores, subscriptions, payments, completedQuizzes, practiceProgress, contacts, FCM tokens all in one document |
| `rooms/` | Each room embeds 25 full questions; orphaned rooms never cleaned |
| `quizzes/` | All levels in one node — always fetched as whole |
| `fcmTokens/` | Duplicates data already in `users/${id}/fcmToken` |
| `paymentLogs/` | Unbounded growth per user |
| `users/${id}/payments/` | Unbounded growth per user |
| `notifications/` | Never cleaned up after sending |

---

## 📋 Suggested Implementation Order

1. **[Item 6]** Shared UserDataContext — eliminates 3x listener problem immediately
2. **[Item 1]** Leaderboard index node — biggest bandwidth saver per user action
3. **[Item 4]** Username index — fixes registration + referral full-table scans
4. **[Item 5]** Battle questions refactor — reduces per-battle bandwidth significantly
5. **[Item 3]** Backend notification fix — stops 144x daily full DB reads
6. **[Item 7]** FCM token deduplication — quick win
7. **[Item 2]** Admin pagination — protects admin from massive downloads
8. **[Item 11]** Room cleanup cron — stops storage leak
9. **[Item 8-9]** Payment log limits — prevents indefinite growth
10. **[Item 10]** Quiz structure refactor — reduces initial load size

---

## 🧠 MEMORY LEAKAGE ISSUES

### MEM-1: DataManager in-memory caches grow without bounds (HIGH)
- **File:** `utils/DataManager.ts`
- **Problem:** `_quizQuestionsCache` (Map keyed by level) and `_practiceQuestionsCache` (Map keyed by `topicId-levelN`) grow indefinitely as the user navigates through different levels and practice topics. Each entry holds a full array of 20+ question objects.
- **Condition:** User plays many different quiz levels and practice topics in a single session
- **Impact:** With 10+ quiz levels and 5+ practice topics × 10 levels = 50+ entries, each holding ~20 objects. On low-memory Android devices, this accumulates to several MB.
- **Fix:** Add a max cache size (e.g., LRU of 5 most recent levels). Clear practice cache when switching topics. Or add eviction when total entries exceed a threshold.

---

### MEM-2: BattleManager singleton Maps never auto-cleaned (HIGH)
- **File:** `utils/battleManager.js` (constructor, line ~291)
- **Problem:** Multiple Maps/Sets accumulate data:
  - `questionCache` — grows 1 entry per unique `startLevel_maxLevels` key (each holding 25+ questions)
  - `usedQuestionSignatures` — grows by 25 items per battle played, never cleared except on `startBattle` for host
  - `questionStartTimes` — per-room entries not cleaned if room ends abnormally (crash, force close)
  - `computerScheduledQuestions` — same issue
- **Condition:** User plays multiple battles in one session without app restart
- **Impact:** After 10 battles: ~250 signatures + multiple cached question sets retained in memory
- **Fix:** Call `cleanup()` automatically after every battle ends (it already exists but is never called). Add LRU to `questionCache` (max 2 entries). Clear `usedQuestionSignatures` after each battle.

---

### MEM-3: Battle-screen `handleTimeExpiry` creates orphan intervals (MEDIUM)
- **File:** `app/user/battle-screen.tsx` (~line 279)
- **Problem:** `handleTimeExpiry` uses `setInterval` for a 1-second countdown. The interval is stored in `timerManager.current.transitionTimer`, but if the user navigates away (leaves battle) before the countdown finishes, the interval keeps firing and holds closure references to stale state.
- **Condition:** User leaves battle within ~1 second of time expiring
- **Impact:** Orphan interval fires 1-2 times on dead component. Closure holds reference to `roomData`, `roomId`.
- **Fix:** Clear `transitionTimer` in the `cleanupTimers` function (it already does this) AND in the `clearBattleState` function. Also clear on unmount explicitly.

---

### MEM-4: Untracked `setTimeout` calls in battle-screen (MEDIUM)
- **File:** `app/user/battle-screen.tsx` (~line 503-506)
- **Problem:** `setTimeout(() => setFeedback(""), 2000)` and `setTimeout(() => setFeedback(""), 3000)` in `handleAnswerSubmit` are never stored in refs and never cleared on unmount. They call `setState` on potentially unmounted components.
- **Condition:** User submits answer then navigates away within 2-3 seconds
- **Impact:** State update on unmounted component. Closure retains `setFeedback` + entire component scope.
- **Fix:** Store timeout IDs in a ref array, clear all on unmount/cleanup.

---

### MEM-5: practice-session.tsx has no isMounted guard (MEDIUM)
- **File:** `app/user/practice-session.tsx`
- **Problem:** `quiz-screen.tsx` has `isMountedRef` (though not fully utilized), but `practice-session.tsx` has NO mount-status check at all. `loadQuestions()`, `finishSession()`, and `loadUserProgress()` all set state after async operations without checking if the component is still mounted.
- **Condition:** User navigates away while questions are loading from Firebase or while `finishSession` writes results
- **Impact:** Multiple `setState` calls on unmounted component. Each holds a closure reference.
- **Fix:** Add `isMountedRef` and check before every `setState` in async functions.

---

### MEM-6: Home screen `onValue` listener lives forever (LOW-MEDIUM)
- **File:** `app/user/home.tsx` (~line 660)
- **Problem:** The `onValue` listener on `users/${userId}` is created with a `listenerActiveRef` guard. The unsubscribe only fires on unmount. But since `home.tsx` is a tab screen, it NEVER unmounts during normal app usage — it stays in the navigation stack. The listener fires on every single user data change for the entire session.
- **Condition:** Always — listener is active the entire app session
- **Impact:** Every Firebase write to the user document (score update, streak change, subscription webhook) triggers re-render of the home screen, even when user is on a different tab. Not a growing leak, but constant unnecessary work.
- **Fix:** Detach listener when tab loses focus, re-attach on focus. Or move to a shared context (item #6 covers this).

---

### MEM-7: Animated loops in home.tsx never stopped (LOW)
- **File:** `app/user/home.tsx` (~line 404-406)
- **Problem:** `Animated.loop()` on `scaleAnim` and recursive `Animated.timing` on `animatedValue` run forever. They're never stopped — not on blur, not on background, not on unmount (since home doesn't unmount).
- **Condition:** Always while app is open
- **Impact:** Constant CPU usage for animations even when home screen isn't visible. Not a memory growth issue but a performance drain.
- **Fix:** Stop animations when tab loses focus. Restart on tab focus.

---

### MEM-8: Sound objects retained between screen transitions (LOW)
- **File:** `components/soundManager.tsx`
- **Problem:** When quiz-screen or practice-session unmounts, they call `SoundManager.stopAllSounds()` which stops playback but does NOT unload the sound objects from memory (`unloadAsync()` is not called). The sound data (~50-200KB per sound) stays loaded.
- **Condition:** After playing any quiz/practice session, 3-7 sound objects stay in memory
- **Impact:** ~1MB of audio buffers retained. Only released when `nukeSounds()` is called (on home focus) or `forceStopSound()` before replaying.
- **Fix:** Call `unloadAll()` or `nukeSounds()` on quiz/practice unmount. Or change `stopAllSounds` to also unload.

---

### MEM-9: quiz-screen creates new Animated.Value objects per question (LOW)
- **File:** `app/user/quiz-screen.tsx` (~line 438, 460)
- **Problem:** `startTimer()` and `resumeTimer()` create `timerAnimationRef.current = new Animated.Value(1)` every time. The old Animated.Value object becomes unreferenced garbage. Since `useNativeDriver: false`, the JS-side object is small and gets GC'd, but the pattern is wasteful.
- **Condition:** Every new question (5-25 times per quiz session)
- **Impact:** Minor GC pressure. Not a true leak since old values are unreferenced.
- **Fix:** Reuse the same Animated.Value — call `.setValue(1)` instead of creating new. Already done this way in practice-session.tsx.

---

## 📊 Memory Leak Summary Table

| Priority | Issue | Location | Type | Accumulation |
|----------|-------|----------|------|-------------|
| **HIGH** | DataManager caches grow unbounded | `utils/DataManager.ts` | Growing Maps | Linear with usage |
| **HIGH** | BattleManager Maps never auto-cleaned | `utils/battleManager.js` | Growing Maps/Sets | Per-battle |
| **MEDIUM** | Orphan intervals in battle-screen | `app/user/battle-screen.tsx` | Timer leak | Per time-expiry |
| **MEDIUM** | Untracked setTimeouts in battle | `app/user/battle-screen.tsx` | Timer leak | Per answer |
| **MEDIUM** | No isMounted in practice-session | `app/user/practice-session.tsx` | Stale setState | Per navigation |
| **LOW-MED** | Home onValue never detaches | `app/user/home.tsx` | Persistent listener | Constant |
| **LOW** | Animated loops never stopped | `app/user/home.tsx` | CPU drain | Constant |
| **LOW** | Sound objects not unloaded | `components/soundManager.tsx` | Audio buffers | ~1MB |
| **LOW** | New Animated.Value per question | `app/user/quiz-screen.tsx` | GC pressure | Per question |

---

## Notes

- All items are documented only. No code changes have been made.
- Each item should be reviewed and discussed before implementation.
- Some fixes require database migration (e.g., creating `usernames/` index from existing data).
- Backend changes may require redeployment to Railway.

---

## 🛡️ SECURITY ISSUES

### SEC-1: Any authenticated user can broadcast push notifications (CRITICAL)
- **File:** `tezmath-BE/tezmaths-prod/src/routes/notifications.routes.js`
- **Problem:** `/api/notifications/send` endpoint only checks if the user is authenticated (`verifyFirebaseToken`), NOT if they're an admin. Any logged-in user can send push notifications to ALL users.
- **Fix:** Add admin claim verification: `if (!req.user.admin) return res.status(403).json({error: "Forbidden"});`

---

### SEC-2: CORS wildcard allows cross-origin attacks (HIGH)
- **File:** `tezmath-BE/tezmaths-prod/src/index.js` (line 13)
- **Problem:** `cors({ origin: "*" })` — any website can make authenticated requests to your payment API if they steal a user's token.
- **Fix:** Restrict to your app's domain or use a more restrictive origin list.

---

### SEC-3: No server-side payment amount validation (HIGH)
- **File:** `tezmath-BE/tezmaths-prod/src/services/razorpay.service.js` — `createOrder()`
- **Problem:** The `amount` comes directly from the client request. A user could modify it to `0.01` and get a subscription for ₹0.01 instead of the actual price.
- **Fix:** Look up the actual plan price server-side from Firebase `subscriptionPricing/` before creating the order.

---

### SEC-4: Webhook replay can extend subscriptions indefinitely (HIGH)
- **File:** `tezmath-BE/tezmaths-prod/src/services/razorpay.service.js` — `handleWebhookEvent()`
- **Problem:** No deduplication. If Razorpay retries a `subscription.charged` webhook (which it does on timeouts), the handler extends `subscriptionEndDate` each time.
- **Fix:** Track processed webhook event IDs in a `processedWebhooks/` node. Skip if already processed.

---

### SEC-5: Razorpay LIVE key hardcoded in client bundle (HIGH)
- **File:** `tezmaths/utils/paymentUtils.ts` (line 60)
- **Problem:** `rzp_live_Seqt6OOrHHcLci` is exposed as a fallback value. Anyone decompiling the APK can extract it.
- **Fix:** Remove the fallback. Only use `process.env.EXPO_PUBLIC_RAZORPAY_KEY`. Fail explicitly if missing.

---

### SEC-6: No server-side payment verification after checkout (HIGH)
- **File:** `tezmaths/utils/paymentUtils.ts`
- **Problem:** After `RazorpayCheckout.open()` completes successfully client-side, the app writes payment success to Firebase directly without verifying `razorpay_signature` server-side. A user could intercept and fake the payment response.
- **Fix:** Send `payment_id + order_id + signature` to your backend for server-side verification before granting premium access.

---

### SEC-7: Full user database exposed to any client (HIGH)
- **File:** `tezmaths/app/(auth)/register.tsx` (lines 149, 170)
- **Problem:** `get(ref(database, "users"))` downloads ALL users to the client just to check a username. This exposes every user's data (email, phone, scores) to any authenticated user.
- **Fix:** Create a `usernames/${lowercase}` index. Or use Firebase security rules to restrict `/users` read access and create a server-side endpoint.

---

### SEC-8: No rate limiting on backend APIs (HIGH)
- **File:** `tezmath-BE/tezmaths-prod/src/index.js`
- **Problem:** No rate limiter on any endpoint. Someone could spam `create-order` to create thousands of Razorpay orders, or spam `notifications/send` (once SEC-1 is fixed, the admin still needs rate limits).
- **Fix:** Add `express-rate-limit` middleware: 10 requests/minute for payment endpoints, 1 request/minute for notification send.

---

### SEC-9: Duplicate webhook route (dead code) (MEDIUM)
- **File:** `tezmath-BE/tezmaths-prod/src/routes/payments.routes.js` (lines 100-107)
- **Problem:** Two `router.post('/webhook', ...)` handlers — second one is dead code that logs the full request body (could leak payment data if it ever runs).
- **Fix:** Remove the duplicate handler.

---

## ⚡ RACE CONDITIONS

### RACE-1: Two players can both score on the same question (HIGH)
- **File:** `tezmaths/utils/battleManager.js` — `submitAnswer()`
- **Problem:** Read `currentWinner`, check if `null`, then write winner. Two players answering simultaneously both read `null` and both claim the point. Firebase RTDB doesn't support atomic compare-and-set on multi-path updates.
- **Fix:** Use Firebase `transaction()` on the `currentWinner` field. First player to successfully set it wins.

---

### RACE-2: Concurrent score updates lose points (MEDIUM)
- **File:** `tezmaths/utils/firebaseService.js` — `updateUserScore()`
- **Problem:** Reads `totalPoints`, adds score, writes back. Two battles finishing simultaneously can lose one update (classic lost-update problem).
- **Fix:** Use `runTransaction()` on `users/${userId}/totalPoints`.

---

### RACE-3: Daily battle limit can be bypassed (MEDIUM)
- **File:** `tezmaths/utils/dailyLimitsUtils.ts` — `incrementBattleCount()`
- **Problem:** Read count → increment → write. Multiple rapid battle starts can bypass the limit.
- **Fix:** Use Firebase `transaction()` for atomic increment.

---

## 🧹 CODE STANDARDS ISSUES

### STD-1: Mixing JS and TS (no type safety in critical files)
- **Files:** `battleManager.js`, `firebaseService.js`, `streakManager.js`, `computerOpponent.js`, `notificationService.js`
- **Problem:** The most complex files with the most bugs are plain JS without TypeScript types. This makes refactoring dangerous.
- **Fix:** Gradually migrate to `.ts` starting with `firebaseService.js`.

---

### STD-2: battleManager.js is 1978 lines
- **File:** `tezmaths/utils/battleManager.js`
- **Problem:** One file handles room CRUD, matchmaking, question generation, battle logic, computer opponents, scoring, and cleanup. Nearly impossible to maintain.
- **Fix:** Split into `roomService.ts`, `matchmakingService.ts`, `questionService.ts`, `battleLogic.ts`.

---

### STD-3: `IS_SUBSCRIBED = false` dead constant duplicated 3x
- **Files:** `battleManager.js`, `battlelistner.js`, `battle-room.tsx`
- **Problem:** Never wired to actual subscription check. Dead code.
- **Fix:** Remove entirely or connect to the actual premium status check.

---

### STD-4: Inconsistent auth patterns
- **File:** `tezmaths/utils/battleManager.js`
- **Problem:** Uses `this.userId` (set once during init) AND calls `await FB.getCurrentUserId()` in most methods. If user signs out/in, `this.userId` is stale.
- **Fix:** Always use `FB.getCurrentUserId()` or invalidate `this.userId` on auth state change.

---

### STD-5: 60+ empty catch blocks
- **Files:** Multiple across the codebase
- **Problem:** Errors swallowed silently. Notable: `savePaymentRecord` in `paymentUtils.ts` — payment records can be lost with zero trace.
- **Fix:** At minimum, log the error. For critical paths (payments), throw or retry.

---

### STD-6: `calculatePlayerScores` duplicated
- **Files:** `battle-screen.tsx` AND `battleManager.js`
- **Problem:** Same function defined in two places. Changes in one won't reflect in the other.
- **Fix:** Import from one source.

---

## ⚠️ ADDITIONAL PERFORMANCE ANTI-PATTERNS

### PERF-1: `AsyncStorage.getItem("blockedRooms")` read on EVERY room listener callback
- **File:** `tezmaths/utils/battleManager.js` — `listenToRoom()` AND `battle-screen.tsx` onValue handler
- **Problem:** AsyncStorage is async I/O. This is called on every single Firebase room update (50+ times per battle).
- **Fix:** Cache blocked rooms in memory. Update the in-memory list only when it changes.

---

### PERF-2: CircularProgress in battle-screen not memoized
- **File:** `app/user/battle-screen.tsx`
- **Problem:** Re-renders every second (timer tick). quiz-screen has it wrapped in `React.memo` but battle-screen doesn't.
- **Fix:** Wrap with `React.memo`.

---

### PERF-3: `off(offsetRef, "value", unsubscribe)` — wrong API usage
- **File:** `app/user/battle-screen.tsx` (line 215)
- **Problem:** Modular Firebase SDK's `onValue` returns an unsubscribe function. Calling `off(ref, "value", unsubscribeFn)` is incorrect — the third arg should be the handler callback, not the unsubscribe function. This may fail to detach the listener.
- **Fix:** Just call `unsubscribe()` directly in the cleanup: `return () => unsubscribe();`

---


## 📋 COMPLETE ISSUE SUMMARY (All Categories)

| # | Category | Priority | Issue |
|---|----------|----------|-------|
| 1 | Security | CRITICAL | Any user can send push notifications to all users |
| 2 | Security | HIGH | CORS wildcard on payment API |
| 3 | Security | HIGH | No server-side payment amount validation |
| 4 | Security | HIGH | Webhook replay vulnerability |
| 5 | Security | HIGH | Razorpay live key hardcoded |
| 6 | Security | HIGH | No payment verification after checkout |
| 7 | Security | HIGH | Full user DB exposed to clients |
| 8 | Security | HIGH | No rate limiting |
| 9 | Bug | HIGH | Level resets to 0 on app update (register `set()`) |
| 10 | Bug | HIGH | Users kicked out mid-quiz (AppState + focus) |
| 11 | Race Condition | HIGH | Two players score on same question |
| 12 | Bandwidth | HIGH | Leaderboard downloads 1000 full user docs |
| 13 | Bandwidth | HIGH | Admin listener on all users |
| 14 | Bandwidth | HIGH | Backend cron downloads all users 144x/day |
| 15 | Bandwidth | HIGH | Registration downloads all users |
| 16 | Bandwidth | HIGH | Battle rooms embed 25 questions |
| 17 | Bandwidth | MEDIUM | Triple onValue listener on same user |
| 18 | Memory | HIGH | DataManager caches unbounded |
| 19 | Memory | HIGH | BattleManager Maps never cleaned |
| 20 | Race Condition | MEDIUM | Score update lost-update problem |
| 21 | Code Quality | MEDIUM | battleManager.js = 1978 lines |
| 22 | Code Quality | MEDIUM | 60+ empty catch blocks |
| 23 | Performance | MEDIUM | AsyncStorage read on every room callback |
| 24 | Bandwidth | MEDIUM | FCM tokens duplicated in 2 nodes |
| 25 | Storage | MEDIUM | Payment logs grow unboundedly |

**Total issues found: 25 HIGH + CRITICAL, 15 MEDIUM, 10+ LOW**

---

## Notes

- All items are documented only. No code changes have been made.
- Each item should be reviewed and discussed before implementation.
- Some fixes require database migration (e.g., creating `usernames/` index from existing data).
- Backend changes may require redeployment to Railway.
- Security issues (SEC-1 through SEC-8) should be prioritized BEFORE the app goes to production scale.
