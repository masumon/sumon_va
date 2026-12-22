# SUMONIX AI (Sumon VA) — প্রজেক্ট মেমরি ও হ্যান্ডওভার নোট

**সর্বশেষ হালনাগাদ:** ২২ ডিসেম্বর ২০২৬ (রাত) · **সংস্করণ:** `2.0.1` (Android `versionCode 54`) · **ব্রাঞ্চ:** `main` (`a3d477b`) · **লাইভ সার্ভার কমিট:** `af78046`
**২২ ডিসেম্বরের পূর্ণ খাতা:** `docs/E2E_AUDIT_2026-12-22.md` (সব কাজ, পরীক্ষা ও বাকি বিষয়)
**মালিক:** সুমন ভাই (ABO Enterprise) · **প্যাকেজ আইডি:** `com.masumon.sumonva`
**লাইভ সার্ভার:** `https://va-api.aboenterprise.com` (Render, `/health` সচল ও শিডিউলার রানিং; WhatsApp Business Coexistence-ভিত্তিক)
**Firebase প্রজেক্ট (Push Wake):** `sumonix-ai` (লোকাল `android/app/google-services.json` + Render Secret File `/etc/secrets/sumonix-ai-firebase-adminsdk-fbsvc-72c9a1fd9f.json` সেট করা আছে)

---

## ১. প্রজেক্ট কাঠামো (Architecture & Folder Map)

| ফোল্ডার / ফাইল | কাজ |
|---|---|
| `routes/` | Expo Router-এর সব স্ক্রিন (হোম `index.tsx`, লগিন `login.tsx`, চ্যাট `contact.tsx`, ইনবক্স `inbox.tsx`, অ্যালার্ট `alerts.tsx`, মানুষ ও সম্পর্ক `profile.tsx`, সেটিংস `settings.tsx`, অনুমতি `setup.tsx`, Vivo সাজানো `vivo-setup.tsx`, F0 সহকারী `f0.tsx`, অন-ফোন AI `ondevice.tsx`) |
| `src/va/` | অ্যাপের কোর লজিক, API ক্লায়েন্ট (`api.ts`), নতুন ডিজাইন কিট (`ui/Kit.ts`, `chat/ChatKit.tsx`), পারমিশন ডেফিনিশন (`permissions.ts`), ব্যাকআপ ও SMS কার্ড (`BackupCard.tsx`, `SmsHistoryCard.tsx`), লোকাল LLM (`localLlm/`) |
| `modules/va-bridge/` | নেটিভ Android Kotlin মডিউল (`PollService.kt`, `VaFirebaseMessagingService.kt`, `NotifUi.kt`, `Receivers.kt`, `VaAutoSendService.kt`, `VaBridgeModule.kt`) — নোটিফিকেশন লিসেনার, লং-পোল, অ্যালার্ম, অটো-সেন্ড, শেয়ার-টু-F0, FCM Push Wake |
| `server/` | FastAPI + SQLAlchemy ব্যাকএন্ড (`app/api/v1/routes/`, `app/assistant/` — ব্রেইন `wa_brain.py`, ফ্লো `wa_flow.py`, বাংলাদেশ সময়/লোকেশন `timectx.py` + `presence.py`, ভয়েস TTS `wa_voice_tts.py`, টেলিগ্রাম বট `channels/telegram.py`, অ্যালার্ট/FCM `channels/alerts.py`) |
| `docs/new impliment/` | চূড়ান্ত ডিজাইন রেফারেন্স ও ইমপ্লিমেন্টেশন ডকুমেন্টস (**সংরক্ষিত**) |
| `docs/REMAINING_WORK.md` | দৈনন্দিন কাজের লগ ও বাকি কাজের সংক্ষিপ্ত তালিকা |

---

## ২. প্রমাণিত সম্পন্ন কাজ (১৮ ডিসেম্বর ২০২৬ পর্যন্ত)

### ক. ব্রেইন, AI, ভয়েস ও বাংলাদেশ কনটেক্সট (ব্যাকএন্ড)
- **স্বচ্ছ ভার্চুয়াল সহকারী পরিচয় ও ২–৪ ধাপে প্রয়োজন বোঝা (`wa_brain.py`, `wa_config.py`)**: প্রথম বার্তায় নিজেকে *"সুমন ভাইয়ের ভার্চুয়াল সহকারী"* হিসেবে পরিচয় দেয়, `max_questions=4` ধরে ২–৪টি কথার মাধ্যমে ৫W (কে, কী, কখন, কীভাবে, কেন) জেনে নেয়; যা নিজে শেষ করা সম্ভব তা শেষ করে, না পারলে পরিষ্কার টাস্ক ও খসড়া বানায়।
- **সিলেটি, সিলেটি বাংলিশ, বাংলাদেশি বাংলিশ, বাংলা ও ইংরেজি**: সব ঢং বুঝে প্রাপকের সম্পর্ক ও টোন অনুযায়ী উত্তর দেয়।
- **ভয়েস-টু-ভয়েস উত্তর (`wa_voice_tts.py`)**: ভয়েস মেসেজ এলে বাংলাদেশি কণ্ঠে (`bn-BD-PradeepNeural` / `bn-BD-NabanitaNeural`) OGG/Opus ভয়েস নোটে উত্তর পাঠায় (`voice_reply: True`)।
- **প্রতিটি উত্তরের উৎস ব্যাজ (`wa_assistant.py`)**: চ্যাটে সহকারীর প্রতিটি উত্তরের নিচে পরিষ্কার দেখায় — `ফোনের লোকাল AI`, `ক্লাউড AI`, `ক্লাউড AI + ব্রেইন সমন্বয়ে`, `ব্রেইন ও নিয়ম`, বা `ব্রেইন (অপেক্ষা বার্তা)`।
- **বাংলাদেশ সময় ও সেন্সর অটো-স্ট্যাটাস (`presence.py`)**: সংরক্ষিত GPS জায়গা > চলমান হলে `driving` > রাত ২২:০০–০৬:০০ স্থির থাকলে `sleeping` > বাংলাদেশের ৫ ওয়াক্ত ও শুক্রবার জুমার নামাজের সময় ফোন হাতে না থাকলে `prayer` > সকাল ১০:০০–রাত ২০:০০ ফোন স্থির থাকলে `busy`।
- **আসল WhatsApp অটো-রিপ্লাই প্রমাণিত**: লাইভ ফোনে ০৩:১৯ am-এর মেসেজে ০৩:২০ am-এ অটো-রিপ্লাই গেছে।

### খ. অ্যাপ UI/UX ও নেটিভ Android (ফ্রন্টএন্ড + ব্রিজ)
- **প্রফেশনাল লগিন পেজ (`routes/login.tsx`)**: নতুন হিরো, আইকনযুক্ত ইনপুট, পাসওয়ার্ড দেখুন/লুকান চোখ আইকন (রিসেট ট্যাবেও), কিবোর্ড Done-এ সরাসরি লগিন, বাংলা ডিজিট (`০১৭...`) মোবাইল নম্বর ফিক্স, সিকিউরিটি ফুটার।
- **ড্যাশবোর্ডে সরাসরি মেসেজ পড়া (`routes/index.tsx`)**: *"ভাই, কে কী জানালেন"* কার্ডে জরুরি/পরিবার/অপেক্ষমাণ মেসেজ সরাসরি পড়া ও ট্যাপে চ্যাটে যাওয়া; *"কারা কথা বলছেন"* চার্টের প্রতিটি ভাগ ক্লিকেবল।
- **দ্রুত ও প্রফেশনাল নোটিফিকেশন (`PollService.kt`)**: লং-পোল অপ্টিমাইজ (`wait=20`, `readMs=26s`, দ্রুত রিট্রাই) এবং সহজ বাংলা কপি (*"ভাই, [নাম] জানিয়েছেন: ..."*)।
- **Share-to-F0 ফিক্স (`MainActivity.kt`, `VaBridgeModule.kt`, `_layout.tsx`)**: যেকোনো অ্যাপ থেকে ছবি/রসিদ/ভয়েস Share করলে সরাসরি `/f0` খুলে বিশ্লেষণ করে (রিয়েল ফোনে `receipt_test.png` দিয়ে ক্র্যাশমুক্ত প্রমাণিত)।
- **সব কার্ড ও পারমিশন ক্লিকেবল ও ১০০% Nocturne Kit UX (`setup.tsx`, `vivo-setup.tsx`, `digest.tsx`, `permissions.ts`, `alerts.tsx`, `profile.tsx`)**: সব পারমিশন কার্ড ট্যাপে সঠিক Android সেটিংসে যায় (`voicefiles` ওয়াকথ্রুতে যুক্ত), মানুষের পাতায় ফোল্ড, ব্যাকআপ ও পুরোনো SMS নতুন Kit লুক, `setup`/`vivo-setup`/`digest` পুরোপুরি Nocturne Kit (`HeroBento`, `Section`, `Pill`, `ContextBadge`), হোম/ড্রয়ার/কন্ট্রোল শিট থেকে `৫০০ পরীক্ষা` সরিয়ে ক্লিন করা হয়েছে।
- **স্লো ও প্রফেশনাল স্প্ল্যাশ স্ক্রিন (`Splash.tsx`, `_layout.tsx`)**: দ্বিগুণ ধীর রিং অ্যানিমেশন, স্মুথ প্রোগ্রেস বার, ৩.৭ সেকেন্ড স্থায়িত্ব ও মসৃণ ফেড-আউট।
- **সেটিংসে সকালের সারাংশের সময় (`settings.tsx`)**: ০৭:০০ / ০৮:০০ / ০৯:০০ / ১০:০০ বেছে নেওয়ার পিকার (`notify.digest_time`)।
- **সিলেটি ভয়েস STT, F0 কমান্ড ও গুছানো উত্তর (`stt.py`, `wa_flow.py`, `f0.py`, `wa_ai.py`, `sms_gist.py`)**: Groq ও Cloudflare Whisper-এ সিলেটি ভোকাবুলারি + মালিকের শেখানো `sylheti_glossary` `prompt` হিসেবে যায়; `wa_flow.py` কনটেক্সট ফ্ল্যাগ ফিক্সড; `f0.py` সিলেটি ক্রিয়াপদ/অবস্থা (`রহিমরে কও`, `খাইল কে খল দিছে`, `কিতা খাজ বাকি`, `নামাজো যাইরাম`) বোঝে; `wa_ai.py` ১ লাইন মূল উত্তর + পয়েন্ট আকারে গুছিয়ে দেয়।
- **৪-স্তরের ক্লাউড + ব্রেইন + লোকাল AI ফলব্যাক (`ai_hub.py`, `wa_ai.py`, `f0.py`, `routes/f0.tsx`, `VoiceConversation.tsx`)**: ক্লাউড চ্যাট বাজেট `28s`, বিশ্রামে থাকা প্রোভাইডার বাদ দিয়ে `12`টি সচল ক্যান্ডিডেট চেষ্টা করে; `wa_ai.ask()` কনটেক্সট `privacy.mask_sensitive` করে পাঠানোয় মালিকের সাধারণ প্রশ্ন অকারণে ব্লক হয় না; ক্লাউড ব্যর্থ হলে সার্ভারের ব্রেইন আসল ডাটাবেজ থেকে `brain_fallback` উত্তর দেয়; `ai_busy`/`unknown`/অফলাইনে ফোনের Gemma 1B ধরে এবং উত্তরের উৎস ব্যাজ দেখায়।
- **কোড কোয়ালিটি ও রিগ্রেশন টেস্ট**: TypeScript ০ এরর, ESLint **০ এরর / ০ ওয়ার্নিং**, ১৯৫/১৯৫ Jest, **১,৮৩৩/১,৮৩৩ Pytest** (নতুন `server/tests/test_sylheti_voice_sms.py` সহ)।
- **Firebase Push Wake (`VaFirebaseMessagingService.kt`, `POST /api/v1/device/fcm-token`, `alerts.py`)**: Android ও Render সার্ভার (Secret File + `FCM_PROJECT_ID=sumonix-ai`) দুই দিকেই সম্পূর্ণ সেটআপ করা হয়েছে।

### খ-২. সর্বশেষ ফরেনসিক UI/UX ও ChatGPT-স্টাইল ভয়েস আপগ্রেড (`3c6a086` + `274dad5`)
- **কম্প্যাক্ট AI ও ড্যাশবোর্ড UX (`DecisionCard.tsx`, `index.tsx`, `NocturnePrimitives.tsx`, `TileGrid.tsx`)**: `DecisionCard`-এ ইনলাইন Expand/Collapse ও `P1` সরিয়ে `"জরুরি"`, হোম ফিড ও `HeadsUpCard`-এ স্পষ্ট টাইপোগ্রাফি + Expand/Collapse + `"গোপন (তালা-পর্দায় লুকানো)"`, `TileGrid` কন্টেন্ট-নির্ভর `minHeight: 96`, ৩০ সেকেন্ডের টাইমার আইসোলেট করে হোম রি-রেন্ডার কমানো।
- **WhatsApp ইনবক্স কম্প্যাক্ট টুলবার (`inbox.tsx`)**: বড় ৪টি কার্ডের বদলে ১ লাইনের হরাইজন্টাল আইকন টুলবার (`সাজিয়ে দিন`, `সব উত্তর পাঠান`, `বেছে নিন`, `সব কথোপকথন`) + কম্প্যাক্ট `"WhatsApp যুক্ত"` পিল।
- **দোকান ও পেমেন্ট (`coex.tsx`, `InfoHint.tsx`)**: `"নতুন পেমেন্ট যাচাই"` শিরোনামের পাশে ইনলাইন `ⓘ বিস্তারিত` Expand/Collapse ও কম্প্যাক্ট Nocturne Kit (বিকাশ/নগদ/রকেট/ব্যাংক অক্ষত)।
- **ChatGPT-স্টাইল ইন-অ্যাপ ভয়েস ও লাইভ অটো-টাইপিং (`useLiveDictation.ts`, `VoiceDictateBar.tsx`, `VoiceConversation.tsx`, `f0.tsx`, `contact.tsx`)**: কোনো বাইরের Google Speech পপ-আপ নেই; চ্যাটে মাইক চাপলেই লাইভ ওয়েভফর্ম বার + কথা বলার সাথে সাথে অটো লেখা ওঠে; আবার ক্লিক করে বন্ধ করলে মাইক পুরোপুরি মিউট/বন্ধ থাকে; বড় ৭৪px মাইক বাটন সরিয়ে সমান **৫২×৫২px** মিনিমাল কন্ট্রোল ডক।
- **অ্যাপ পারফরম্যান্স ও সাইজ**: `en`/`bn` রিসোর্স ফিল্টার + রিলিজ নেটওয়ার্ক ইন্সপেক্টর বন্ধ + `router.replace` নেভিগেশন (Graphics RAM ১২.৭ MB, APK ~৩৮ MB)।

### গ. টেস্ট ও রিয়েল-ফোন যাচাই প্রমাণ
- **TypeScript (`tsc --noEmit`)**: ০ এরর।
- **ESLint (`npx eslint .`)**: ০ এরর, **০ ওয়ার্নিং**।
- **ফ্রন্টএন্ড Jest**: ৩১/৩১ স্যুট, **১৯৫/১৯৫ পাস**।
- **ব্যাকএন্ড Pytest**: **১,৮৩৩/১,৮৩৩ পাস**।
- **রিয়েল ফোন (`10EDAX04RL0002X`, Vivo Android 15)**: **১৭/১৭টি পারমিশন কার্যকর** (`SCHEDULE_EXACT_ALARM` ব্যাটারি হোয়াইটলিস্ট থাকায় Android 15-এ অটোমেটিক সক্রিয়) এবং সব ব্যাকগ্রাউন্ড সার্ভিস সচল।
- **অফলাইন অন-ফোন AI**: Gemma 1B ৬ সেকেন্ডে অফলাইনে উত্তর দিয়েছে।

---

## ৩. পরবর্তী করণীয়

- Render ড্যাশবোর্ডে `274dad5` কমিট ডিপ্লয় হলেই লাইভ সার্ভারে সিলেটি ভয়েস STT প্রম্পট ও ৪-স্তরের ক্লাউড+ব্রেইন ফলব্যাক সক্রিয় হবে।
- ফোনে নতুন রিলিজ APK ইনস্টলের পর ChatGPT-স্টাইল ইনলাইন অটো-টাইপিং ও সিলেটি ভয়েস কমান্ড বাস্তবে যাচাই করা।

---

## ৪. ডেভেলপার কমান্ড ও সেফটি রুলস

- **ফ্রন্টএন্ড চেক**: `npx tsc --noEmit` এবং `npx jest --silent --maxWorkers=2`
- **ব্যাকএন্ড চেক**: `cd server && python -m pytest -q`
- **রিলিজ APK বিল্ড ও ফোনে ইনস্টল**:
  ```powershell
  cd android; .\gradlew.bat assembleRelease; cd ..; adb install -r android\app\build\outputs\apk\release\app-release.apk
  ```
- **কঠোর নিরাপত্তা নিয়ম**:
  - `android/app/google-services.json` এবং `*-firebase-adminsdk-*.json` কখনোই গিটে কমিট করা যাবে না (`.gitignore`-এ যুক্ত)।
  - মালিকের অনুমতি ছাড়া ডাটাবেজে নতুন টেবিল/কলাম যোগ করা বা বাইরের সার্ভারে তথ্য পাঠানো নিষেধ।
  - `docs/new impliment/` এবং `_private/` কখনো মোছা যাবে না।
