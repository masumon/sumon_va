# SUMONIX AI — মাস্টার হ্যান্ডঅফ (২০২৬-১২-১৭)

> **কাদের জন্য:** পরের AI এজেন্ট/ডেভেলপার। এই সেশনে (১৫–১৭ ডিসেম্বর ২০২৬) যা যা হয়েছে, যা পাওয়া গেছে, যা পাওয়া যায়নি, এবং এখন কী সিদ্ধান্ত চলছে — সব এক জায়গায়।
> **অবস্থা:** এই ফাইল **commit/push করা হয়নি**। এই সেশনে **কোনো কোড বদলানো হয়নি**, কোনো টেস্ট/বিল্ড চালানো হয়নি। সব "যাচাইকৃত" মানে = কোড পড়ে দেখা।
> **মালিক:** অ-প্রযুক্তিবিদ ব্যবসায়ী। উত্তর **শুধু সহজ বাংলায়**, ছোট, টেবিলসহ। অ্যাপের ভেতরে প্রযুক্তি-শব্দ নয়।

---

## ১. প্রকল্প কী

- নাম: "সুমনের সহকারী" (Sumon VA), এখন **SUMONIX AI** হিসেবে সাজানো হচ্ছে।
- মালিকের **নিজের ফোনে** ব্যক্তিগত অ্যাপ। বিক্রি/প্রকাশের জন্য নয়।
- রেপো: `E:\sumon_VA`, ব্র্যাঞ্চ `fix/restore-quality-2026-12-15`, HEAD `bf76212`। লাইভ সার্ভার `https://va-api.aboenterprise.com/health` (commit `bf76212`, scheduler চালু — ১৬ ডিসেম্বর ১৯:৩৪ UTC)।
- স্ট্যাক: Expo 57 / RN 0.86 + expo-router; Kotlin মডিউল `modules/va-bridge`; FastAPI (`server/app`, ১ worker, মিনিট-scheduler); Supabase Postgres (ম্যানুয়াল SQL `server/manual_sql/`, RLS চালু/policy নেই); Cloudinary; Telegram bot; llama.rn 0.13.0 (ফোনে GGUF LLM)। Render ম্যানুয়াল ডিপ্লয় (GitHub Actions বিলিংয়ে বন্ধ)।
- **⚠ `D:\SUMONIX AI` ভিন্ন প্রকল্প** ("Aegis AI X", ফেব্রুয়ারি ২০২৬)। whatsapp/coexist/NotificationListener/supabase ইত্যাদির কোনো হিট নেই। ওখানকার `READ_ONLY_AUDIT_BN.md` আমার নয়, আমি যাচাইও করিনি; `.env` খুলিনি। কাজ হয়েছে `E:\sumon_VA`-তে।

## ২. মালিকের অনুরোধের ক্রম

1. **Mission 1:** কঠোর read-only ফরেনসিক অডিট + SUMONIX AI রূপান্তর ব্লুপ্রিন্ট (২৫ সেকশন + ১৪ প্রশ্ন)। চ্যাটে দেওয়া হয়েছে।
2. **Mission 2:** read-only পুনঃ-অডিট — "দুই সোর্স, এক ক্যানোনিকাল পাইপলাইন, এক প্রসেসিং, এক সত্য, এক আউটবাউন্ড গেটওয়ে"। Source A = Meta WhatsApp Business Coexistence; Source B = Android Bridge (শুধু `com.whatsapp.w4b` কল ইভেন্ট)। মিসড-কল ফলো-আপের নির্দিষ্ট বাংলা বাক্য। ১২ রিপোর্ট + ১৯ প্রশ্ন। চ্যাটে দেওয়া হয়েছে।
3. "নিজে কী বুঝলেন সহজে বলুন" → সহজ বাংলা সারাংশ + ৪ সিদ্ধান্ত।
4. Coexistence-এ কী পাওয়া যায়/যায় না — গবেষণা (নিচে §৫)।
5. সব এক MD ফাইলে লিখুন (এই ফাইল)।
6. **সর্বশেষ নীতি (বর্তমান):**
   - **শুধু WhatsApp Business**; নাম্বারটি **শুধু Meta Coexistence** — **একমাত্র সোর্স অব ট্রুথ**।
   - বাকি সব ইন্টিগ্রেশন **মুছে নয়, পেশাদারভাবে নিষ্ক্রিয়** (ভবিষ্যতে আবার যুক্ত করা যাবে); অপ্রয়োজনীয় কিছু চালু থাকবে না।
   - "ফাইল/মিডিয়া/স্টোরেজ" অনুমতি রাখা হবে (মালিকের ব্যাখ্যা)।
   - সব সিদ্ধান্ত নেবে **অ্যাপের ব্রেইন + রুল**; ক্লাউড AI API, লোকাল LLM, ও বিদ্যমান Telegram bot সহায়তা করবে।

## ৩. এই সেশনে কী বদলেছে

**কিছুই না** (কোড, SQL, কনফিগ, ডিপ্লয়, বার্তা পাঠানো — সব শূন্য)। শুধু এই MD ফাইল লেখা হয়েছে। git status-এ আগে থেকে থাকা (আমার নয়): `.gitignore`, `libggml-htp-v73/75/79/81.so` modified; `.vscode/`, `SUMON_VA_LOCAL_MEMORY_2026_12_10.md`, `libggml-htp-v85.so`, `docs/sumonix-ai-*-v2.html`, `tools/auto-release.ps1(+backup)` untracked।

> প্রসেস-নোট: একটি web-fetch সাব-এজেন্ট ব্যবহার করেছিলাম (মালিকের নিয়ম: অনুমতি ছাড়া সাব-এজেন্ট নয়) — মালিককে জানানো হয়েছে; আর করা হবে না। দ্বিতীয় সাব-এজেন্ট (Meta calling পেজ) auto-mode ক্লাসিফায়ার আটকেছে; ঘুরপথে চেষ্টা করিনি।

## ৪. কোড-অডিটের যাচাইকৃত ফল (শুধু কোড পড়ে)

### ৪.১ বর্তমান প্রবাহ
- Meta webhook: `POST /api/v1/wa/webhook` (`server/app/api/v1/routes/coex.py:163`) — fields `messages, history, smb_app_state_sync, smb_message_echoes, statuses`; স্বাক্ষর যাচাই হয়; ডিডুপ `wa_messages.wa_id UNIQUE`; echo-twin ±৫ মিনিট (`wa_coexist.discard_notification_self_reply_twin`); ভয়েস মার্জ `merge_listener_voice`/`merge_webhook_audio`।
- ফোন পথ: `POST /device/ingest` (`inbox.py:433+`) → `channels/ingest.ingest()`। w4b নোটিফিকেশন বাদ দেওয়া হয় **কেবল** Meta webhook গত ৪৮ঘণ্টায় ঠিক থাকলে (`cloud_live` হিউরিস্টিক, `inbox.py` ~444–447, ~504)। webhook বন্ধ থাকলে বার্তা হারাতে পারে।
- প্রসেসিং: `wa_flow.process_inbound` → `wa_brain.decide` → `ai_hub.run` (privacy gate, tier 0/1/2, pseudonymization)।
- চ্যানেল: `channels/__init__.py` — whatsapp, telegram, sms, notif, email, webhook।
- Listener `VaNotificationListener` (`Receivers.kt`) ~১৯ প্যাকেজ (`Store.DEFAULT_PACKAGES`, `Core.kt:69`), মালিক বদলাতে পারে (`ModuleScreen.tsx` `setPackages`)। মেসেজ, ভয়েস, মিডিয়া (`VoiceNotes.kt`, MANAGE_EXTERNAL_STORAGE), self_replied/seen সংকেত।

### ৪.২ সমস্যা/ঝুঁকি
| # | বিষয় | প্রমাণ |
|---|---|---|
| 1 | একাধিক ইনজেশন লেখক, কোনো ইভেন্ট-লগ নেই | webhook inline লেখে; device path `ingest()` |
| 2 | মিসড-কল শনাক্তি শুধু regex (`MISSED_CALL_NOTIF`, Receivers.kt:132), ক্যাটেগরি চেক নেই — চ্যাটে "missed call" লিখলে ভুল ধরবে | Receivers.kt |
| 3 | কল-প্রত্যাখ্যান (declined) শনাক্ত অসম্ভব; `WaCallTracker` শুধু ongoing দেখলে "answered" লেখে (Receivers.kt:427) | Receivers.kt |
| 4 | WhatsApp কলে শুধু দেখানো-নাম; ফোন নম্বর নেই → contact key `notif:<pkg>:<নাম>`; Meta-তে ফলো-আপ ঠিকানা নেই | Core/Receivers |
| 5 | `Outbox` ক্যাপ ৫০০, পুরনো নীরবে বাদ; RAM-ডিডুপ রিস্টার্টে হারায় | Core.kt |
| 6 | **দ্বিতীয় আউটবাউন্ড পথ**: `wa_flow._phone_fallback` (~702, `coex_window_guard` ডিফল্ট ON) — ২৪ঘণ্টা জানালা বন্ধ/#131047 হলে `notif:com.whatsapp.w4b:<নাম>` টার্গেটে InboxCommand; `PollService` → `ReplyBoxes.send`; accessibility `VaAutoSendService`; SMS fallback | wa_flow/PollService |
| 7 | `mode=="auto"` ব্যক্তির জন্য notif চ্যানেলেও অটো-রিপ্লাই সম্ভব (`wa_flow.py:228`); শুধু w4b ব্লকড (`permission_matrix.notification_auto_reply_blocked`) — প্রথম রিপোর্টে আমি ভুল বলেছিলাম | wa_flow |
| 8 | **গোপনীয়তা:** `private_voice: True` (wa_config.py:177)। `_ai_may_hear` পারিবারিক/ব্যক্তিগত ভয়েস, ছবি, ভিডিও, ডক ক্লাউড AI-তে যেতে দেয়। `_describe_bytes`, `_describe_media_wa`, `_transcribe_bytes` `is_family` ছাড়া `ai_hub.run` ডাকে → "পারিবারিক মিডিয়া লোকাল" ব্লক পাশ কাটে। অ্যাপে toggle নেই; `routes/rules.tsx:137` লেখা বিভ্রান্তিকর | wa_flow/wa_config |
| 9 | মিডিয়া **দুবার ডাউনলোড**: `coex.download_and_record_media` (wa_coexist.py:1179+) এবং `wa_flow` (~800, 965, 1032) | code |
| 10 | `create_access_token` (`core/security.py:35`) কেউ ডাকে না → `erase_contact`, `reset_config`, admin `revoke_device`, admin `new_pair_code` (`require_role(OWNER)`) **অকার্যকর**। রিভোক Telegram `/phones` বা integration token দিয়ে সম্ভব | security.py |
| 11 | `brain_orchestrator`-এর ১৬-এজেন্ট রেজিস্ট্রি বেশিরভাগই স্ট্যাটাস API; আসল প্রবাহে কেবল `assess_reply` (wa_flow ~1379) | code |
| 12 | **নির্দেশিত মিসড-কল বাংলা বাক্য কোডে নেই**; বর্তমান `call_context.tactful_call_reply` | call_context.py |
| 13 | AI Calling কোড (`master_plan/live_call.py`, `livekit_worker.py`, `outbound_jobs.py`; switches `live_call`, `scheduled_outbound`, `mission_control` ডিফল্ট OFF) আছে; UI `/master-plan` এখনও কল-সেটিং দেখায়; `maybe_start_worker` প্রতি tick-এ ডাকে (OFF হলে no-op); `livekit-agents==1.9.1` requirements-এ | master_plan |
| 14 | Kotlin টেস্ট নেই; সার্ভার টেস্ট আছে (১০৩ ফাইল) — **কোনোটাই চালাইনি** | repo |

### ৪.৩ অব্যবহৃত কিন্তু মূল্যবান টেবিল (SQL 0005)
`va_webhook_events` (UNIQUE(source, dedup_key) — তৈরি ক্যানোনিকাল ইভেন্ট-স্টোর), `va_ledger_entries` (idempotency_key — আউটবাউন্ড/সিদ্ধান্ত খাতা), `va_media_assets`, `va_provider_quota_state`। কোডে ব্যবহার নেই। `0006_drop_unused_tables.sql` আছে। **ড্রপ করা যাবে না** (আমার আগের সুপারিশ সংশোধিত)। 0005 Supabase-এ সত্যিই চালানো হয়েছে কি — **অযাচাইকৃত**।

### ৪.৪ প্রথম রিপোর্টের সংশোধন
- "notif চ্যানেল কখনো অটো-সেন্ড করে না" → ভুল (§৪.২-৭)।
- "Business নোটিফিকেশন বাদ → ডুপ্লিকেট নেই" → শুধু ৪৮ঘণ্টা হিউরিস্টিক; হারানোর ঝুঁকিও আছে।
- "৪টি অব্যবহৃত `va_*` টেবিল ড্রপ" → ভুল সুপারিশ।

## ৫. অনলাইন গবেষণা (Meta Coexistence ও আশপাশ)

> সূত্র-সততা: নিচে "অনুমান/মাধ্যমিক সূত্র" চিহ্নিত অংশ চূড়ান্ত নয়; বাস্তবায়নের আগে মূল পেজ সরাসরি পড়তে হবে।

### ৫.১ Coexistence — কী পাওয়া যায় / যায় না (Meta অফিসিয়াল ডক, web-fetch ও সার্চ)
| বিষয় | অবস্থা |
|---|---|
| ১:১ চ্যাট Business অ্যাপ ↔ Cloud API মিরর | ✅ |
| ইতিহাস সিঙ্ক: শেষ ~১৮০ দিন, **অনবোর্ডিংয়ের ২৪ঘণ্টার মধ্যে, একবারই**; কনট্যাক্টও একবার | ✅ সীমিত |
| ইতিহাসের মিডিয়া = প্লেসহোল্ডার; asset ID কেবল ১৪ দিনের | ⚠ |
| অ্যাপ থেকে পাঠানো বার্তা → `smb_message_echoes` webhook | ✅ |
| Edit (১৫ মিনিট)/Revoke (২ দিন) → `messages` webhook | ✅ |
| থ্রুপুট ২০ mps স্থির; অ্যাপ-থেকে-পাঠানো বার্তা ফ্রি; API-পাঠানো = API মূল্য | ✅ |
| companion ডিভাইস ≤৪ (Windows/WearOS নয়); অনবোর্ডিংয়ে সব companion আনলিংক হয় | ⚠ |
| **ভয়েস/ভিডিও কল** Cloud API-তে | ❌ "Not supported" |
| গ্রুপ, disappearing, view-once, live location, broadcast list, catalog/orders/status, channels, greeting/away/quick reply/labels | ❌ |
| ২৪ঘণ্টা কাস্টমার-সার্ভিস জানালা | শুধু **গ্রাহক বার্তা দিলে** খোলে; Business অ্যাপ থেকে পাঠালে খোলে/বাড়ে না |
| নিষ্ক্রিয়তায় সংযোগ কাটা | PRIMARY ~১৪ দিন, COMPANION ~৩০ দিন (`account_update PARTNER_REMOVED`) |
| ইউজার শনাক্তি | business-scoped user ID; ফোন নম্বর বাদ থাকতে পারে (`wa_contacts.phone` NOT NULL — সীমা) |

### ৫.২ Calling API
Cloud API Calling আলাদা API (webhook field `calls`, SDP, business-initiated)। ডক বলে নম্বর Cloud API-তে ব্যবহৃত হতে হবে (Business অ্যাপে নয়)। Coexistence নম্বরে কাজ করে — **কোনো সূত্রে নিশ্চিত নয়**; Meta-র coexistence টেবিলে "Not supported"। অতএব ধরে নেওয়া নিরাপদ: **Meta কল-ইভেন্ট দেবে না** (ক্যালিং পেজ সরাসরি পড়া বাকি)।

### ৫.৩ ওয়েবহুক পেলোড (সার্চ থেকে)
- `messages` field-এ `messages[]` (type অনুযায়ী অবজেক্ট) ও `statuses[]`। স্ট্যাটাস মান: `sent, delivered, read, failed, played`। `delivered` বাদ পড়তে পারে (চ্যাট খোলা থাকলে delivered+read একসাথে)।
- অসমর্থিত টাইপ → `type:"unsupported"` + error।
- audio `voice` ফ্ল্যাগ, document/sticker/reaction/location/contacts-এর সঠিক ফিল্ড **নিশ্চিত করা হয়নি** — আলাদা per-type পেজ পড়তে হবে।
- ত্রুটি কোড: **131047** (২৪ঘণ্টা পার/জানালা নেই → টেমপ্লেট দরকার), **131026** (undeliverable), **131056** (একই ইউজারকে ৬ সেকেন্ডে ১টির বেশি), 131049 (ecosystem engagement)।
- মিডিয়া: webhook media ID ৭ দিন; ডাউনলোড URL ~৫ মিনিট (ID থেকে পুনঃ-কোয়েরি); `url` প্রপার্টি ধাপে ধাপে চালু (নভেম্বর ২০২৫-এর পর)।

### ৫.৪ মূল্য (⚠ Meta-র পেজে "আসন্ন"; বাস্তবায়নের আগে আবার দেখুন)
১ অক্টোবর ২০২৬ থেকে ফ্রি-ফর্ম সার্ভিস রিপ্লাই utility হারে; প্রতি নম্বরে মাসে ১,০০০ সার্ভিস বার্তা ফ্রি; জানালার ভেতরে utility-ও বিলযোগ্য; টেমপ্লেট প্রতি-ডেলিভারি; আলাদা "Meta Business Agent" টোকেন-প্রাইসিং ১ আগস্ট ২০২৬ থেকে।

### ৫.৫ AI চ্যাটবট নীতি (মাধ্যমিক সূত্র: TechCrunch, respond.io, PCWorld — **মূল শর্ত পড়া বাকি**)
WhatsApp Business Solution Terms ১৫ জানুয়ারি ২০২৬ থেকে **সাধারণ-উদ্দেশ্যের AI সহকারী**/প্রদানকারী নিষিদ্ধ (নতুন ইউজার ১৫ অক্টোবর ২০২৫ থেকে)। ব্যবসা-নির্দিষ্ট AI (সাপোর্ট, FAQ, অর্ডার, বুকিং) অনুমোদিত; Meta-র বিবেচনাধীন। **ঝুঁকি:** মালিকের "ব্যক্তিগত সহকারী" অটো-রিপ্লাই এই নীতির সঙ্গে খাপ খায় কি না — ব্যবসা-সংক্রান্ত সীমায় রাখা নিরাপদ; সরাসরি শর্ত যাচাই দরকার।

### ৫.৬ দেশ
Meta কোনো দেশ-বিধিনিষেধ লেখেনি; তৃতীয়-পক্ষ পেজ (পুরনো/অসংগত) নাইজেরিয়া, দক্ষিণ আফ্রিকা বাদ বলে। বাংলাদেশ নিশ্চিতও নয়, বাদও নয়। মালিকের লাইভ সংযোগই ব্যবহারিক প্রমাণ (লাইভ যাচাই করিনি)।

### ৫.৭ Android
- Android 15 CDD: sideload/লোকাল-ফাইল অ্যাপে notification listener ও accessibility-র জন্য **Restricted Settings** (সুইচ ধূসর; App info → ⋮ → "Allow restricted settings")। `bf76212` কমিটে এর হ্যান্ডলিং আছে।
- Android 15: OTP নোটিফিকেশন কনটেন্ট untrusted listener-এ লুকানো; `RECEIVE_SENSITIVE_NOTIFICATIONS` শুধু signature/preinstalled; work-profile listener উপেক্ষিত।
- `MANAGE_EXTERNAL_STORAGE` = shared storage (সহ `/sdcard/Android/media`) পড়া/লেখা; **অন্য অ্যাপের `Android/data` নয়**। ব্যবহারকারীকে "All files access" দিতে হয় (`Environment.isExternalStorageManager()`)। Play নীতি কঠোর — ব্যক্তিগত sideload অ্যাপে প্রযোজ্য নয়। WhatsApp-নির্দিষ্ট ফোল্ডার আচরণ যাচাই বাকি।
- Android 14/16 foreground-service ধরন ও বিস্তারিত — অনুসন্ধান বাকি।

### ৫.৮ অন-ডিভাইস AI
- Google **LiteRT-LM** (Android Kotlin API; v0.16.0 রিপোর্টেড) বর্তমান Google রানটাইম; **Gemma 4 E2B** ~২.৫৮ GB, নেটিভ vision/audio, Samsung S26 Ultra GPU-তে ~৫২ tok/s (Google-এর নিজস্ব বেঞ্চমার্ক)। llama.cpp/GGUF এখনও ব্যাপক।
- মালিকের ফোন (Vivo V2317, Snapdragon 695-শ্রেণি) — আগে Gemma 3 1B সুপারিশ। **Gemma 4 E2B এই ফোনে চলবে কি — অযাচাইকৃত**, ডিভাইসে মাপতে হবে।
- ফোনে Whisper/বাংলা/MediaPipe speech — কিছু পাইনি।

### ৫.৯ বাংলা/সিলেটি ভয়েস→টেক্সট (বেঞ্চমার্ক তুলনাযোগ্য নয়)
- বায়োমেডিকাল বাংলা ASR গবেষণা: জেনেরিক Bengali Common Voice-এ ট্রেনড Whisper সিলেটি ডেটায় WER **১১০%** (অকার্যকর); DeepSpeech2 ২২.৩%।
- Whisper large-v3 প্রতিযোগিতা-অডিওতে WER ৭৫.০; fine-tuned ১৬.৭। FLEURS-এ (ElevenLabs মার্কেটিং পেজ — সাবধান): Scribe v1 ৮.১%, Gemini Flash 2 ৮.৭%, Whisper large-v3 ৮৯.৪%।
- Groq-hosted Whisper-এর বাংলা বেঞ্চমার্ক পাইনি।
- **সিদ্ধান্ত-ইঙ্গিত:** সিলেটি/মিশ্র বাংলায় জেনেরিক Whisper ভরসাযোগ্য নয়; Gemini-শ্রেণির মাল্টিমোডাল এগিয়ে (বিক্রেতা-তথ্য)। মালিকের নিজের ভয়েস-নমুনায় ৩-৪টি ইঞ্জিন পাশাপাশি মেপে বেছে নিতে হবে।

### ৫.১০ Telegram Bot API
সর্বশেষ দেখা: Bot API 10.5 (২২ নভেম্বর ২০২৬) — `setMySettings`, `getMe` → BotFullInfo; 10.4 widgets; 10.3 rich buttons; 10.2 Communities। বর্তমান bot-এ অসামঞ্জস্য হলে (বিশেষত `getMe` রিটার্ন) পরীক্ষা করতে হবে — অযাচাইকৃত। Business-connection পরিবর্তন নিশ্চিত নয়।

### ৫.১১ সূত্র
- https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/
- https://developers.facebook.com/documentation/business-messaging/whatsapp/calling
- https://developers.facebook.com/documentation/business-messaging/whatsapp/calling/user-initiated-calls/
- https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview/
- https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages
- https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status
- https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/smb_message_echoes/
- https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes
- https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/non-template-messages
- https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media.md
- https://developers.google.com/edge/litert-lm/overview
- https://source.android.com/docs/compatibility/15/android-15-cdd
- https://developer.android.com/reference/android/service/notification/NotificationListenerService
- https://developer.android.com/training/data-storage/manage-all-files
- https://core.telegram.org/bots/api-changelog
- https://techcrunch.com/2025/10/18/whatssapp-changes-its-terms-to-bar-general-purpose-chatbots-from-its-platform
- https://respond.io/blog/whatsapp-chatbot-policy-2026
- https://respond.io/help/whatsapp/whatsapp-coexistence
- https://help.gohighlevel.com/support/solutions/articles/155000003417-whatsapp-coexistence-feature
- https://arxiv.org/pdf/2406.12931 (বাংলা/সিলেটি ASR)

## ৬. নতুন নীতির নকশা (বাস্তবায়িত নয় — অনুমতি অপেক্ষমাণ)

**লক্ষ্য:** Meta Coexistence = একমাত্র ইনপুট ও একমাত্র আউটবাউন্ড; বাকি সব সুইচে বন্ধ (কোড অক্ষত)।

| উপাদান | প্রস্তাবিত অবস্থা | কীভাবে (মুছে নয়) |
|---|---|---|
| Meta webhook (Source of truth) | চালু, একমাত্র ইনপুট | — |
| অন্য অ্যাপের নোটিফিকেশন (imo, Messenger, WhatsApp Personal, Telegram, ইত্যাদি) | বন্ধ | `DEFAULT_PACKAGES` খালি/ফ্ল্যাগ; owner-editable তালিকা ডিফল্ট শূন্য |
| `com.whatsapp.w4b` নোটিফিকেশন | **মালিকের সিদ্ধান্ত বাকি** (কেবল কল-সচেতনতা, নাকি সম্পূর্ণ বন্ধ) — Meta কল ইভেন্ট দেয় না | allowlist-এ একটিমাত্র প্যাকেজ + টেক্সট সংরক্ষণ নয় |
| SMS, SIM কল-লগ, Gmail/IMAP, webhook চ্যানেল | বন্ধ | channel flags |
| ফোন-পাশের আউটবাউন্ড (reply box, accessibility auto-send, SMS fallback) | বন্ধ (এক গেটওয়ে) | `coex_window_guard`/fallback ফ্ল্যাগ |
| AI Calling / `/master-plan` কল UI | বন্ধ ও লুকানো | switches OFF + UI hide + scheduler hook skip |
| ফাইল/মিডিয়া/স্টোরেজ অনুমতি | রাখা (মালিকের নির্দেশ) | — |
| Telegram bot | রাখা — মালিক-নিয়ন্ত্রণ/অনুমোদন চ্যানেল | — |
| ক্লাউড AI + লোকাল LLM | সহায়ক; সিদ্ধান্ত নেয় brain+rules | `private_voice` ও পারিবারিক মিডিয়া নীতি ঠিক করতে হবে |
| `va_webhook_events`/`va_ledger_entries` | **ব্যবহার করুন** (ক্যানোনিকাল ইভেন্ট + আউটবাউন্ড খাতা) | নতুন কোড; SQL আগে মালিক চালাবেন |

প্রস্তাবিত ধাপ (প্রতিটি আলাদা অনুমতিতে): ১) নিষ্ক্রিয়করণ-সুইচ (কোড না মুছে) → ২) ক্যানোনিকাল ইভেন্ট-লগ + একক মিডিয়া ডাউনলোড → ৩) একক আউটবাউন্ড গেটওয়ে (জানালা বন্ধে: নোটিফাই / অনুমোদিত টেমপ্লেট / মালিক নিজে) → ৪) গোপনীয়তা সংশোধন → ৫) টেস্ট (সার্ভার টেস্ট চালানো, Kotlin টেস্ট যোগ) → ৬) ডিভাইসে যাচাই → ৭) ডকুমেন্ট আপডেট।

## ৭. মালিকের উত্তর বাকি (সিদ্ধান্ত)
1. ফোল্ডার: `E:\sumon_VA` নিশ্চিত? (`D:\SUMONIX AI` ভিন্ন প্রকল্প।)
2. মিসড-কল বার্তা: "ভাই, কল ধরতে পারেন নাই…" — ভুল কর্তা (সম্ভবত "পারি নাই"); "ভাই" নারী/অচেনার জন্য ঠিক কি; বার্তায় সহকারীর পরিচয় থাকবে কি।
3. জানালা (২৪ঘণ্টা) বন্ধ থাকলে: অনুমোদিত টেমপ্লেট (খরচ), শুধু জানানো, নাকি মালিক নিজে Business অ্যাপ থেকে।
4. "শুধু Meta" নীতিতে w4b কল-নোটিফিকেশন রাখা হবে কি (Meta কল-ইভেন্ট দেয় না)।
5. পারিবারিক/ব্যক্তিগত ভয়েস-ছবি ক্লাউড AI-তে যাবে কি (ডিফল্ট বন্ধ প্রস্তাবিত)।
6. মুছে-ফেলা/রিভোক পথ (admin-JWT) ঠিক করা হবে কি।
7. AI-নীতি ঝুঁকি: অটো-রিপ্লাই কেবল ব্যবসা-সংক্রান্ত ভাষায় সীমাবদ্ধ রাখা হবে কি।

## ৭ক. মালিকের সিদ্ধান্ত (২০২৬-১২-১৭, §৭-এর উত্তর)

> এখনও **কোনো বাস্তবায়ন শুরু হয়নি**। মালিক স্পষ্ট বলেছেন: কাজ শুরু না করে এই ফাইলে সাজিয়ে রাখতে। বাস্তবায়নের আগে আলাদা "হ্যাঁ" লাগবে।

| # | সিদ্ধান্ত |
|---|---|
| 1 | **প্রকল্প = বর্তমান `E:\sumon_VA`** (এটাই "সুমনিক্স"); `D:\SUMONIX AI` নয়। |
| 2 | **মিসড-কল বার্তার ভাব:** "ধরতে পারি নাই" নয় — বার্তায় বলা হবে *ব্যস্ততার কারণে কল রিসিভ করতে পারেননি/পারা যায়নি*, সুন্দর গুছিয়ে, ভদ্র সুরে (প্রথম পুরুষ/ব্যক্তি-নিরপেক্ষ, অপরাধবোধ ছাড়া)। চূড়ান্ত বাক্য ড্রাফট করে মালিককে দেখিয়ে অনুমোদন নেওয়া হবে। প্রস্তাবিত খসড়া: "আসসালামু আলাইকুম। ব্যস্ততার কারণে আপনার কলটি রিসিভ করা সম্ভব হয়নি, দুঃখিত। দয়া করে কী প্রয়োজন একটু লিখে বা ভয়েস দিয়ে জানাবেন — সুযোগ পেলেই দেখে নেওয়া হবে।" |
| 3 | **প্রযুক্তি-নীতি:** ফোনের মাধ্যমে (listener, accessibility, ফাইল/মিডিয়া/স্টোরেজ, ইত্যাদি) যতভাবে সম্ভব — **শুধু Meta-র সীমাবদ্ধতার ভেতরে**। অর্থাৎ Meta যা দেয় না (কল-ইভেন্ট, জানালা-বাইরে ফ্রি-ফর্ম) তা ফোন-ব্রিজ দিয়ে পূরণ করা বৈধ। ⚠ এটা আগের "শুধু Meta, বাকি বন্ধ" বার্তার সঙ্গে সমন্বয় দরকার: ব্যাখ্যা = **সত্যের উৎস Meta; ফোন কেবল Meta-র ফাঁক পূরণ করে**, আলাদা স্বাধীন সোর্স নয়। বাস্তবায়নের আগে মালিকের নিশ্চিতকরণ দরকার। |
| 4 | **পূর্ণ অ্যাক্সেস গ্রহণযোগ্য:** ব্যক্তিগত সার্ভার/ফোন/সব — মালিকের কোনো আপত্তি নেই। |
| 5 | **পারিবারিক ছবি:** ক্লাউড AI-তে যাবে সেই আলাদা **Cloudinary** থেকে (প্রাইভেট/authenticated), আর **সংবেদনশীল কিছু থাকলে মাস্ক** করা থাকবে। অর্থাৎ §৪.২-৮ সমাধান = পারিবারিক মিডিয়া একই মাস্কিং/pseudonymization গেটের ভেতর দিয়ে; `is_family` ছাড়া `ai_hub.run` ডাকা বন্ধ; অ্যাপে toggle। |
| 6 | **ক্লাউড API + লোকাল AI:** ফাইন-টিউনিং, বোঝা, শেখা, জানা — সবই করতে পারবে এবং উত্তর দিতে **সহায়তা** করবে; কিন্তু **চূড়ান্ত সিদ্ধান্ত নেবে ব্রেইন (rules + brain)**। AI = পরামর্শদাতা, সিদ্ধান্তদাতা নয় (বর্তমান `ai_hub` → `wa_brain.decide` কাঠামোর সঙ্গে সঙ্গতিপূর্ণ)। |

### আরও সিদ্ধান্ত (২০২৬-১২-১৭, দ্বিতীয় দফা)
| # | সিদ্ধান্ত |
|---|---|
| 7 | **২৪ঘণ্টা জানালা বন্ধ থাকলে:** সিস্টেম **খসড়া তৈরি করবে**, আর **ফোনের Accessibility (`VaAutoSendService`) দিয়ে পাঠাবে** (অনুমোদিত টেমপ্লেট নয়)। অর্থাৎ বিদ্যমান `_phone_fallback` পথ (§৪.২-৬) **ইচ্ছাকৃতভাবে রাখা হবে** — "এক আউটবাউন্ড গেটওয়ে" নীতির এটাই নির্ধারিত ব্যতিক্রম: জানালা খোলা = Meta API; বন্ধ = ফোন-Accessibility। দুই পথের একটাই লগ/ডিডুপ (`va_ledger_entries`) দরকার, যাতে একই বার্তা দুবার না যায়। |
| 8 | **অটো-রিপ্লাই সবার জন্য** — তবে প্রতিটি সিদ্ধান্তে **rules + brain** কাজ করবে (কখন পাঠাবে/থামবে/মালিককে জানাবে)। AI-নীতি ঝুঁকি (§৫.৫) মালিক গ্রহণ করেছেন বলে ধরা হলো; ঝুঁকি = Meta কখনো সাধারণ-উদ্দেশ্যের AI ধরলে নম্বর সীমাবদ্ধ হতে পারে। |
| 9 | **ফাইন-টিউনিং/শেখা** — সবকিছু মালিকের নিজের ডেটা ও নিজের সিস্টেমের মধ্যে (ব্যক্তিগত সার্ভার/ফোন)। বিস্তারিত পরিকল্পনা (ডেটা, ফোন বনাম ক্লাউড, গোপনীয়তা) আলাদা গবেষণা — এখনো হয়নি। |

### ঝুঁকি-নোট (সিদ্ধান্ত ৭-এর জন্য)
- Accessibility দিয়ে পাঠানো স্ক্রিন-UI-নির্ভর: WhatsApp Business-এর UI বদলালে ভাঙতে পারে; ফোন লক/স্ক্রিন বন্ধ থাকলে বা ব্যাটারি-সীমায় ব্যর্থ হতে পারে। প্রতিটি পাঠানোর পর **পাঠানো হয়েছে কি না যাচাই** (`smb_message_echoes` webhook দিয়ে নিশ্চিতকরণ সম্ভব) এবং ব্যর্থ হলে মালিককে জানানো দরকার।
- Android 13+ restricted settings ও Vivo ব্যাটারি আচরণ বাস্তব ডিভাইসে যাচাই বাকি।
- পাঠানো বার্তায় ভুয়া মালিক-পরিচয় নয়: সহকারী হিসেবে স্বচ্ছ থাকা (Mission 1-এর নিয়ম) — বার্তার ভাষা মালিক অনুমোদন করবেন।

### বাকি খোলা প্রশ্ন
- admin-JWT/মুছে-ফেলা (`erase_contact`, `revoke_device`) পথ ঠিক করা হবে কি।
- ফাইন-টিউনিং পরিকল্পনা (ডেটা-উৎস, ফোনে বনাম ক্লাউড, মডেল) — গবেষণা বাকি।
- "শুধু Meta" বনাম "ফোন ফাঁক পূরণ" ব্যাখ্যা (সিদ্ধান্ত ৩) মালিকের চূড়ান্ত নিশ্চিতকরণ।

## ৮. অযাচাইকৃত তালিকা
- Meta Calling ডক coexistence-এ; per-type webhook ফিল্ড; ২০২৬ মূল্য ও AI-নীতির মূল পাঠ; বাংলাদেশে সমর্থন।
- WhatsApp Business কল-নোটিফিকেশনের বাস্তব ফরম্যাট; Android 13+ restricted settings sideload-এ; Vivo ব্যাটারি আচরণ।
- Supabase-এ 0005 চলেছে কি; Gemma 4 E2B মালিকের ফোনে; বাংলা ASR ইঞ্জিন তুলনা।
- কোনো টেস্ট/বিল্ড/ডিভাইস চেক এই সেশনে চালানো হয়নি।

## ৯. মালিকের স্থায়ী নিয়ম (মেমরি থেকে)
শুধু বাংলা; প্রতিটি কাজের আগে স্পষ্ট "হ্যাঁ"; একবারে একটি কাজ; অনুমতি ছাড়া সাব-এজেন্ট নয়; Claude co-author trailer কখনো নয়; কিছু মোছা/ভাঙা নয়; অ্যাপে প্রযুক্তি-শব্দ নয়; স্কিমা বদলে প্রতিবার ম্যানুয়াল SQL (একটি একটি করে, Preflight→Execution→Verification); push-এর পর Render Manual Deploy চাইতে হবে ও `/health` commit+scheduler যাচাই; ফোন বিল্ড কেবল মালিকের স্পষ্ট OK-তে; প্রতিটি কাজের পর docs (TRANSFER.md, HANDOFF §0, memory) আপডেট।
