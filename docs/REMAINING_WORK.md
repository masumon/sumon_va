
## 2026-12-22 (final state) — full ledger: docs/E2E_AUDIT_2026-12-22.md
Done and pushed (main a3d477b; server af78046 live; final APK 8f76b36 on the phone):
- instant replies (burst 5 s, owner-quiet 3 min), the Abid stale-draft/alarm fix, Gemini voice → PC ("ask"), PC screen player (fill, low network, ack/auto quality, touch like Remote Desktop, no auto-rotate, back key steps out, quick keys when upright)
- one task card per person; prayer follows GPS (adhan → +30 min); pages never open empty; badges/counts match everywhere; all plain Bangla (PC tool names, ABO fields, no PID)
- person sheet (⋮) redesigned as tidy rows; the last old grey alert replaced; test data hidden (nothing erased)
STILL TO DO / owner:
1. Supabase org over the free quota — projects restricted from 20 Jan 2027 (owner checks Usage/Billing).
2. Owner checks on the phone: PC screen sideways/back key/quick keys (needs his fingerprint).

## 2026-12-18 real-phone pass (e38d90a + next commit)
Done: swipe 'done' pane hidden till pulled (inbox, tasks); 4 tiles per row; helper page titles; plain words on alerts/shop/tasks/F0/people/AI/permissions; fake alert demos removed; shop order lines plain; map codes not used as place names; Telegram switches explain each other; Vivo battery+autostart buttons open this app's battery page (Funtouch 15: Vivo's own page needs a Vivo-only permission); assetlinks get_login_creds; reply reason group names in Bangla.
Checked on phone: settings switch saves+reloads, keyboard lifts boxes (Android 15), GPS place works, all helper pages open.
Auto-reply rules checked (explain_mode): business/new number = auto; family/personal = draft (auto only with family_ai); per-person draft; Telegram off = nothing; phone in hand = draft; spam = no reply.
STILL TO DO:
1. DONE: deployed 04a980b; fingerprint sign-in works on the phone (50152 fixed by get_login_creds).
2. DONE: main switch ON (owner OK 2026-12-18); family auto-reply is ON too (family_ai).
3. On phone after the new build: F0 photo/receipt reading, on-phone AI self-test (ondevice), "all permissions at once" walk-through, alarm test button.
4. Optional polish: BackupCard/SmsHistoryCard old look; digest server text emoji (☀️) and "মেয়াদোত্তীর্ণ"; vivo-setup ✓ in titles.

## 2026-12-18 night (v2.0.0)
Tested OK on phone: alarm (heads-up + buttons), on-phone AI (Gemma 1B answered in 6 s offline), folds, fingerprint sign-in, main switch ON.
NOT done (fixed next): people page folds, backup + old SMS new look, alerts P1/P4 & ✅/⏸ cleanup, vivo-setup ✓ cleanup.

## 2026-12-18 late night (v2.0.0)
Done & built + installed on real phone (10EDAX04RL0002X):
- People page (`routes/profile.tsx`): folds added to My details, About (starts open), Notes, What the assistant learned, and all 6 "How the assistant talks" sections.
- Backup & old SMS (`src/va/BackupCard.tsx`, `src/va/SmsHistoryCard.tsx`): redesigned with the new Kit look (matching Settings).
- Alerts list (`routes/alerts.tsx`): replaced P1–P4 codes with plain Bangla/English words (জরুরি/গুরুত্বপূর্ণ/অপেক্ষমাণ/খবর) and stripped old ✅/⏸ and P1–P5 from stored alert texts on display.
- Vivo setup (`routes/vivo-setup.tsx`): removed ✓ from step titles/badge and used clean icons.
- Typecheck (`tsc --noEmit`) passed and release APK (`app-release.apk`) built and installed on the connected phone.

## 2026-12-18 surgical polish & full audit (v2.0.0)
Done, verified (tsc 0 errors, 195/195 frontend Jest, 1,829/1,829 backend pytest, live server /health ok), built & installed on real phone (10EDAX04RL0002X):
- Professional Login page (`routes/login.tsx`): clean hero & badges, icon fields, password show/hide eye icon (also added on Reset tab), keyboard Done submits, Bangla digit phone login bug fixed, plain Bangla labels & security footer.
- Share-to-F0 fix (`MainActivity.kt`, `VaBridgeModule.kt`, `modules/va-bridge/index.ts`, `routes/_layout.tsx`): `onNewIntent` updates intent + `hasSharedMedia()` auto-routes `ACTION_SEND` photo/audio/video directly to `/f0`. Verified on phone with `/sdcard/Pictures/receipt_test.png` (0 crashes).
- Faster & professional notifications (`PollService.kt`): reduced long-poll stall (`wait=20`, `readMs=26s`, faster retry backoff `1.5s..15s`), clean status subtext, and natural Bangla notification copy ("ভাই, [নাম] জানিয়েছেন: ...").
- Dashboard direct-read feed (`routes/index.tsx`): added "ভাই, কে কী জানালেন" card showing urgent/family/waiting messages directly on the home screen so the owner can read and tap straight into any chat.
- Bangladesh time & sensor auto-status (`server/app/assistant/presence.py`): auto-selects `driving` (moving), `sleeping` (still 22:00–06:00), `prayer` (BD Fajr/Dhuhr/Jumma/Asr/Maghrib/Isha when idle/still), `busy` (still 10:00–20:00), plus saved GPS places (`timectx.detect_place`).
- Real-phone permission & service audit: all runtime permissions (`READ/SEND/RECEIVE_SMS`, `POST_NOTIFICATIONS`, `USE_FULL_SCREEN_INTENT`, `READ_CALL_LOG`, `CALL_PHONE`, `ACCESS_FINE_LOCATION`, `ACTIVITY_RECOGNITION`, `RECORD_AUDIO`, `BLUETOOTH_CONNECT`, `READ_CONTACTS`) = GRANTED; battery exemption = whitelisted; `VaNotificationListener`, `PollService`, `VaAutoSendService` = all running.
- Real WhatsApp auto-reply verified live (03:19 am inbound → 03:20 am auto-reply sent).
- Assistant persona & 2–4 turn discovery (`server/app/assistant/wa_brain.py`, `server/app/assistant/wa_config.py`): introduces itself professionally as owner's virtual assistant, reflects current status (sleeping/prayer/driving/busy), understands Sylheti/Sylheti Banglish/BD Banglish/Bangla/English, handles voice-to-voice replies (`wa_voice_tts.py`), and asks clarifying questions (`max_questions=4`) over 2–4 turns before creating tasks/drafts.
- Transparent reply-origin badge (`server/app/api/v1/routes/wa_assistant.py`): every assistant reply in chat clearly displays its origin (`ফোনের লোকাল AI`, `ক্লাউড AI`, `ক্লাউড AI + ব্রেইন সমন্বয়ে`, `ব্রেইন ও নিয়ম`, or `ব্রেইন (অপেক্ষা বার্তা)`).
- Firebase Push Wake wired end-to-end:
  - Firebase project `sumonix-ai` created in Chrome for `com.masumon.sumonva`; `google-services.json` installed locally (gitignored).
  - Android: `VaFirebaseMessagingService.kt` + `FcmTokenSync` uploads the phone's FCM token to `POST /api/v1/device/fcm-token` and wakes `PollService` on high-priority FCM push.
  - Server: `/device/fcm-token` + `alerts.py` (supports both file path and raw JSON string in `FCM_SERVICE_ACCOUNT_JSON`).
STILL TO DO ON RENDER DASHBOARD (1-minute secret paste):
- Set `FCM_PROJECT_ID=sumonix-ai` and `FCM_SERVICE_ACCOUNT_JSON` (from local `E:\download\sumonix-ai-firebase-adminsdk-fbsvc-72c9a1fd9f.json`) on Render so server-side push wake fires.

## 2026-12-18 evening — Forensic UI/UX + ChatGPT Voice + Sylheti + 4-Tier AI Fallback (`3c6a086`, `274dad5`)
- **UI/UX Forensic Polish (`3c6a086`)**: Compact `DecisionCard` with inline Expand/Collapse & plain "জরুরি" label; compact horizontal WhatsApp Inbox quick-action toolbar (`inbox.tsx`); Shop & Payment (`coex.tsx`) upgraded to Nocturne Kit with inline `ⓘ বিস্তারিত` beside "নতুন পেমেন্ট যাচাই" (bKash/Nagad/Rocket/Bank intact); expandable dashboard feed & `HeadsUpCard` with plain Bangla privacy badge; content-driven `minHeight: 96` in `TileGrid.tsx`; isolated 30s clock in `index.tsx`; 44px+ touch targets; 0 ESLint warnings (down from 17); fixed `test_m021_brain_templates.py`.
- **ChatGPT-Style In-App Voice (`274dad5`)**: Removed all external Google Speech Services popups; added `src/va/useLiveDictation.ts` + `src/va/VoiceDictateBar.tsx` for real-time auto-typing live dictation in `f0.tsx` & `contact.tsx`; rebalanced `VoiceConversationModal` to uniform compact `52×52px` controls (no oversized 74px mic) with strict click-to-mute stop behavior.
- **Sylheti Voice/Text & 4-Tier AI Fallback (`274dad5`)**: Added Sylheti + owner glossary Whisper `prompt` in `stt.py`; fixed `_transcribe_bytes` flag forwarding in `wa_flow.py`; expanded Sylheti commands in `f0.py`, structured Bangla replies & `privacy.mask_sensitive` context masking in `wa_ai.py`, and upgraded `sms_gist.py`; raised `ai_hub.py` chat budget (`14s → 28s`) & active candidates (`6 → 12`); added server `brain_fallback` in `f0.py` + `localAnswer` fallback for both `ai_busy` & `unknown` with origin badges.
- **Verification**: `tsc --noEmit` 0 errors, `eslint .` 0 errors / 0 warnings, Jest 195/195 passed, Pytest 1,833/1,833 passed (`test_sylheti_voice_sms.py` added). Render FCM Secret File already configured; deploying `274dad5` + installing fresh release APK on phone `10EDAX04RL0002X`.

## 2026-12-19 — Owner-approved FUTURE task (separate job, ask before starting): OTA updates
- Owner asked why every APK build takes 15–25 min. Agreed: add **OTA updates** (expo-updates, free) as a **separate task later**, so JS-only changes reach the phone in 1–2 min without an APK build.
- Needs ONE new APK once (native module) + a free update host (EAS Update free tier, or self-host on Cloudflare/GitHub). Keep runtimeVersion policy safe so a JS update never lands on an incompatible native build.
- Not started. Ask the owner before beginning; no push/APK without OK.
