# SUMON VA — REMAINING WORK (একমাত্র সক্রিয় কাজের তালিকা)
**সর্বশেষ হালনাগাদ:** ৯ ডিসেম্বর, ২০২৬ (নতুন গাঢ়-সবুজ/লাইম রিডিজাইন `8aeb7ef` + কাজের সংবিধান `20c2a0e` + ব্যাকএন্ড/ব্রেইন/ফ্রন্টএন্ড বাগ ফিক্স + `vivo V2317` ফোনে ১৮-দফা লাইভ অডিট সম্পন্ন)  
**নিয়ম:** যা ইতিমধ্যে সম্পন্ন ও যাচাই হয়ে গেছে, তা সংক্ষেপে নিচে রাখা হলো এবং **বাকি থাকা কাজগুলো** ওপরে থাকল, যাতে পরের সেশন ঠিক এখান থেকেই শুরু করা যায়।

---

## ০. ঠিক যেখান থেকে পরের কাজ শুরু হবে (Resume Point — ৯ ডিসেম্বর, ২০২৬)
- **সর্বশেষ সম্পন্ন কাজ (ধাপ ৭ — নতুন ডেমো রিডিজাইন + পূর্ণ অটোমেশন বাগ-মেরামত ও রিয়েল ফোন যাচাই):**
  - **ব্যাকএন্ড, ডাটাবেজ ও ব্রেইন সুরক্ষা ফিক্স:** প্রোফাইল ভাষা (`bn`/`en` ২-অক্ষর নরমালাইজেশন — Postgres `VARCHAR(5)` ক্র্যাশ রোধ), ১৫টি ক্যাটাগরির সবগুলোই সার্ভারে বৈধ করা (`422` ফিক্স), নতুন গ্রাহকের কোল্ড-স্টার্ট কনফিডেন্স গেট ঠিক করা, টাকা/OTP বার্তা সবসময় `hold` রাখা, অ্যাপ থেকে খসড়া সম্পাদনা/অনুমোদনে ব্রেইন শেখানো (`record_owner_correction`), `ai_hub` ক্যাশে পরিবার/গোপন সুরক্ষা ও `_flush_lock`, Coexistence ভয়েস মার্জে ডুপ্লিকেট উত্তর বন্ধ, FCM v1 `:send` URL, `livekit_worker` ইমার্জেন্সি স্টপ, `requirements.txt` সংস্করণ সমন্বয় এবং `sql_needed_for_owner.sql`-এ RLS ও HNSW ইনডেক্স।
  - **ফ্রন্টএন্ড, নেটিভ ও Android 15 UI/UX ফিক্স:** `Drawer.tsx`-এ Android ব্যাক-জেসচারে অ্যাপ বন্ধ হওয়া রোধ (`BackHandler`), `ChatMenu.tsx`-এ ট্যাগ/ইমপোর্ট থেকে তথ্য-ড্রপডাউন খোলা + চ্যাটে খোঁজা ও অ্যাপে খোলা + ৪৮dp বন্ধ বোতাম, `contact.tsx`-এ লোডিং ব্যাক বার ও কিবোর্ড-নিরাপদ তথ্য-ড্রপডাউন, `profileCard.ts` ও সার্ভারে `"দল"` শব্দ-সীমানা ফিক্স (`"বাদল"`/`"বদল"` আর আটকাবে না), `FcmWakeReceiver.kt` পেয়ারিং ও ব্যাকগ্রাউন্ড গার্ড, অন-ডিভাইস মডেলের আংশিক ডাউনলোড সুরক্ষা এবং নতুন পেজগুলোর ব্যাক ন্যাভিগেশন ও বাংলা সংখ্যা।
  - **যাচাইকৃত প্রমাণ:** `tsc` ০ ত্রুটি, `eslint` ০ ত্রুটি, `jest` ১০ স্যুইট / ৩৮টি টেস্ট পাস, সার্ভার `pytest` ৭১৬/৭১৬ পাস (`0 failed`), ১১টি নমুনা আচরণ পরীক্ষা পাস। Vivo V2317 (`10EDAX04RL0002X`)-এ নতুন APK (`SHA-256: 272AC383...`, ২.১ মিনিটে ইনক্রিমেন্টাল বিল্ড, পুরোনো APK `PREV-auto` ব্যাকআপে সংরক্ষিত) ইনস্টল হয়ে ২০+ পর্দা, “কথা বলুন” ভয়েস পর্দা, চ্যাট কিবোর্ড, ডার্ক মোড ও সাইডবার ব্যাক-জেসচার শূন্য ক্লিপিং (`clips=0`) ও শূন্য ক্র্যাশে (`ZERO_APP_ERRORS`) পাস করেছে।
- **পরের সেশনে করণীয় (Next):**
  1. মালিকের অনুমতি নিয়ে বর্তমান লোকাল বাগ-ফিক্স কমিট করে GitHub `main`-এ পুশ করা (যাতে Render সার্ভারও নতুন ফিক্স পায়)।
  2. নিচের **§১ (মালিকের অ্যাকশন)** ও **§২ (বাস্তব ফোন সোক টেস্ট)** থেকে বাকি কাজগুলো সম্পন্ন করা (৬টি নতুন AI চাবি অ্যাপে বসিয়ে টেস্ট, ঐচ্ছিক `sql_needed_for_owner.sql` Supabase-এ চালানো, SIP/LiveKit কল তথ্য ও ABO Webhook বসানো)।

---

## ১. মালিকের তাৎক্ষণিক অ্যাকশন (Owner Actions)

| # | বাকি কাজ | কেন প্রয়োজন | অবস্থা |
|---|---|---|---|
| ১ | **Render লাইভ ডিপ্লয় অবস্থা যাচাই** | Render ড্যাশবোর্ডে `sumon-va-api` সার্ভিস সর্বশেষ `main` কমিট থেকে লাইভ হয়েছে কি না দেখে নেওয়া (`Auto-Deploy ON` থাকলে নিজেই হবে, নাহলে Manual Deploy)। | `OWNER CHECK` |
| ২ | **লাইভ AI কল সেটআপ (Brilliant 09638 + LiveKit)** | অ্যাপের **মাস্টার প্ল্যান → কল সেটিং** পাতায় `sip_server`, `sip_username`, `sip_password`, `livekit_url`, `livekit_api_key`, `livekit_api_secret` বসিয়ে **"লাইন যুক্ত করুন"** ও **"লাইভ কল চালু"** সুইচ অন করতে। | `BLOCKED` (তথ্য বাকি) |
| ৩ | **Mistral ও SambaNova AI কী যাচাই** | ফোনের **AI চাবি** পাতায় Mistral বন্ধ এবং SambaNova (`402`) পেমেন্ট চাচ্ছে; চাইলে নতুন ফ্রি কী বসান বা বন্ধ রাখুন (বাকি ৪টি ফ্রি AI চলছে)। | `NOT STARTED` |
| ৪ | **ABO অ্যাডমিন প্যানেলে Webhook URL বসানো** | মাস্টার প্ল্যানের **উন্নত সেটিংস → ABO সংযোগ** থেকে Webhook URL কপি করে ABO অ্যাডমিনে `ops_alert_webhook_url` ঘরে বসালে হট লিড ও অ্যালার্ট সরাসরি এই অ্যাপে আসবে। | `NOT STARTED` |

---

## ২. বাস্তব ফোনে ও দীর্ঘমেয়াদি যাচাই বাকি (Real-World Verification)

| # | বাকি পরীক্ষা | বিবরণ | অবস্থা |
|---|---|---|---|
| ১ | **৭–১০ দিন নিরবচ্ছিন্ন ব্যাকগ্রাউন্ড সোক টেস্ট** | অ্যাপ না খুলে ৭–১০ দিন `PollService` (`remoteMessaging` + `onTimeout` + `Watchdog`) ও `VaNotificationListener` নিরবচ্ছিন্ন চলে কি না এবং ব্যাটারি খরচ পর্যবেক্ষণ। | `NOT STARTED` |
| ২ | **ডিভাইস রিবুট রিকভারি টেস্ট** | ফোন রিস্টার্ট করার পর `BootReceiver` দিয়ে `PollService` ও `Watchdog` নিজে থেকে চালু হয় কি না যাচাই। | `NOT STARTED` |
| ৩ | **বাস্তব সিম কল ও ডুয়াল-সিম অডিও টেস্ট** | মাস্টার প্ল্যান থেকে সরাসরি সিম কল (`TelecomManager.placeCall`) এবং ২ মিনিটের বেশি কথা বলার পর `CallReceiver` কল লগে সময়কাল দেখায় কি না যাচাই। | `NOT STARTED` |
| ৪ | **ইন্টারনেট বিচ্ছিন্ন / অফলাইন ও রিকানেক্ট টেস্ট** | নেটওয়ার্ক বন্ধ অবস্থায় `Outbox` কিউ ও নেট ফেরার পর অটো-সিঙ্ক যাচাই। | `NOT STARTED` |
| ৫ | **ডাটাবেজ ব্যাকআপ ও রিস্টোর সিদ্ধান্ত** | `server/scripts/backup_db.py` তৈরি আছে; দৈনিক স্বয়ংক্রিয় ব্যাকআপ চালু করবেন কি না সিদ্ধান্ত এবং রিস্টোর টেস্ট। | `NOT STARTED` |

---

## ৩. ভবিষ্যৎ টেকনিক্যাল উন্নয়ন (Optional / Next Phase)

| # | কাজ | বিবরণ | অবস্থা |
|---|---|---|---|
| ১ | **দুটি মেমরি স্টোর একীভূতকরণ** | `memory.py` ও `master_plan/memory_crm.py` সতর্কভাবে এক কাঠামোয় আনা (ডেটা ব্যাকআপ নিয়ে)। | `NOT STARTED` |
| ২ | **পেইড/ঐচ্ছিক মডিউল (চাইলে চালু)** | `soniox_stt` / `sarvam_stt` (পেইড STT), `scheduled_outbound` (লাইভ কল চালুর পর), `mission_control` (ওয়েব সাবডোমেইন), `ui_agent` (Accessibility), `offline_llm` (LiteRT)। | `BLOCKED` (ঐচ্ছিক) |
| ৩ | **লিগ্যাসি কোড ক্লিনআপ (নিম্ন অগ্রাধিকার)** | `server/app/models/`-এ পুরোনো অব্যবহৃত ABO ghost মডেল আলাদা করা, `routes/auth.py` থেকে lockout helper `core/`-তে সরানো ও Kotlin JVM পার্সার টেস্ট। | `NOT STARTED` |

---

## ৪. ফুল অটোনোমাস ধাপ ১–৪ (সম্পন্ন ও যাচাইকৃত, `main`-এ পুশ হচ্ছে)
- **ধাপ ১ (AI কোটা-বুদ্ধি ও আত্ম-মেরামত):** `ai_hub.py`-এ `QUOTA_PROFILES` (দৈনিক/মিনিট/ক্রেডিট), `classify_failure()` (`rate_limit` / `quota_exhausted` / `bad_key` / `down`), `retry_in_minutes`, `keep_alive()`-এ মেয়াদোত্তীর্ণ `_rest` অটো-ক্লিয়ার, এবং নতুন ফ্রি প্রোভাইডার **`Chutes.ai` (`cpk_`)** (মোট ১৮টি ফ্রি প্রোভাইডার)।
- **ধাপ ২ (বিষয়-অনুযায়ী মডেল বদলানো):** `master_plan/ai_routing.py`-এ `classify_topic()` (`religious` / `business` / `family` / `urgent` / `general` — রাজনৈতিক সম্পূর্ণ বাদ!) ও `order_for_topic()`। *(নোট: `dialect.profile_for()` উত্তর-ভাষা বদলায় বলে মালিকের আলাদা অনুমতির জন্য রাখা হয়েছে।)*
- **ধাপ ৩ (নিজে থেকে মোড বদলানো ও জীবন-সংকেত):** `auto_mode.py`-এ `resolve_auto_mode()` (`prayer` / `sleep` / `busy` / `free` — হাতের সিদ্ধান্ত `manual_override` সবসময় ওপরে) ও `daily_heartbeat_line()` (সকালের ১-লাইন জীবন-সংকেত)।
- **ধাপ ৪ (ব্যর্থ কারণ ফিক্স, ওয়ার্কার ও Vivo যাচাই):**
  - `routes/contact.tsx`-এ ব্যর্থ (`failed`) বার্তার নিচে স্পষ্ট লাল বক্সে আসল বাংলা কারণ দেখানো ফিক্স (§৩-খ)।
  - `livekit_worker.py`-এ DB কনফিগ ও AI Hub Gemini কী লোডার ফিক্স।
  - `ContactRow.tsx`-এ `✍ খসড়া` / `✓ শেষ` ব্যাজ, `Receivers.kt`/`PollService.kt`-এ `Presence.stop(ctx)`।
  - **Vivo V2317 লাইভ প্রমাণ:** `RUN_ANY_IN_BACKGROUND: allow`, Battery Whitelist: `user,com.masumon.sumonva,10234`।
- **টেস্ট প্রমাণ (ধাপ ১–৪):** `pytest` ৫৩/৫৩ পাস, `tsc` ০ ত্রুটি, `eslint` ০ ত্রুটি, `jest` ১১/১১ পাস, Kotlin `BUILD SUCCESSFUL`।
- **ধাপ ৫ (PWA WhatsApp-ক্লোন চ্যাট + Android গতি ও অটো-সিঙ্ক + Bottom Sheets + স্প্যাম ছাঁকনি):**
  - ব্যাকএন্ড `/admin/wa/coex/media/{media_id}`, `/admin/wa/coex/send-voice`, `/admin/wa/coex/react` + `_message()` মিডিয়া/রিঅ্যাকশন ফিল্ড + `promo.py`-এ `SOCIAL_SYSTEM_NOISE` ছাঁকনি।
  - Android নেটিভ `Core.kt` (`Outbox.flush` ৩-ব্যাচ ড্রেইন + তাৎক্ষণিক `Bus.fire()`), `VaBridgeModule.kt` (`playAudioBase64`/`stopAudio`), `hooks.ts` (`0ms` ক্যাশে Communication/Brain/MasterPlan + অটো ক্যাশ-বাস্টিং রিয়েল-টাইম সিঙ্ক), `FlatList` ৬০fps অপ্টিমাইজেশন।
  - `src/ui/AppBottomSheet.tsx` + হোম অবস্থা/মাস্টার নিয়ন্ত্রণ বটম শিট (`routes/index.tsx`), ইনবক্স ফিল্টার বটম শিট (`routes/inbox.tsx`) এবং পূর্ণাঙ্গ PWA WhatsApp-ক্লোন চ্যাট পাতা (`routes/contact.tsx`)।
  - **UI/UX ফাইনাল পলিশ ও ক্রস-চেক:** টোস্ট/স্নাকবার (`AppFeedback.tsx`) বটম নেভবারের ওপরে ভাসমান, `HealthBanner` ২-লাইন স্পেসিং, `VoiceSettingsCard`-এ আসল ফোনে `প্রদীপ`/`নবনীতা` ভয়েস প্লেব্যাক, `Chutes.ai` (`cpk_`) ফ্রন্টএন্ড গাইড ও প্রোভাইডার যুক্ত (`ai.tsx`, `aiGuides.ts`), `master-plan.tsx`-এ **কেন্দ্রীয় AI ব্রেইন (১৬টি এজেন্ট + Emergency Stop)** কার্ড, এবং `communication.tsx` ট্যাবে আসল ব্র্যান্ড আইকন (`BrandLogo`)।
  - **ক্রস-চেক প্রমাণ:** ফ্রন্টএন্ড `৮৯/৮৯` API রুট ব্যাকএন্ডের `১৩৭`টি রুটের সাথে ১০০% মিলেছে (`UNMATCHED: []`)।

---

## ৫. প্রজেক্টে সুরক্ষিত কোর ফাইলসমূহ (অপরিবর্তিত)
- **অ্যাপ কোড:** `routes/`, `src/`, `modules/va-bridge/`, `android/`, `assets/`, `tools/`
- **সার্ভার কোড:** `server/` (১৩৭টি FastAPI রুট, সব কোর pytest পাস)
- **সর্বশেষ APK:** `dist/sumon-va-arm64.apk`
- **প্রজেক্ট নিয়ম ও ডিজাইন:** `DESIGN.md`, `SUMON_VA_MASTER_DOCUMENTATION.md`

---

## ৬. ২০২৬-১২-০৬ অডিট-ফিক্স রাউন্ডের রেকর্ড (`docs/MASTER_PLAN_IMPLEMENTATION.md` থেকে সংরক্ষিত — ওই ফাইলটি একীভূত করে মোছা হয়েছে)

> **Owner decision (2026-12-06, later the same day):** the CI workflow (D2) was NOT adopted — the owner does not want CI/CD on this repo. The workflow file was removed from the tree the same day; the rest of the D2 checks (pytest/tsc/eslint/jest) continue to be run manually each round, as before. **কোনো CI/CD ফাইল আর যোগ করবেন না।**

**AI-স্তর উন্নয়ন পর্ব (২০২৬-১২-০৬, `AI_LAYER_AUDIT_2026-12-06.md`, commit `9dcf9a9`):** P0 — `ai_hub.check()`-এর NameError ঠিক (`brain.bn_digits` lazy import + regression টেস্ট); P0 — GitHub Models অবসর (vendor বন্ধ ২০২৬-০৭-৩০; গাইডে "বন্ধ হয়ে গেছে", registry entry fail-safe হিসেবে আছে); P1 — একটিমাত্র PII মাস্কিং (`privacy.tokenize_structured`, সব hub-কলে; `security_guard.pii_tokenize` thin alias, `wa_brain.scrub` wrapper); P1 — একটিমাত্র provider detector (`ai_hub.detect()` → `ai_providers.detect()`); P1 — রাউটিংয়ে measured rank-ই প্রধান (plan-তালিকা শুধু cold-start seed; free-before-paid সবসময়); P1 — Soniox/Sarvam চাবির উপস্থিতি status-এ (`stt_keys`, শুধু আছে/নেই); P1 — `ai_gemini` legacy surface DEPRECATED (একমাত্র কার্যকর পথ `ai_hub.run()`); P2 — নতুন ফ্রি AI: Z.AI GLM (vision glm-4.6v-flash সহ), LLM7.io, SiliconFlow, OVH, OpenCode Zen; P2 — Cloudflare Whisper STT (বিদ্যমান Cloudflare সংযোগেই, `stt_order`: Groq → Cloudflare → Gemini)। যাচাই: pytest **579 passed, 0 failed** (২০টি নতুন), tsc ০, eslint পরিষ্কার, কোনো SQL/স্কিমা বদল নেই।

**পূর্ণাঙ্গ অডিট-ফিক্স পর্ব (২০২৬-১২-০৬, `FINAL_FULL_AUDIT_2026-12-06.md`):** F1 — সার্ভার-ত্রুটি এখন বাংলায় (`src/va/errors.ts` একটাই mapping); F2 — ইনবক্সে FlatList (windowed rendering, 30/page, `Page`-এ ঐচ্ছিক `scroll={false}`); F3 — overview-র একটাই cache (`'overview'` key + 20s TTL); F4 — WhatsApp hint থেকে মৃত Cloud API উল্লেখ সরানো; F5 — অ্যাপের প্রথম jest টেস্ট (৩ suite, ১১ টেস্ট); K2 — `SYSTEM_ALERT_WINDOW` সরানো; K3 — microphone-এর মিথ্যা সতর্কতা শেষ (RECORD_AUDIO কোথাও declared নয় — সরানো হয়েছে, ঘোষণা করা হয়নি); K5 — SMS guard একটাই (`PollService.smsGuard`, নম্বর যাচাই + ঘণ্টায় ৩০, একই ledger); S1 — unmounted router (`auth.py`/`passkeys.py`) সতর্কতা + helper টেস্ট (lockout helper live `inbox.py` ব্যবহার করে — মোছা/নড়ানো যাবে না); S2 — ghost মডেলে quarantine-নোট (~৩৫টি ABO দোকানের মডেল, টেবিল নেই); S3 — মরা সেটিংস চিহ্নিত (BKASH/NAGAD/SSLCOMMERZ/SMS_API/GA4/VAPID/CLOUDINARY/GITHUB_ACTIONS_TOKEN — কিছু মোছা হয়নি); S4 — `wa_custom_roles` superseded (একমাত্র বাড়ি config JSON); S5 — schema_guard-এর ভুল রেফারেন্স ঠিক; S6 — run_cron-এর যমজ block এক helper-এ (`_expire_status_if_due()`); S7 — ABO চার মডিউলে cross-reference; S8 — cron token নোট (SECRET_KEY বদলালে cron URL নীরবে অকেজো); S9 — `imap_mail`-এর প্রথম টেস্ট; C3 — "audit" নামের তিন ব্যবস্থার নথি (live: `activity_logs` ও master-plan HMAC AuditChain); D3 — `render.yaml` repo-তে (dashboard-এর settings হুবহু; Blueprint হিসেবে connect না করা পর্যন্ত কিছু বদলায় না); D4 — `HANDOFF.md`/`REMAINING_WORK.md`-এ ঐতিহাসিক-stamp; D1 — ব্যাকআপ `server/scripts/backup_db.py` + `docs/BACKUP.md` (daily স্বয়ংক্রিয় ব্যাকআপ চালু করবেন কি না — মালিকের সিদ্ধান্ত বাকি; এই রাউন্ডে workflow ফেরত আনা হয়নি)। যাচাই: pytest **591 passed, 0 failed**, jest **11 passed**, tsc ০, eslint ০, কোনো SQL/স্কিমা বদল নেই, মালিকের নির্দেশে কোনো APK build হয়নি।

**পরে রাখা হয়েছে (কারণসহ — মাস্টার ডকুমেন্টের §৩-এ যা নেই শুধু তা):** style_engine-এর `gate()` wiring ও `dialect.profile_for()` wiring (আচরণ-বদল, মালিকের আলাদা সিদ্ধান্ত দরকার); ৩ transcription caller-এর shared helper (অপ্রয়োজনীয় — Cloudflare engine `stt.transcribe`-এর ভেতরেই আছে); `_VISION` regex-এর বদলে probe-verified flag; llama.rn/ML-Kit build residue পরিষ্কার (মালিকের নিশ্চিতকরণ ছাড়া build ছোঁয়া হয়নি); S1/S2 ধাপ-২ import surgery (medium-risk, টেস্ট-ঘেরা আলাদা রাউন্ডে); C4 — health-এর দুই ভাষা এক করা; C5 — app↔server version guard। (দুটি মেমরি স্টোর এক করা, ghost-মডেল আলাদা করা, auth helper সরানো ও Kotlin JVM টেস্ট — এগুলো ওপরে §৩-এ আছেই, এখানে পুনরাবৃত্তি করা হলো না।)
