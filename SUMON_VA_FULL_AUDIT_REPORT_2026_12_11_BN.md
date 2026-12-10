# Sumon VA — পূর্ণাঙ্গ লাইভ অডিট রিপোর্ট (প্রমাণসহ, সহজ বাংলায়)

- **তারিখ ও সময় (ঢাকা):** ১১ ডিসেম্বর ২০২৬, রাত ০২:৪৬ – ০৩:১০
- **অডিটকৃত গিট কমিট (`main`):** `9ed5ae17b1218861847a65ad8f1ddf9a3d742ac4` (কোডে কোনো ভুয়া বা সাময়িক পরিবর্তন করা হয়নি — যা সত্যি অবস্থায় আছে তাই পরীক্ষা করা হয়েছে)
- **পরীক্ষিত আসল ফোন:** `vivo V2317` (Android 15, `1080x2400`, `440 dpi`, `arm64-v8a`), প্যাকেজ `com.masumon.sumonva` (`versionCode=48`, `versionName=1.0.0`)
- **পরীক্ষিত লাইভ সার্ভার:** `https://va-api.aboenterprise.com`
- **প্রমাণ সংগ্রহ স্থান (লোকালে, গিটে যায়নি):** `E:\sumon_VA\_private\audit-2026-12-11\` (৭০টি স্ক্রিনশট PNG, ৩৫টি UI XML ডাম্প, ২৫ সেকেন্ডের স্ক্রিন-রেকর্ডিং ভিডিও, `logcat` ও `meminfo`)

> **সততার মূলনীতি:** এই রিপোর্টে কোনো অনুমান বা পুরোনো ডকুমেন্ট দেখে "১০০%" লেখা হয়নি। যে অংশটি আসল ফোন, লাইভ সার্ভার বা সরাসরি পরীক্ষায় প্রমাণিত হয়নি, সেখানে স্পষ্ট লেখা হয়েছে: **"প্রমাণ নেই, তাই নিশ্চিত বলা যাচ্ছে না।"**

---

## ১. Muse কী কী বলেছিল এবং আমি কী কী পরীক্ষা করেছি

`MUST_READ_SUMON_VA_FULL_MASTER_PLAN_BN.md` (১০৫৬ লাইন) এবং `SUMON_VA_FULL_PLAN_WHY_NOT_100_BN.md` (৪৯৩ লাইন) পুরোপুরি পড়ে Muse যা যা দাবি ও নির্দেশ দিয়েছিল, তার বিপরীতে আমি যা যা সত্যিই চালিয়ে পরীক্ষা করেছি:

| Muse যা বলেছিল / নির্দেশ দিয়েছিল | আমি সত্যিই যা যা পরীক্ষা করেছি |
|---|---|
| `main` থেকে সর্বশেষ কাজ টেনে ধাপে ধাপে পুরো ব্যবস্থা পরীক্ষা করা | `git fetch origin main` ও `git pull --ff-only origin main` চালিয়ে `9ed5ae1` যাচাই করেছি এবং শেষ ১৫টি কমিটের diff পরীক্ষা করেছি |
| Backend, Frontend, Type, Lint, Jest, Pytest ও API চুক্তি মেলানো | `npx tsc --noEmit`, `npx eslint routes src modules`, `npx jest --verbose`, `cd server && pytest -q`, এবং `src/va/api.ts` বনাম FastAPI রুট Python স্ক্রিপ্ট দিয়ে মিলিয়েছি |
| Live সার্ভার ও Render (`health/ready`, auto-deploy, free tier সীমা) | `https://va-api.aboenterprise.com` এর `/`, `/health`, `/health/ready`, `/ready`, `/health/db`, `/.well-known/assetlinks.json` ও auth ছাড়া `/api/v1/admin/wa/overview` লাইভ কল করে সময় ও HTTP কোড মেপেছি |
| আসল Vivo ফোনে build/version, service, listener, battery, permissions | `adb` দিয়ে `dumpsys package`, `pm path`, `unzip -l base.apk`, `dumpsys deviceidle whitelist`, `dumpsys notification`, `dumpsys activity services`, `dumpsys meminfo`, `am start -W`, `logcat` নিয়েছি |
| প্রতিটি screen Light ও Night/Dark মোডে খোলা, Demo-র সাথে মেলানো, clip/overlap/48dp দেখা | `sumonva://` ডিপ লিংক ও ট্যাপ দিয়ে সব পৌঁছানো যায় এমন পর্দা (হোম, ড্রয়ার, ইনবক্স, চ্যাট, কথা বলুন, কাজ, সারাংশ, দোকান ও পেমেন্ট, নিয়ম, সেটিংস, মাধ্যম, আরও, সম্পর্কে, AI, AI অডিট, মাস্টার প্ল্যান, স্বাস্থ্য, অনুমতি, Vivo, রুটিন, রিপোর্ট, সেন্ট-অডিট, কল-লগ, অ্যালার্ট, স্ক্রিপ্ট, সিমুলেট, মডিউল পর্দা, ট্যুর, লক) Dark ও Light মোডে খুলে ৭০টি স্ক্রিনশট ও ৩৫টি UI XML পরীক্ষা করেছি এবং ২৫ সেকেন্ডের ভিডিও রেকর্ড করেছি |
| AI সংযোগ, কোটা, Brain, Roles, Hard Stops (টাকা/OTP/গ্রুপ/রাজনীতি/মাস্টার সুইচ) | লাইভ `/ai` ও `/health` স্ক্রিন থেকে ৭টি AI সংযোগের আসল অবস্থা দেখেছি, `/simulate` ফোনে চালিয়েছি এবং `pytest`-এ Hard-stop, F0 NLP, Coex ও Telegram টেস্ট পরীক্ষা করেছি |
| Voice এক চাপে শোনা ও বাংলা TTS | ফোনে `/f0?voice=1` খুলে সত্যিই Google Bangla Speech Recognizer এক চাপে চালু হয় কি না দেখেছি (`d_35_voice_modal.png`) |
| Local LLM inventory, ফোনের মডেল, SHA-256, APK-তে runtime আছে কি না | ফোনের `/storage/emulated/0/` স্ক্যান করে `.gguf` ফাইলের সঠিক byte ও SHA-256 নিয়েছি, `base.apk`-এর `lib/arm64-v8a/*.so` খুলে দেখেছি এবং `/ai` পর্দার Local LLM কার্ড পরীক্ষা করেছি |
| ৯০% WhatsApp Business Coexistence কাজের পথ | `/m/whatsapp` লাইভ স্ট্যাটাস (`d_26_m_whatsapp.xml`), `coex.py`, `wa_flow.py`, `wa_brain.py`, `wa_send.py`, `wa_config.py` ও টেস্ট পরীক্ষা করেছি |
| অপ্রয়োজনীয় জিনিস, Logo, Splash, Login ও SQL নিরাপত্তা | `assets/*.png`, `android/app/src/main/res/mipmap-*`, `app.json`, unmounted routers, ghost models ও `server/manual_sql/0005_unified_safety.sql` পরীক্ষা করেছি |

---

## ২. কোন কোন বিষয় লেখার সঙ্গে মিলেছে

1. **Automated Test ও Type/Lint (সম্পূর্ণ মিলেছে):**
   - `npx tsc --noEmit` -> **০ ত্রুটি** (Exit 0)
   - `npx eslint routes src modules` -> **০ ত্রুটি** (Exit 0)
   - `npx jest --verbose` -> **১৫/১৫ স্যুইট, ৮২/৮২ পাস** (`6.997s`)
   - `pytest -q` (সার্ভারে) -> **৯৪৮ passed, ০ failed, ০ xfailed** (`22.77s`, ২৯টি সতর্কবার্তা)
   - API চুক্তি (`src/va/api.ts` ↔ FastAPI): **৮২/৮২ ইউনিক ক্লায়েন্ট এন্ডপয়েন্ট মিলেছে, ০টি অনুপস্থিত** (সার্ভারে মোট ১৪০টি রুট রেজিস্টার্ড)।
2. **ফোনে ইনস্টল সংস্করণ ও ব্যাকগ্রাউন্ড সেবা (মিলেছে):**
   - `com.masumon.sumonva` `versionCode=48`, `versionName=1.0.0`, `lastUpdateTime=2026-12-10 07:23:00` (`dist/sumon-va-arm64.apk`, `23,741,551` বাইট, `SHA-256: ECE94A101CA52385259DB350DEE0A6F22CFA5A041D10246420F2FDC394F9D279`)।
   - `VaNotificationListener` সক্রিয় ও সিস্টেমে bound; `PollService` foreground-এ চালু; `dumpsys deviceidle whitelist`-এ `com.masumon.sumonva` যুক্ত; `POST_NOTIFICATIONS`, `RECEIVE_SMS`, `SEND_SMS`, `READ_SMS`, `READ_PHONE_STATE`, `READ_CALL_LOG`, `CALL_PHONE`, `BLUETOOTH_CONNECT`, `ACCESS_FINE_LOCATION`, `READ_CONTACTS`, `ACTIVITY_RECOGNITION` সব `granted=true`।
   - চলার সময় `logcat`-এ `ReactNativeJS:E = ০`, `AndroidRuntime:E = ০`, `FATAL = ০`।
3. **Render লাইভ সার্ভার ও নিরাপত্তা নিয়ম (মিলেছে):**
   - `/` (`200`, `259.3ms`), `/health` (`200`, `108.9ms`), `/health/ready` (`200`, `188.2ms`), `/health/db` (`200`, `131.2ms`, `database: connected`), `/.well-known/assetlinks.json` (`200`, `112.0ms`), auth ছাড়া `/api/v1/admin/wa/overview` (`401 Not authenticated`)।
   - ফোনে OTP কোড (`••••••`) মাস্কিং কাজ করছে (`d_34b_chat.png`), AI key-গুলো masked (`gsk_...9bTZ`, `csk-...rpvn`), ABO গোপন ঠিকানা খোলা দেখানো হচ্ছে না (`master-plan.tsx`), কোডে ও `wa_brain.py`-তে রাজনীতি, গ্রুপ ও টাকা/OTP hard stop অক্ষত।
4. **এক-ট্যাপ ভয়েস চালু ও চ্যাট লেআউট (মিলেছে):**
   - `/f0?voice=1` খুলতেই কোনো দ্বিতীয় ট্যাপ ছাড়া সরাসরি Google `RecognizerIntent` (`"বলুন, সহকারী শুনছে..."`, `Bangla (Bangladesh)`) চালু হয়েছে (`d_35_voice_modal.png`)।
   - চ্যাট পর্দা (`/contact`, `d_34b_chat.png`) হোয়াটসঅ্যাপের মতো পরিষ্কার: একটিই হেডার, নিচে বটম-বার নেই, স্ক্রল-টু-বটম তীর ও চিপসহ কম্পোজার আছে।
5. **Local LLM সম্পর্কে "সত্য বলা" নীতি (মিলেছে):**
   - `onDevice.ts`, `manifest.ts` ও `/ai` পর্দার `OnDeviceCard` (`d_38c_local_llm_ui_open.png`) কোনো ভুয়া সাফল্য দেখায় না; পরিষ্কার বলে *"এই ফোনের অ্যাপে ছোট মডেলের অংশ নেই"* এবং ডাউনলোড ও সুইচ বন্ধ রাখে।

---

## ৩. কোন কোন বিষয় মেলেনি (আসল ফোনে ধরা পড়া বড় অমিলসমূহ)

1. **AI সংযোগের আসল অবস্থা (বড় অমিল ও গরমিল):**
   - Muse ও A-012 রিপোর্টে বলা হয়েছিল *"৭টির মধ্যে ৫টি AI live চলছে, ২টিতে সমস্যা"*।
   - কিন্তু লাইভ ফোনে এখন দেখা যাচ্ছে উল্টো: **৭টির মধ্যে মাত্র ২টি সত্যিই চলছে (`Groq` ও `Cerebras`), বাকি ৫টিরই সীমা শেষ বা বিলিং সমস্যা (`Google Gemini`, ২টি `OpenRouter`, `Z.AI GLM` ৪২৯ ব্যালেন্স শেষ, `Mistral` ৪০২ পেমেন্ট প্রয়োজন)!**
   - তার ওপর `/ai` পর্দার Hero কার্ড (`d_13_ai.png`) লিখছে **"৬টি AI সচল আছে"** — অথচ একই পর্দার নিচে (`d_37_ai_connections.png`, `d_38_ai_local_llm_card.png`) এবং Home ব্যানার ও `/health` পর্দায় (`d_16_health.png`) ওইগুলোর সীমা শেষ দেখাচ্ছে! **কারণ:** `server/app/assistant/ai_hub.py` (লাইন ১০৭২)-এ `"working"` গোনার সময় `status in ("ok", "limit")` ধরা হয়েছে — অর্থাৎ যেগুলোর সীমা শেষ (`limit`), সেগুলোকেও `"সচল"` হিসেবে গুনে ফেলা হচ্ছে!
2. **সব ভেতরের পর্দার উপরের হেডার ১ ধাপ পিছিয়ে থাকা / ভুল শিরোনাম (`src/va/Page.tsx` + `AppHeader.tsx`):**
   - লাইভ ফোনে পর্দা বদলানোর সময় প্রায় প্রতিটি ভেতরের পর্দায় উপরের হেডার **আগের পর্দার শিরোনাম** দেখিয়েছে! যেমন:
     - `দোকান ও পেমেন্ট` (`/coex`) পর্দায় হেডার দেখিয়েছে *"সকালের হিসাব"* (`d_07_coex.png`)
     - `মাধ্যম ও অ্যাপ` (`/channels`) পর্দায় হেডার দেখিয়েছে *"সেটিংস"* (`d_10_channels.png`)
     - `অ্যাপ সম্পর্কে` (`/about`) পর্দায় হেডার দেখিয়েছে *"আরও"* (`d_12_about.png`)
     - `AI সংযোগ` (`/ai`) পর্দায় হেডার দেখিয়েছে *"অ্যাপ সম্পর্কে"* (`d_13_ai.png`)
     - `মাস্টার প্ল্যান` (`/master-plan`) পর্দায় হেডার দেখিয়েছে *"সহকারী কী করেছে"* (`d_15_master_plan.png`)
   - **আসল কারণ:** `Page.tsx` (লাইন ৫৫-৬২)-এ Stack-এ পেছনে থাকা আগের পর্দা পুনরায় রেন্ডার হলে `usePathname()` গ্লোবাল বর্তমান রুট নেয় এবং নিজের পুরোনো `title` দিয়ে `setPageHeader` ওভাররাইট করে ফেলে।
3. **ডার্ক মোডে সুইচের গোলাকার বোতাম (Knob) অদৃশ্য হয়ে যাওয়া (`src/ui/AppKit.tsx`):**
   - `নিয়ম`, `সেটিংস`, `দোকান ও পেমেন্ট`, `মাস্টার প্ল্যান`, `উত্তর পরীক্ষা` পর্দায় ডার্ক মোডে কোনো সুইচ চালু করলে পুরো পিলটি একরঙা `#C8F169` হয়ে যায় — ভেতরের গোলাকার বোতামটি মোটেও দেখা যায় না (`d_08_rules.png`, `d_09_settings.png`, `d_15_master_plan.png`, `d_25_simulate.png`)।
   - **কারণ:** `AppKit.tsx` লাইন ৫৩০-৫৩১-এ ডার্ক মোডে `colors.primary` এবং `design.lime` দুটোই `#C8F169`। Light মোডে এটি ঠিক দেখায় (`l_08_rules.png`)।
4. **`দোকান ও পেমেন্ট` (`/coex`) পর্দায় সংখ্যার লেবেল গায়েব (`routes/coex.tsx`):**
   - Dark ও Light দুই মোডেই *"পণ্য চালু/বন্ধ ও তালিকা"* কার্ডে শুধু **`৭৩   ৮   ২   ০`** সংখ্যাগুলো ভাসছে — নিচে বা পাশে **পণ্য / সেবা / কম্বো / ডেলিভারি এলাকা** কোনো লেখাই দেখা যাচ্ছে না (`d_07_coex.png`, `l_07_coex.png`)!
   - **কারণ:** `coex.tsx` লাইন ৩০৬-এ `statGrid` (`flexDirection: 'row', flexWrap: 'wrap'`) এর ভেতর `Stat` (`s.grow` = `flex: 1`) বসানোয় লেবেলের প্রস্থ `0` হয়ে গেছে।
5. **Logo ও Splash একরূপ না হওয়া (`MUST_READ §৩৩.১`-এর সাথে অমিল):**
   - `Splash.tsx`-এ সবুজ-লাইম (`#073B2E` + `#C8F169`) নতুন লোগো দেখা গেলেও **অ্যাপ আইকন (`assets/icon.png`, `assets/adaptive-icon.png`, `mipmap-xxxhdpi/ic_launcher_foreground.webp`), `অ্যাপ সম্পর্কে` (`d_12_about.png`) ও `লগইন` (`BrandMark.tsx`) এখনো পুরোনো নীল-সবুজ গ্রেডিয়েন্ট ও হলুদ তারার আইকন দেখাচ্ছে!**
   - `assets/monochrome-icon.png`-এ শুধু একটি সাদা `"S"` অক্ষর, এবং `assets/splash-blank.png` একটি সম্পূর্ণ কালো বর্গক্ষেত্র (যার ফলে ঠান্ডা শুরুর প্রথম ~১-২ সেকেন্ড কালো পর্দা থাকে ও Splash.tsx লোড হওয়ার সময় পেছনে পুরোনো নীল আইকন হালকা দেখা গেছে — `00c_splash_awake.png`)।
   - `Splash.tsx` লাইন ৬২-তে `"প্রস্তুত হচ্ছে... 5 সেকেন্ড"` — সংখ্যাটি ইংরেজি `5` (`৫` নয়)।
   - `about.tsx`-এ `BrandMark`-এর নিচেই আবার `সুমন সহকারী` শিরোনাম — একই সাথে দুইবার নাম দেখাচ্ছে (`d_12_about.png`)।
6. **হোম ও অন্যান্য UI ঘাটতি:**
   - হোম পর্দায় (`01b_home_loaded_dark.png`, `l_01_home.png`) Hero কার্ডের ভেতরে `"এখন কী করবেন?"` থাকার পরও ঠিক নিচে আরেকটি কার্ডে একই লেখা *"এখন কী করবেন? আপনার বার্তাগুলো দেখে নিচ্ছি..."* পুনরাবৃত্তি হয়েছে।
   - `নিয়ম` (`d_08_rules.png` ও `l_08_rules.png`) পর্দার ২য় ট্যাব কেটে **`"শেখানো ও ..."`** হয়েছে; `কথা বলুন` (`d_04_voice_f0.png`) পর্দায় **`"দ্রুত জিজ্ঞেস ..."`** কেটেছে।
   - `মাস্টার প্ল্যান` (`d_15_master_plan.png`) পরিচয়ে লেখা হয়েছে **`"সুমন ভাই ভাইয়ের"`** (দুইবার ভাই); `AI সংযোগ`-এ ইংরেজি error (`OpenRouter: 429 Provider returned error`, `429 Insufficient balance...`); `ইমেইল`-এ ইংরেজি `0টি` (`d_27_m_email.xml`), `Telegram`-এ ইংরেজি `35 জন` (`d_29_m_telegram.xml`), `বিজ্ঞপ্তি`-তে ইংরেজি `(15)` (`d_23_alerts.png`)।
   - **Render `/ready` পথ:** `MUST_READ`-এ `health/ready` বলা হয়েছে, কিন্তু `/ready` সরাসরি কল করলে `404` দেয়; আসল রুট হলো `/health/ready` (`200`)।
   - **`app.json` ও ডেড কনফিগ:** `app.json`-এ `"extra": {"router": {"root": "app"}}` (আসল রুট `routes`) এবং `extraProguardRules`-এ `com.rnllama.**` ও `com.imageanalysis.**` রাখা আছে, অথচ ওই প্যাকেজগুলো প্রজেক্টে নেই।

---

## ৪. কী কী বাকি রয়েছে

1. **AI সংযোগ (৭টির মধ্যে ৫টি অচল/সীমা শেষ):** `Gemini`, ২টি `OpenRouter`, `Z.AI` ও `Mistral`-এর কোটা/চাবি/বিলিং ঠিক করা।
2. **Local LLM লাইভ করা:** `llama.rn` (বা অনুমোদিত নেটিভ রানটাইম) যুক্ত করা, `Qwen2.5-1.5B-Instruct-Q4_K_M.gguf` নাকি `Qwen3-0.6B` কোনটি চলবে তা চূড়ান্ত করে অফিসিয়াল revision, exact bytes ও SHA-256 পিন বসানো, তারপর আসল ফোনে গতি/তাপ/ব্যাটারি/বাংলা মান পরীক্ষা।
3. **মালিকের আসল কণ্ঠে End-to-End Voice Test:** ধীর, দ্রুত, অর্ধেক বাক্য, সিলেটি, মিশ্র ভাষা, শোরগোল ও সংশোধন — ৮টি scenario আসল ফোনে মালিকের কণ্ঠে mic → transcript → server/brain → TTS সম্পূর্ণ যাচাই।
4. **Telegram বট ওয়েবুক যুক্ত করা:** `d_29_m_telegram.xml` অনুযায়ী `@SumonVA_bot` যুক্ত থাকলেও `Telegram থেকে বার্তা আসার পথ চালু` এখনো বাকি (`যুক্ত নয়`)।
5. **উপরে ধরা পড়া UI/UX বাগগুলো ঠিক করা:** `AppHeader` ১-ধাপ দেরি/ভুল শিরোনাম ফিক্স, ডার্ক মোডে `ToggleRow` knob রঙ ফিক্স, `Coex` `statGrid` লেবেল ফিক্স, নীল আইকন বদলে সবুজ-লাইম লোগো সব জায়গায় এক করা, হোমে ডুপ্লিকেট `"এখন কী করবেন?"` সরানো, `"শেখানো ও ..."` ও `"সুমন ভাই ভাইয়ের"` ঠিক করা, `"Working"` গণনায় `"limit"` বাদ দিয়ে সৎ সংখ্যা দেখানো, ইংরেজি সংখ্যা/error বাংলা করা।
6. **২–৩ দিনের Unopened Battery/Background Soak Test:** অ্যাপ না খুলে ২–৩ দিন রেখে Vivo ফোনে `VaNotificationListener` ও `PollService` বেঁচে থাকে কি না প্রমাণ। (আর Vivo Setup-এ ৫টির মধ্যে ৪টি টিক দেওয়া আছে; *"পেছনে বেশি বিদ্যুৎ খরচ চালু"* ১টি ধাপ বাকি — `d_18_vivo_setup.png`)।
7. **মালিকের সিদ্ধান্ত-নির্ভর কনফিগ:** ABO secret URL ABO admin-এ বসিয়ে লাইভ 200 পরীক্ষা, FCM (Firebase `google-services.json`), Email outbound SMTP ও লাইভ ইমেইল রিপ্লাই পরীক্ষা, এবং যদি কখনো চান SIP/LiveKit কলিং।

---

## ৫. কী কী হয়নি এবং কেন হয়নি

| কী হয়নি | ঠিক কেন হয়নি (আসল কারণ) |
|---|---|
| **Local LLM লাইভ ইনফারেন্স** | ১) `package.json` ও `base.apk`-তে কোনো `llama.rn` / `libllama.so` নেই; ২) `manifest.ts` `status: 'blocked'` ও সব পিন `null`; ৩) `manifest.ts`-এ নাম `Qwen3-0.6B` কিন্তু ফোনে আছে `Qwen2.5-1.5B-Instruct`; ৪) `routes/contact.tsx:688`-এ `onDeviceReady = false` হার্ডকোড। |
| **FCM দিয়ে ঘুমন্ত ফোন জাগানো** | `base.apk`-তে `firebase-messaging` (`google-services.json`) নেই এবং `FcmWakeReceiver` `AndroidManifest.xml`-এ `enabled="false"`। |
| **২–৩ দিনের Vivo Soak Test** | এটি সময়সাপেক্ষ বাস্তব ব্যবহার-নির্ভর পরীক্ষা; ৩০ মিনিটের অডিটে ২–৩ দিনের প্রমাণ তৈরি করা সম্ভব নয়। |
| **মালিকের কণ্ঠে আসল Voice E2E প্রমাণ** | অডিটের সময় মালিকের আসল কণ্ঠে ৮টি scenario কথা বলে STT→Server→TTS পরীক্ষা করা হয়নি (শুধু এক-ট্যাপ `RecognizerIntent` খোলা প্রমাণিত হয়েছে)। |
| **Telegram বট ইনবাউন্ড ও live ABO/Email reply** | Telegram-এ webhook এখনো যুক্ত হয়নি (`d_29_m_telegram.xml`); ABO webhook URL ও Email reply আসল বাইরের সার্ভারে লাইভ ট্রিগার করে দেখা হয়নি (SMTP/ABO মালিকের কনফিগ-নির্ভর)। |
| **Live WhatsApp / SIM AI Voice Call** | Meta Coexistence API দিয়ে লাইভ কল অডিও আসে না (প্ল্যাটফর্ম সীমা), এবং মালিকের সিদ্ধান্তে SIM calling আপাতত আগের মতোই রাখা হয়েছে। |

---

## ৬. কী কী সত্যিই কাজ করছে (লাইভ প্রমাণসহ)

1. **সার্ভার ও ডাটাবেজ (`https://va-api.aboenterprise.com`):** `/health`, `/health/ready`, `/health/db` ২০০ দিচ্ছে (`108–188ms`), auth গেট কাজ করছে (`401`), `pytest` ৯৪৮/৯৪৮ পাস, `tsc`/`eslint`/`jest` ১০০% পাস, API চুক্তি ৮২/৮২ ম্যাচ।
2. **অ্যাপের মূল ফ্রেম, ব্রিজ ও ব্যাকগ্রাউন্ড সেবা (Vivo V2317):** ইনস্টল, কোল্ড লঞ্চ (`1.877s`), `VaNotificationListener` bound, `PollService` foreground চালু, ব্যাটারি ছাড় চালু, সব রানটাইম পারমিশন granted, `logcat`-এ ০ ক্র্যাশ/০ JS error।
3. **WhatsApp Business Coexistence ইনবাউন্ড ও ডাটা সিঙ্ক:** `d_26_m_whatsapp.xml` অনুযায়ী `যুক্ত ও সচল`, **৯/১০ চেক পাস** (বাকি শুধু মাস্টার সুইচ বন্ধ থাকা), **৪,৩৯৯টি পুরোনো বার্তা** সিঙ্ক হয়েছে, ১,৮৮৯টি কনভারসেশন ইনবক্সে লোড হচ্ছে।
4. **বাস্তব ইনবক্স, টাস্ক, রিপোর্ট ও গোপনীয়তা:** হোম/ইনবক্স/টাস্ক/রিপোর্ট/AI অডিটে আসল সার্ভার ডাটা চলছে (যেমন ৩১৮টি উত্তর বাকি, ৪৮টি খসড়া, ১২১টি খোলা কাজ, ৭ দিনে ৯৭০টি বার্তা সামলানো, ৪,১২৮ অক্ষর Groq-এ, এবং চ্যাটে `••••••` OTP মাস্কিং)।
5. **সচল ২টি Free Cloud AI ও `/simulate`:** `Groq` (`openai/gpt-oss-120b`) ও `Cerebras` (`gpt-oss-120b`) সত্যিই কাজ করছে এবং ফোনের `/simulate` পর্দা সার্ভার থেকে আসল বাংলা খসড়া উত্তর ফেরত দিয়েছে (`d_40b_simulate.png`)।
6. **এক-ট্যাপ ভয়েস মোডাল খোলা (`d_35_voice_modal.png`):** `/f0?voice=1` খুলতেই বাংলা স্পিচ রিকগনাইজার চালু হয়।
7. **Email ও SMS ইনবাউন্ড রিডিং:** `/m/email`-এ `ইমেইল আসার ব্যবস্থা ঠিক আছে` (`৭১` অপেক্ষমাণ, `১০৬` তালিকা) এবং `/m/sms`-এ `সচল` (`৭৩` অপেক্ষমাণ, `১০১` তালিকা) দেখাচ্ছে।

---

## ৭. কী কী কাজ করছে না এবং কেন

1. **অটো-রিপ্লাই এই মুহূর্তে বন্ধ আছে:** মালিক নিজে হোম/রুলস-এ মাস্টার সুইচ বন্ধ রেখেছেন এবং `মাস্টার প্ল্যান`-এ `জরুরি বন্ধ চালু আছে` (`d_15_master_plan.xml`) — এটি নিরাপত্তা নিয়ম অনুযায়ী সঠিক আচরণ, কিন্তু তাই এখন কোনো অটো-উত্তর যাচ্ছে না।
2. **৭টির মধ্যে ৫টি AI সংযোগ (`Gemini`, `2x OpenRouter`, `Z.AI`, `Mistral`) কাজ করছে না:** ফ্রি কোটা শেষ / ৪২৯ / ৪০২ বিলিং ত্রুটি; তাছাড়া `ai_hub.py` `"limit"`-কেও `"working"` হিসেবে গুনে `/ai` পর্দায় বিভ্রান্তিকর `"৬টি AI সচল আছে"` দেখাচ্ছে।
3. **Local LLM ইনফারেন্স কাজ করছে না:** `llama.rn` নেই, `.so` নেই, পিন `blocked`।
4. **অনেক ভেতরের পর্দার AppHeader ভুল শিরোনাম দেখাচ্ছে:** `Page.tsx` + `AppHeader.tsx`-এর গ্লোবাল `usePathname()` রেস বাগের কারণে আগের পর্দার নাম আটকে থাকে।
5. **ডার্ক মোডে সুইচের গোলাকার বোতাম দেখা যায় না:** `AppKit.tsx` `ToggleRow`-এ ট্র্যাক ও নব দুটোই `#C8F169`।
6. **`দোকান ও পেমেন্ট` গ্রিড লেবেল গায়েব:** `coex.tsx` `statGrid` ফ্লেক্স-র‍্যাপ বাগে লেবেল ০ প্রস্থ হয়ে যায়।
7. **Telegram ইনবাউন্ড বট ও বট কমান্ড কাজ করছে না (`যুক্ত নয়`):** ওয়েবুক সেট করা হয়নি (`d_29_m_telegram.xml`)।
8. **FCM ঘুমন্ত ফোন জাগানো, Accessibility অটো-সেন্ড, ও Live SIP Call:** Firebase কনফিগ নেই, Accessibility বন্ধ (এবং নিরাপদ কারণে চালু রাখা হয়নি), SIP/LiveKit কনফিগ দেওয়া হয়নি।
9. **Login / Pair / Lock Gate-এর সরাসরি লাইভ ট্রিগার (অংশত প্রমাণ নেই):** মালিকের অ্যাকাউন্ট লগইন করা থাকায় আমি ইচ্ছা করে সাইন-আউট করিনি যাতে ডেটা/সেশন নষ্ট না হয়; আর `d_32_lock_setup.png`-এ `screencap` Status `-1` দিয়েছে এবং লগইন/পেয়ার পর্দার লাইভ টোকেন টেস্ট করিনি। **প্রমাণ নেই, তাই নিশ্চিত বলা যাচ্ছে না।**

---

## ৮. কোনগুলো অপ্রয়োজনীয় এবং বাদ দেওয়ার কথা ছিল (এবং এখনো আছে কি না)

`MUST_READ §৯.১২` ও `§৩৩.২`-এ যেগুলো যাচাই করে নিরাপদে বাদ দিতে বলা হয়েছিল, সেগুলোর বর্তমান সত্য অবস্থা:

| অপ্রয়োজনীয় / সন্দেহজনক জিনিস | এখনো আছে কি না ও প্রমাণ | মন্তব্য |
|---|---|---|
| **পুরোনো নীল/টিল অ্যাপ আইকন ও হলুদ তারা (`assets/icon.png`, `adaptive-icon.png`, `mipmap-xxxhdpi/ic_launcher_foreground.webp`)** | **হ্যাঁ, এখনো আছে!** (`d_12_about.png` ও `assets/` PNG-তে সরাসরি দেখা গেছে) | সবুজ-লাইম `#073B2E`/`#C8F169` ব্র্যান্ডিংয়ের সাথে অমিল; বাদ দিয়ে এক লোগো বসানো দরকার। |
| **`assets/splash-blank.png` (কালো বর্গক্ষেত্র) ও `assets/monochrome-icon.png` (সাদা "S")** | **হ্যাঁ, এখনো আছে!** | ঠান্ডা শুরুর প্রথম ২ সেকেন্ড কালো পর্দা তৈরি করে। |
| **`app.json`-এ অপ্রয়োজনীয় ProGuard নিয়ম (`com.rnllama.**`, `com.imageanalysis.**`) ও ভুল `extra.router.root: "app"`** | **হ্যাঁ, এখনো আছে!** (`app.json` লাইন ৩৭, ৭৫) | `package.json`-এ এগুলো নেই; প্রোজেক্ট রুট `routes`, `app` নয়। |
| **পুরোনো `pair.tsx` রুট ও মেনু এন্ট্রি (`কোড দিয়ে যুক্ত করুন`)** | **হ্যাঁ, এখনো আছে!** (`routes/pair.tsx`, `src/va/menu.ts:68`) | লগইন স্ক্রিন থেকেই পেয়ারিং ও টেলিগ্রাম/ফোন লগইন হয়; আলাদা পেয়ার পর্দা লাগবে কি না রিভিউ করা দরকার। |
| **Server-এ unmounted রাউটার (`auth.py`, `passkeys.py`)** | **হ্যাঁ, ফাইলে আছে** (মাউন্ট করা নয়, `inbox.py` শুধু `auth.py`-এর lockout helper ধার করে) | অক্ষতিকর কোয়ারেন্টিন, তবে `auth.py`-এর লকআউট হেল্পার আলাদা core মডিউলে নিলে অপ্রয়োজনীয় রাউটার সরানো যায়। |
| **Server-এ `models.py`-এর ৪৫+ Ghost Shop টেবিল (`products`, `orders`, `media_assets`, `blog_posts`, `coupons` ইত্যাদি)** | **হ্যাঁ, এখনো `models.py`-তে আছে!** | VA ডাটাবেজে এগুলো ব্যবহার হয় না (২৪টি `va_*` / `wa_*` বাদে বাকি ABO-র পুরোনো মডেল)। |
| **রুট ও `tools/` ফোল্ডারে পুরোনো লগ/ডক জঞ্জাল (`tools/*.log` ৬টি ফাইল, `mission-control/`, `sql_needed_for_owner.sql`, পুরোনো MD সমূহ)** | **হ্যাঁ, এখনো আছে!** | অপ্রয়োজনীয় `.log` ফাইল ও পুরোনো হ্যান্ডঅফ পরিষ্কার করলে রিপো হালকা হবে। |
| **`master-plan` পর্দায় `IMO-তে নিজে উত্তর` সুইচ** | **হ্যাঁ, এখনো দৃশ্যমান ও চালু অবস্থায় দেখিয়েছে (`d_15_master_plan.xml`)!** | `WHY_NOT_100 §৪.৪`-এ IMO/Messenger-এ অটো-সেন্ড বন্ধ/read-only রাখার কথা; এই সুইচ বিভ্রান্তিকর। |

---

## ৯. কোনগুলো যোগ করার কথা ছিল এবং যোগ হয়েছে কি না

| যোগ করার কথা ছিল (`MUST_READ §২৯`) | যোগ হয়েছে কি না | আসল প্রমাণ |
|---|---|---|
| Unified safe implementation (৭০ ফাইল) | **হ্যাঁ, যোগ হয়েছে** | `pytest` ৯৪৮/৯৪৮, `jest` ৮২/৮২, `tsc`/`eslint` ০ error |
| WhatsApp webhook সুরক্ষা, dedup, echo cancel, recovery sweep | **হ্যাঁ, কোডে যোগ হয়েছে** | `coex.py`, `wa_flow.py`, `test_wa_webhook_recovery.py`, `test_wa_webhook_route.py` |
| BSUID identity ভিত্তি ও SQL 0005 | **হ্যাঁ, যোগ হয়েছে** (`wa_contacts.phone` NOT NULL সীমাসহ) | `manual_sql/0005_unified_safety.sql`, `identity.py` |
| Brain/roles/confidence gate ও hard stops (রাজনীতি/টাকা/OTP/গ্রুপ/দাম) | **হ্যাঁ, যোগ হয়েছে** | `wa_brain.py`, `test_security_hard_stops.py`, `d_40b_simulate.png` |
| Telegram approval card hash/expiry ও family redaction | **হ্যাঁ, কোডে যোগ হয়েছে** | `telegram.py`, `test_telegram_approval.py` (বট ইনবাউন্ড এখনো `যুক্ত নয়`) |
| AI quota সুরক্ষা (`Retry-After`, capability routing) | **হ্যাঁ, যোগ হয়েছে** (কিন্তু `working` গণনা বাগ আছে) | `ai_hub.py` (`Retry-After` আছে, কিন্তু লাইন ১০৭২ `limit`-কে `working` গোনে) |
| Email dispatch, SMS cap, Other-app read-only ceiling | **হ্যাঁ, যোগ হয়েছে** | `dispatch.py`, `imap_mail.py`, `ModuleScreen.tsx` |
| One-tap Voice (`VoiceConversationModal` + Kotlin TTS stop) | **হ্যাঁ, কোডে যোগ হয়েছে ও Modal চালু হয়েছে** | `d_35_voice_modal.png`, `VaBridgeModule.kt` (`stopTtsLocked`) |
| Demo deep-green/lime UI, floating bottom bar, MoreBox | **হ্যাঁ, যোগ হয়েছে** (কিছু UI বাগসহ) | `PrimaryNav.tsx`, `AppKit.tsx`, লাইভ স্ক্রিনশট |
| Local LLM shadow-ready ভিত্তি (`gguf.ts`, `modelStore.ts`, `shadow.ts`) | **হ্যাঁ, ভিত্তি যোগ হয়েছে** (Runtime নয়) | `src/va/localLlm/*`, জেস্ট টেস্ট পাস |
| **Live Local LLM Runtime (`llama.rn`) ও Official SHA-256 Pin** | **যোগ হয়নি** | `package.json`, `base.apk` ও `manifest.ts` (`blocked`) |
| **একই সবুজ-লাইম Logo (`icon.png`, `BrandMark.tsx`)** | **যোগ হয়নি** | এখনো পুরোনো নীল আইকন (`d_12_about.png`) |

---

## ১০. Muse-এর পরিকল্পনা অনুযায়ী সব কাজ চলছে কি না

- **নিরাপত্তা ও নীতিগত দিক থেকে:** **হ্যাঁ, চলছে।** রাজনীতি বাদ, গ্রুপে অটো-উত্তর বন্ধ, মাস্টার সুইচ বন্ধ থাকলে সব বন্ধ, টাকা/OTP/দাম জিজ্ঞাসা hold, PII/OTP মাস্কিং (`••••••`), ABO একমুখী পুষ — সব কঠোরভাবে মানা হয়েছে।
- **আগের অডিটগুলোর মানের দিক থেকে:** **আংশিক ঘাটতি ধরা পড়েছে।** আগের A-010 থেকে A-013 রিপোর্টে সব ৩৪ রুট এবং সব UI ১০০% ঠিক আছে বলা হলেও আসল ফোনে সরাসরি স্ক্রিনশট দেখে `AppHeader` ১-ধাপ ভুল শিরোনাম, ডার্ক মোডে অদৃশ্য সুইচ নব, `Coex`-এর লেবেল গায়েব, পুরোনো নীল আইকন, `"Working"` AI গণনার গরমিল ও ইংরেজি `"5"`/`"429"` লেখা ধরা পড়েছে।
- **ধাপগুলোর বাস্তবায়ন:** কোডের ভিত্তি ও টেস্ট প্রায় সম্পূর্ণ, তবে লাইভ নির্ভরতা (AI কোটা, Local LLM runtime, আসল কণ্ঠ, ২–৩ দিন soak, Telegram webhook) এখনো সম্পূর্ণ নয়।

---

## ১১. Local LLM সত্যিই live হয়েছে কি না; না হলে ঠিক কোথায় আটকে আছে

**স্পষ্ট উত্তর: না, Local LLM এখনো মোটেও live হয়নি। এটি শুধু TypeScript shadow/verification ভিত্তি পর্যায়ে আছে।**

ঠিক কোথায় কোথায় আটকে আছে (১০০% প্রমাণসহ):
1. **প্যাকেজ ও নেটিভ বাইনারি অনুপস্থিত (প্রথম ও মূল বাধা):**
   - `package.json`-এ `llama.rn` বা কোনো local inference প্যাকেজ নেই।
   - Vivo ফোনে ইনস্টল করা `base.apk`-এর `lib/arm64-v8a/` তালিকা খুলে (`unzip -l`) পরীক্ষা করে দেখেছি — **`librnllama.so`, `libllama.so`, `libgguf.so` কিছুই নেই।**
   - `VaBridgeModule.kt:493` `isLlamaAvailable()` `false` ফেরত দেয় এবং `routes/contact.tsx:688`-এ `onDeviceReady = false` হার্ডকোড করা।
2. **Manifest সম্পূর্ণ `blocked` (দ্বিতীয় বাধা):**
   - `src/va/localLlm/manifest.ts`-এ `status: 'blocked'`, `url: null`, `revision: null`, `exactBytes: null`, `sha256: null`, `expectedArchitecture: null`, `expectedFileType: null`।
3. **মডেলের নাম অমিল (তৃতীয় বাধা):**
   - `manifest.ts` বলছে `Qwen3-0.6B.Q4_K_M.gguf`, কিন্তু ফোনের স্টোরেজে থাকা দুটি মডেলই হলো `Qwen2.5-1.5B-Instruct`:
     - `/storage/emulated/0/Apon/Qwen2.5-1.5B-Instruct-Q4_K_M.gguf` — **`986,048,768` bytes**, SHA-256: `1adf0b11065d8ad2e8123ea110d1ec956dab4ab038eab665614adba04b6c3370`
     - `/storage/emulated/0/Qwen2.5-1.5B-Instruct-Q5_K_M.gguf` — **`1,125,050,624` bytes**, SHA-256: `cf240adc57e126e86102335f6565fb23e523b28d287c75bdb0759f064e8bb572`
4. **ফোনের মেমোরি ও স্টোরেজ বাস্তবতা:**
   - ফোনে ফ্রি স্টোরেজ আছে `54 GB` (যথেষ্ট), কিন্তু মোট RAM `7,444 MB`-এর মধ্যে `7,237 MB` ব্যবহৃত (ফ্রি মাত্র `206 MB` + Swap `4,906 MB` ফ্রি)। তাই `Q4_K_M` (`~940 MB`) ছাড়া বড় মডেল চালালে ফোন গরম ও ধীর হওয়ার ঝুঁকি আছে, এবং আগে `llama.rn` ও অফিসিয়াল সোর্স থেকে `revision`/`SHA-256` মিলিয়ে বিল্ড করতে হবে।
5. **UI-তে সত্য অবস্থা:** `d_38c_local_llm_ui_open.png`-তে অ্যাপ নিজেই দেখায়: *"এই ফোনের অ্যাপে ছোট মডেলের অংশ নেই — ডাউনলোড ও সুইচ বন্ধ"*।

---

## ১২. পুরো app লেখা অনুযায়ী running হচ্ছে কি না

**সংক্ষেপে: হ্যাঁ, অ্যাপ ক্র্যাশ ছাড়াই চলছে এবং আসল সার্ভারের সাথে যুক্ত, কিন্তু লেখা (`MUST_READ`) অনুযায়ী সব অংশ নিখুঁত নয়।**

- **যা লেখা অনুযায়ী চলছে:** কোল্ড লঞ্চ (`1.877s`), ব্যাকগ্রাউন্ড `VaNotificationListener` ও `PollService`, ব্যাটারি হোয়াইটলিস্ট, ৩১+ পর্দা নেভিগেশন, চ্যাট পর্দা, OTP মাস্কিং, এক-ট্যাপ ভয়েস মোডাল, `/simulate` লাইভ টেস্ট, ও সার্ভার `/health` + `/health/ready` + `/health/db`।
- **যেখানে লেখা অনুযায়ী চলছে না:** ভেতরের পর্দার `AppHeader` আগের পর্দার শিরোনাম দেখায়, ডার্ক মোড সুইচের নব দেখা যায় না, `Coex` গ্রিডের লেবেল অদৃশ্য, মেমোরি ব্যবহার `TOTAL PSS ~1,074 MB` (`meminfo.txt`, ৪৫+ পর্দা খোলার পর — দীর্ঘ ব্যবহারে অপ্টিমাইজেশন দরকার), ৭টির মধ্যে ৫টি AI কোটা শেষ, Local LLM বন্ধ, এবং অটো-রিপ্লাই (মাস্টার সুইচ) বন্ধ।

---

## ১৩. Demo UI/UX-এর সঙ্গে প্রতিটি screen কত শতাংশ মিলেছে

অনুমোদিত `agent-handoff/demo/sumon-va-demo-design-2.html`-এর সাথে সরাসরি ফোনের Dark ও Light স্ক্রিনশট মিলিয়ে সৎ হিসাব:

| পর্দা / অংশ | রুট / কম্পোনেন্ট | Dark মোড | Light মোড | মূল অমিল / সমস্যা | Demo মিল % |
|---|---|---|---|---|---|
| **Splash স্ক্রিন** | `Splash.tsx` | দেখেছি (`00c`) | প্রযোজ্য নয় | প্রথম ১-২ সেকেন্ড কালো (`splash-blank.png`), পেছনে পুরোনো আইকনের ছায়া, ইংরেজি `"5"` | **৭৮%** |
| **App Icon & Logo** | `assets/`, `BrandMark` | দেখেছি (`d_12`) | দেখেছি (`l_12`) | সব জায়গায় পুরোনো নীল আইকন; সবুজ-লাইম লোগো নেই | **৩৫%** |
| **Bottom Navigation** | `PrimaryNav.tsx` | দেখেছি (`d_01`) | দেখেছি (`l_01`) | ভাসমান deep-green বার, উঁচু lime `"কথা বলুন"` নিখুঁত মিলেছে | **৯৬%** |
| **Side Drawer** | `Drawer.tsx` | দেখিনি | দেখেছি (`d_33`) | Light মোডে খুব পরিষ্কার, demo-র মতোই; Dark-এ আলাদা প্রমাণ নেই | **৯২%** |
| **Home (হোম)** | `routes/index.tsx` | দেখেছি (`01b`) | দেখেছি (`l_01`) | `"এখন কী করবেন?"` কার্ড ডুপ্লিকেট; বাকি hero/tiles/counts মিলেছে | **৮৮%** |
| **Inbox (ইনবক্স)** | `routes/inbox.tsx` | দেখেছি (`d_02`) | দেখেছি (`l_02`, `d_34`) | পরিষ্কার কার্ড, search, filter chips; `"গুরুত্বপূ..."` চিপ ডানে কাটা ও `115px` উচ্চতা (`<48dp`) | **৮৯%** |
| **Communication Hub** | `routes/communication.tsx` | দেখেছি (`d_03`) | প্রমাণ নেই | লোডিং সময় খালি ফাঁকা জায়গা, demo-র ২-কলাম প্যাস্টেল গ্রিড নেই | **৬৮%** |
| **Chat (কথোপকথন)** | `routes/contact.tsx` | দেখেছি (`d_34b`) | প্রমাণ নেই | ১ হেডার, OTP মাস্কিং, স্ক্রল-তীর, চিপ ও কম্পোজার খুব ভালো মিলেছে | **৯৩%** |
| **কথা বলুন (Assistant & Modal)** | `routes/f0.tsx` + `VoiceConversation` | দেখেছি (`d_04`, `d_35`) | দেখেছি (`l_04`) | Modal & এক-ট্যাপ mic দারুণ; তবে `/f0`-এ `"দ্রুত জিজ্ঞেস ..."` কাটা | **৮৮%** |
| **Tasks (কাজ)** | `routes/tasks.tsx` | দেখেছি (`d_05`) | দেখেছি (`l_05`) | Hero, ৪ ফিল্টার, প্রোগ্রেস বার মিলেছে; `"+ কাজ"` FAB ডানদিকে টেক্সট ঢাকে | **৯০%** |
| **Digest (সকালের সারাংশ)** | `routes/digest.tsx` | দেখেছি (`d_06`) | প্রমাণ নেই | ডেমোতে কার্ড গ্রিড ছিল; এখানে লোড অবস্থায় খালি থাকে, header lag | **৭৫%** |
| **Shop & Payments (Coex)** | `routes/coex.tsx` | দেখেছি (`d_07`) | দেখেছি (`l_07`) | **`৭৩ ৮ ২ ০`-এর লেবেল গায়েব**, dark সুইচ knob অদৃশ্য, dark-এ header lag | **৬৫%** |
| **Rules (নিয়ম ও অবস্থা)** | `routes/rules.tsx` | দেখেছি (`d_08`) | দেখেছি (`l_08`) | ২য় ট্যাব `"শেখানো ও ..."` কাটা, dark knob অদৃশ্য, header lag | **৭৮%** |
| **Settings (সেটিংস)** | `routes/settings.tsx` | দেখেছি (`d_09`) | দেখেছি (`l_09`) | Light দারুণ; Dark-এ সব সুইচ knob অদৃশ্য | **৮৪%** |
| **Channels (মাধ্যম ও অ্যাপ)** | `routes/channels.tsx` | দেখেছি (`d_10`) | দেখেছি (`l_10`) | এখানে সুইচ knob দৃশ্যমান (ভালো), dark-এ header lag (`সেটিংস`) | **৮৭%** |
| **More (আরও)** | `routes/more.tsx` | দেখেছি (`d_11`) | দেখেছি (`l_11`) | `_bot)` লাইন ভাঙা বাদে demo-র ৩-ভাগ তালিকার সাথে বেশ মিলেছে | **৯০%** |
| **About (অ্যাপ সম্পর্কে)** | `routes/about.tsx` | দেখেছি (`d_12`) | দেখেছি (`l_12`) | পুরোনো নীল আইকন, **ডাবল শিরোনাম**, dark/light উভয়ে header lag (`আরও`) | **৬২%** |
| **AI সংযোগ** | `routes/ai.tsx` | দেখেছি (`d_13`, `d_37`, `d_38`) | দেখেছি (`l_13`) | ভালো লেআউট ও Local LLM সৎ কার্ড; তবে header lag, raw `429` ইংরেজি ও `৬টি সচল` অসত্য সংখ্যা | **৭৯%** |
| **AI Audit (সহকারী কী করেছে)** | `routes/ai-audit.tsx` | দেখেছি (`d_14`) | প্রমাণ নেই | মেটাডেটা কার্ড পরিষ্কার, `groq`/`cerebras` ইংরেজি নাম ও header lag | **৮৩%** |
| **Master Plan** | `routes/master-plan.tsx` | দেখেছি (`d_15`, `d_39`) | দেখেছি (`l_15`) | `"সুমন ভাই ভাইয়ের"`, dark knob অদৃশ্য, header lag, `IMO অটো` সুইচ | **৭৬%** |
| **Health (স্বাস্থ্য)** | `routes/health.tsx` | দেখেছি (`d_16`) | দেখেছি (`l_16`) | পরিষ্কার কার্ড ও সৎ সমস্যা; dark-এ header lag | **৮৭%** |
| **Permissions (অনুমতি)** | `routes/setup.tsx` | দেখেছি (`d_17`) | প্রমাণ নেই | পরিষ্কার চেকলিস্ট; header lag | **৮৫%** |
| **Vivo Setup** | `routes/vivo-setup.tsx` | দেখেছি (`d_18`) | দেখেছি (`l_18`) | পরিষ্কার ৫ ধাপ; dark-এ header lag (`অনুমতি`) | **৮৬%** |
| **Routine (সময়সূচি)** | `routes/routine.tsx` | দেখেছি (`d_19`) | প্রমাণ নেই | পরিষ্কার তালিকা; header lag (`Vivo`) | **৮৪%** |
| **Report (রিপোর্ট)** | `routes/report.tsx` | দেখেছি (`d_20`) | প্রমাণ নেই | সুন্দর গ্রিড ও বার; header lag | **৮৭%** |
| **Sent Audit & Call Log** | `sent-audit.tsx`, `call-log.tsx` | দেখেছি (`d_21`, `d_22`) | প্রমাণ নেই | লোডিং অবস্থা দেখা গেছে (ডেটা রেন্ডারে আরও অপেক্ষা প্রয়োজন) — **পূর্ণ UI মিল নিশ্চিত নয়** | **প্রমাণ নেই** |
| **Alerts (বিজ্ঞপ্তি)** | `routes/alerts.tsx` | দেখেছি (`d_23`) | দেখেছি (`l_23`) | পরিষ্কার, কিন্তু ইংরেজি `(15)` ও dark-এ header lag (`কলের হিসাব`) | **৮৪%** |
| **Scripts (তৈরি উত্তর)** | `routes/scripts.tsx` | দেখেছি (`d_24`) | প্রমাণ নেই | ফর্ম ও বাটন সুন্দর; header lag (`বিজ্ঞপ্তি`) | **৮৫%** |
| **Simulate (উত্তর পরীক্ষা)** | `routes/simulate.tsx` | দেখেছি (`d_25`, `d_40b`) | প্রমাণ নেই | লাইভ কাজ করে; dark knob অদৃশ্য ও header lag (`তৈরি উত্তর`) | **৮৩%** |
| **Module Screens (`/m/*`)** | `routes/m/[key].tsx` | দেখেছি (`d_26`–`d_30`, `d_36`) | প্রমাণ নেই | প্রথম ১-২ সেকেন্ড header lag; বাকি চেকলিস্ট, Coex কার্ড ও সৎ অবস্থা ভালো | **৮৪%** |
| **Tour (পরিচিতি)** | `routes/tour.tsx` | দেখেছি (`d_31`) | প্রমাণ নেই | বাংলা সংখ্যা (`১ / ৫`), সুন্দর; header lag (`Messenger`) | **৮৬%** |
| **Lock Setup / Pair / Login / Profile** | `lock-setup`, `pair`, `login`, `profile` | `lock-setup`-এ `screencap -1`; বাকিগুলোর লাইভ স্ক্রিনশট নেওয়া হয়নি | নেই | **প্রমাণ নেই, তাই নিশ্চিত বলা যাচ্ছে না।** | **প্রমাণ নেই** |

**সামগ্রিক সৎ Demo মিল:** পরীক্ষা করা স্ক্রিনগুলোতে **~৮২%** (আগে যে ৯৫–১০০% বলা হয়েছিল, header lag, dark knob, Coex label ও পুরোনো লোগোর কারণে তা বাস্তবে ১০০% নয়)।

---

## ১৪. ৯০% WhatsApp Business কাজের পথ সত্যিই চলছে কি না

ধাপে ধাপে বাস্তব পরীক্ষা ও কোড মিলিয়ে সত্য চিত্র:

1. **Coexistence সংযোগ ও ইতিহাস সিঙ্ক — হ্যাঁ, চলছে:** `d_26_m_whatsapp.xml`-এ দেখা গেছে `সারাদিন হোয়াটসঅ্যাপ: যুক্ত ও সচল`, `৯/১০ ঠিক আছে`, **`৪,৩৯৯টি` পুরোনো বার্তা** সিঙ্ক হয়েছে এবং `১,৮৮৯টি` কনভারসেশন তালিকায় আছে।
2. **ইনবাউন্ড ওয়েবহুক, ডুপ্লিকেট রোধ ও নিরাপত্তা গেট — কোড ও টেস্টে প্রমাণিত:**
   - `coex.py`, `wa_flow.py`, `wa_brain.py`, `wa_config.py`-তে HMAC যাচাই, poison-item isolation, `dedup_key`, `owner echo cancel`, `BSUID` হ্যান্ডলিং (`wa_contacts.phone` NOT NULL সীমা ছাড়া), গ্রুপ অটো-রিপ্লাই বন্ধ, রাজনীতি বন্ধ, টাকা/OTP/দাম জিজ্ঞাসা hold ও `confidence_gate` সঠিকভাবে কাজ করছে (`pytest` ৯৪৮/৯৪৮ পাস)।
3. **কিন্তু এই মুহূর্তে বাস্তব অটো-রিপ্লাই (লাইভ পাঠানো) চলছে কি না — না, বন্ধ আছে, কারণ:**
   - **কারণ ১ (মালিকের নিরাপত্তা সুইচ):** হোম (`01b_home_loaded_dark.png`), রুলস (`d_08_rules.png`) ও মাস্টার প্ল্যান (`d_15_master_plan.xml`)-এ **মাস্টার সুইচ বন্ধ** (`সহকারী বন্ধ আছে`) এবং **`জরুরি বন্ধ চালু আছে`**!
   - **কারণ ২ (Cloud AI সীমা):** ৭টি AI সংযোগের ৫টিরই সীমা শেষ — কেবল `Groq` ও `Cerebras` চালু আছে; সেগুলো দিয়ে টেক্সট চললেও **ছবি ও ভয়েস বোঝার** জন্য `OpenRouter`/`Gemini` সীমা শেষ (`d_13_ai.png`, `d_37_ai_connections.png`)।
   - **কারণ ৩ (বাস্তব মেসেজ প্রুফ):** অডিটে আসল মানুষকে মেসেজ পাঠানো নিষিদ্ধ থাকায় লাইভ গ্রাহকের কাছে Meta Cloud API দিয়ে উত্তর ডেলিভারি হওয়ার এন্ড-টু-এন্ড প্রমাণ নেওয়া হয়নি — **লাইভ আউটবাউন্ড সেন্ডের প্রমাণ নেই, তাই নিশ্চিত বলা যাচ্ছে না।**
4. **সৎ সীমা:** WhatsApp Coexistence দিয়ে লাইভ WhatsApp কল অডিও শোনা বা কথা বলা যায় না।

---

## ১৫. কোন কাজ মালিকের হাতে, কোন কাজ আমার হাতে, কোন কাজ সময় নিয়ে পরীক্ষা করতে হবে

### ক) মালিকের হাতে (Owner-Only)
1. **বাকি ৫টি AI চাবি/কোটা/বিলিং ঠিক করা** (`Google Gemini`, ২টি `OpenRouter`, `Z.AI GLM`, `Mistral` — `/ai` পর্দায়)।
2. **মালিকের নিজস্ব সিদ্ধান্ত ও টেস্ট:** প্রস্তুত মনে করলে মাস্টার সুইচ ও `জরুরি বন্ধ` খুলে নিজের দ্বিতীয় নম্বরে বাস্তব WhatsApp মেসেজ পরীক্ষা করা।
3. **আসল কণ্ঠে ৮টি Voice Scenario পরীক্ষা** (ধীর, দ্রুত, অর্ধেক বাক্য, সিলেটি, মিশ্র, শোরগোল, সংশোধন — `কথা বলুন` পর্দায়)।
4. **Local LLM অনুমোদন:** `Qwen2.5-1.5B-Instruct-Q4_K_M.gguf` নাকি `Qwen3-0.6B` চালাবেন তা ঠিক করে অফিশিয়াল revision ও SHA-256 অনুমোদন।
5. **Vivo ব্যাটারির শেষ ১টি ধাপ:** `/vivo-setup`-এ *"পেছনে বেশি বিদ্যুৎ খরচ চালু (High background power)"* ফোনের সেটিংস থেকে নিশ্চিত করে টিক দেওয়া।
6. **ঐচ্ছিক কনফিগ (চাইলে):** Telegram বট অ্যাডমিন `"সংযোগ করুন"` চাপিয়ে ওয়েবুক চালু করা, ABO secret URL ABO অ্যাডমিনে বসানো, Firebase `google-services.json` (FCM), ও SIP/LiveKit তথ্য।

### খ) আমার হাতে (Antigravity কোড/UI ফিক্স — মালিক অনুমতি দিলে ঠিক করব)
1. **`AppHeader` ১-ধাপ ভুল শিরোনাম ফিক্স (`Page.tsx` + `AppHeader.tsx`)** — যাতে প্রতিটি পর্দায় সঠিক নাম দেখায়।
2. **ডার্ক মোড `ToggleRow` knob রঙ ফিক্স (`src/ui/AppKit.tsx:531`)** — `#073B2E` বা `#FFFFFF` কনট্রাস্ট দিলে সব সুইচ স্পষ্ট হবে।
3. **`Coex` `statGrid` লেবেল ফিক্স (`routes/coex.tsx`)** — যাতে `৭৩ ৮ ২ ০`-এর সাথে `পণ্য`, `সেবা`, `কম্বো`, `ডেলিভারি এলাকা` স্পষ্ট দেখায়।
4. **একীভূত Deep-Green/Lime Logo (`assets/icon.png`, `adaptive-icon.png`, `splash-blank.png`, `about.tsx`)** — পুরোনো নীল আইকন সরিয়ে সব জায়গায় এক লোগো + `about.tsx` ডাবল শিরোনাম ফিক্স + `Splash.tsx` বাংলা `৫`।
5. **`ai_hub.py:1072` সৎ `"working"` গণনা + বাংলা error/সংখ্যা** — `limit`-কে `working` গোনা বন্ধ করা, `429`/`402` ইংরেজি error বাংলা করা, হোমের ডুপ্লিকেট `"এখন কী করবেন?"` কার্ড ও `"সুমন ভাই ভাইয়ের"` ও `"শেখানো ও ..."` ঠিক করা।
6. **অপ্রয়োজনীয় জিনিস নিরাপদ পরিষ্কার** (`app.json` ডেড ProGuard/router extra, `tools/*.log`, `Master Plan`-এ অকার্যকর `IMO অটো` সুইচ, `pair.tsx` যাচাই)।
7. **(মালিকের অনুমতির পর)** `llama.rn` যুক্ত করে Local LLM ওয়্যারিং ও রিবিল্ড/রিসেট।

### গ) সময় নিয়ে পরীক্ষা করতে হবে
1. **২–৩ দিনের Unopened Vivo Battery/Background Soak Test** (অ্যাপ না খুলে নোটিফিকেশন/PollService জীবিত থাকে কি না)।
2. **টানা ২৪–৭২ ঘণ্টা Free AI কোটা রিসেট (`00:00 UTC`) ও অটো-সুইচ আচরণ**।
3. **Local LLM লাইভ হলে ফোনের তাপ, RAM (`~206 MB` ফ্রি অবস্থায় стабиল থাকে কি না), গতি ও বাংলা/সিলেটি মান পরীক্ষা।**

---

## প্রমাণ তালিকা (Evidence Index) ও Android §৩৪ সংক্ষিপ্ত চেকলিস্ট

- **ইনস্টল অ্যাপ:** `com.masumon.sumonva`, `versionCode=48`, `versionName=1.0.0`, `base.apk` `23,741,551` bytes, `SHA-256: ECE94A101CA52385259DB350DEE0A6F22CFA5A041D10246420F2FDC394F9D279`, `lastUpdateTime=2026-12-10 07:23:00`।
- **স্বয়ংক্রিয় টেস্ট:** `tsc --noEmit` (0), `eslint routes src modules` (0), `jest` (15/15 suites, 82/82 passed, 6.997s), `pytest` (948 passed, 0 failed, 0 xfailed, 22.77s), API contract (82/82 matched, 0 missing)।
- **লাইভ সার্ভার:** `/` `200` (259.3ms), `/health` `200` (108.9ms), `/health/ready` `200` (188.2ms), `/health/db` `200` (131.2ms), `/.well-known/assetlinks.json` `200` (112.0ms), `/api/v1/admin/wa/overview` `401` (119.4ms)।
- **ফোন পারফরম্যান্স ও লগ:** Cold start `1877 ms`, `meminfo TOTAL PSS: 1,099,627 KB (~1,074 MB)` (৪৫+ স্ক্রিন নেভিগেশনের পর), `logcat` filtered `1415` লাইনে `ReactNativeJS:E = 0`, `AndroidRuntime:E = 0`, `FATAL = 0`।
- **স্থানীয় ভিজ্যুয়াল প্রমাণ (`_private/audit-2026-12-11/`):**
  - ৭০টি স্ক্রিনশট (`00c_splash_awake.png`, `01b_home_loaded_dark.png`, `d_01`–`d_40b`, `l_01`–`l_23`)
  - ৩৫টি UI XML (`clips=0` সবগুলোতেই; `inbox`/`communication`/`channels` চিপে কিছু `<132px` ছোট টার্গেট)
  - ২৫ সেকেন্ডের ভিডিও (`720x1280`): `va_audit_walkthrough.mp4` (`1,257,829` bytes, `SHA-256: 10810a31bf097797ee308e2660120b92c2ffc315a2c2e6243363fdd72c52be5c`)
- **Android §৩৪ সংক্ষিপ্ত অবস্থা:**
  - Manifest & Permissions: **সফল** (প্রয়োজনীয় সব পারমিশন granted; `AccessibilityService` বন্ধ)
  - Background Listener & PollService & Whitelist: **সফল** (তবে ২–৩ দিন soak test **বাকি**)
  - Media/File/Intent/Deep Link: **সফল** (`sumonva://` দিয়ে সব পর্দা খোলে)
  - Security & Storage & Keystore: **সফল** (অডিটে কোনো সিক্রেট লিক হয়নি; `lock-setup`-এ `screencap` সুরক্ষা সক্রিয়)
  - ProGuard/Release & Version: **আংশিক** (`versionCode=48` ঠিক, তবে `app.json`-এ অব্যবহৃত ProGuard রুল ও পুরোনো লোগো রয়ে গেছে)
  - UI/Accessibility/Night Mode: **আংশিক** (`clips=0`, কিন্তু Dark knob অদৃশ্য, `AppHeader` lag, `Coex` লেবেল গায়েব, কিছু `<48dp` চিপ)
  - Privacy & Hard Stops: **সফল** (OTP মাস্কিং, গ্রুপ/রাজনীতি/টাকা/মাস্টার সুইচ অক্ষত; `IMO অটো` সুইচ সরানো দরকার)
