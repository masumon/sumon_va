# SUMON VA — REMAINING WORK (একমাত্র সক্রিয় কাজের তালিকা)
**সর্বশেষ হালনাগাদ:** ৭ ডিসেম্বর, ২০২৬ (`main`-এ সর্বশেষ ধাপ ১–৫ পুশ ও `vivo V2317` ফোনে `arm64` APK বিল্ড)  
**নিয়ম:** যা ইতিমধ্যে সম্পন্ন ও যাচাই হয়ে গেছে, তা মুছে ফেলা হয়েছে। এই ফাইলে **শুধুমাত্র বাকি থাকা কাজগুলো** রাখা হলো।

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
- **প্রজেক্ট নিয়ম ও ডিজাইন:** `CLAUDE.md`, `DESIGN.md`, `SUMON_VA_MASTER_DOCUMENTATION.md`
