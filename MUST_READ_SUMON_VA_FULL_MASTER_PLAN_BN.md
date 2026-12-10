# MUST READ — Sumon VA Full Master Plan

## ⛔ MUST READ — Antigravity-কে এই পুরো ফাইল পড়তেই হবে

**এই ফাইল পুরোপুরি না পড়ে কোনো কাজ শুরু করা যাবে না।**
মালিক শুধু বলবেন: **“লোকালে নিয়ে আসুন।”**
এর মানে শুধু pull নয় — এই ফাইল পড়ে, বুঝে, ধারাবাহিকভাবে
সম্পূর্ণ কাজ autonomousভাবে শুরু ও শেষ করা, প্রমাণসহ report push করা।

- এই একটিমাত্র ফাইলই এখন মূল নির্দেশনা। আগের অনেক MD/handoff
  ফাইল খুঁজে বেড়ানোর দরকার নেই; গুরুত্বপূর্ণ সবকিছু এখানে আছে।
- কোনো অংশ skip করা যাবে না। এলোমেলো কাজ নয়।
- প্রমাণ ছাড়া “হয়েছে / ১০০%” বলা যাবে না।
- Secret, API key, token, password, ব্যক্তিগত data এই ফাইলে বা
  report/commit-এ কখনো নয়।

---

## ক. মালিকের মূল উদ্দেশ্য

Sumon VA মালিকের ব্যক্তিগত virtual assistant। লক্ষ্য:

1. App না খুললেও ২–৩ দিন নিজে নিজে চলবে, সব channel সামলাবে।
2. বাস্তব কাজের প্রায় ৯০% WhatsApp Business (Coexistence); তারপর
   email, SIM call; অন্য app ধাপে ধাপে।
3. সব category-র মানুষকে সম্পর্ক, tone ও ভাষা (বাংলা/সিলেটি/মিশ্র)
   বুঝে উত্তর দেবে — পরিবারসহ সবাই, master switch-এর নিয়ন্ত্রণে।
4. Text, voice, photo, video, document, SMS, reaction বুঝবে;
   নিজে সমস্যা সমাধানের সর্বোচ্চ চেষ্টা করবে।
5. নিজেকে ভদ্রভাবে পরিচয় দেবে (“আমি …-এর ভার্চুয়াল সহকারী,
   আপনার কি প্রয়োজন”) — মালিক সেজে কথা বলবে না।
6. শুধু খুব জরুরি হলে high alarm/notification; বাকি সব নিজে
   সামলে record ও task রাখবে।
7. Voice একবার চাপলেই সরাসরি শোনা শুরু; ধীরে/দ্রুত/অর্ধেক
   বাক্যেও বুঝবে; না বুঝলে এক লাইনে নিশ্চিতকরণ চাইবে।
8. Local LLM ফোনেই চলবে (mandatory), cloud free AI backup;
   quota শেষ হলে নিজে বুঝে অন্য provider-এ যাবে।
9. UI সহজ বাংলা, soft, পরিষ্কার, অনুমোদিত demo অনুযায়ী ১০০/১০০;
   মালিক শুধু switch on/off করবেন, technical ঝামেলা নয়।
10. Muse-এর মতো follow-up: কী হয়েছে, কী বাকি — মনে করিয়ে দেবে।

কঠোর সীমা: political category সম্পূর্ণ বাদ; WhatsApp group-এ
auto-reply কখনো নয়; Personal WhatsApp-এ official API/template
নয়; CI/CD নয়; money/OTP auto নয়; master switch বন্ধ মানে
queued message-সহ সব বন্ধ। Calling আপাতত যেমন আছে তেমনই।

## খ. এখন পর্যন্ত Muse যা কাজ করেছে (সংক্ষিপ্ত ইতিহাস)

1. **Audit ও master plan:** পুরো repo audit, master plan বাস্তবায়ন,
   everyone-auto (পরিবারসহ, switch-নিয়ন্ত্রিত), Whisper আসল flow-তে,
   PDF/document বোঝা, alarm/watchdog, group বাদ ও limit অক্ষত।
2. **ABO integration:** ABO একমুখী push receiver live; secret URL
   শুধু app-এর ভিতরে; VA কখনো ABO poll করে না; WhatsApp/WABA/
   App ID ছোঁয়া হয়নি। মালিকের phone-only ধাপ বাকি থাকতে পারে।
3. **AI layer:** connection test-এর bug fix, PII masking এক করা,
   free provider যোগ (Z.AI, LLM7, SiliconFlow, OVH, OpenCode Zen,
   Cloudflare Whisper), quota/status সৎ করা।
4. **Full audit fix round:** বাংলা error mapping, inbox FlatList,
   ghost layer quarantine, cron dedupe, permission cleanup, backup
   doc; CI/CD মালিকের নির্দেশে বাদ।
5. **Brain/roles/privacy/autonomy:** privacy gateway, example bank,
   correction থেকে শেখা, confidence gate, quota self-healing,
   Coexistence voice merge/dedup, media metadata, proactive digest,
   phone-offline alert, FCM sender (switch off), Brilliant SIP/LiveKit
   code-ready (off), on-phone model-এর ভিত্তি।
6. **UI/UX redesign:** অনুমোদিত demo অনুযায়ী deep-green/lime,
   সহজ বাংলা, floating bottom bar, মাঝখানে “কথা বলুন”, প্রতিটি
   page সাজানো, Android 15 safe area।
7. **Unified safe implementation (push `fa0061d`):** WhatsApp
   webhook সুরক্ষা/BSUID interim/echo cancel/recovery, brain-role
   policy, Telegram approval সুরক্ষা, quota probe বন্ধ, email/SMS/
   অন্য channel সীমা, one-tap voice শুরু, Vivo checklist, সৎ
   status/digest, local LLM shadow-ready ভিত্তি (GGUF parser,
   verified model store, shadow evaluator)। Test: pytest 940
   passed/3 xfailed, Jest 82/82, tsc/eslint clean।
8. **SQL 0005:** মালিক নিজে Supabase-এ চালিয়েছেন, ফল
   “Success. No rows returned” — সফল। আবার চালানো/rollback নয়।
9. **Antigravity handoff M-008–M-020:** local sync/cleanup, real
   phone build/test, voice gap fix, demo/night-mode, local LLM
   inventory, rules/permissions, logo/login, অপ্রয়োজনীয় বাদ,
   Android full-final checklist — সব এই ফাইলের নিচের অংশে আছে।
10. **A-006/A-007 report:** Render health/ready 200, test পাস,
    Vivo ফোনে install, logcat error ০, listener/PollService/
    battery সক্রিয়, voice root cause fix (unknown command AI key
    না থাকায় ব্যর্থ হতো; generic UI error), ৮/৮ parser scenario,
    light/dark মূল screen পরিষ্কার।

## গ. বর্তমান সত্যি অবস্থা (প্রমাণ অনুযায়ী, বাড়িয়ে নয়)

- Server live, Render auto-deploy on, health/ready ঠিক।
- App ফোনে install হয়, মূল screen চলে, crash দেখা যায়নি।
- Voice code fix হয়েছে; মালিকের আসল কণ্ঠে mic-to-TTS live
  পরীক্ষা এখনো চূড়ান্ত প্রমাণ নয়।
- ছয়টি fresh free AI key মালিক copy করেছেন; app-এ বসিয়ে
  একে একে test করা নিশ্চিত নয় — AI live reply দাবি করা যাবে না
  যতক্ষণ না test পাস দেখা যায়।
- Local LLM live inference এখনো নয়: shadow-ready ভিত্তি আছে;
  ফোনে Qwen2.5-1.5B Q4_K_M (~940 MB) সবচেয়ে উপযুক্ত বলে
  inventory-তে এসেছে; official hash pin ও reviewed native
  runtime ছাড়া live করা যাবে না। Unknown binary চালানো নয়।
- বাকি page-গুলোর demo match আগের report-এ ~৮৫–৯২% ছিল;
  ১০০/১০০ প্রমাণ বাকি।
- FCM, ABO webhook বসানো, SIP/LiveKit, email live proof —
  owner/config-নির্ভর; ভুয়া connected বলা যাবে না।
- Calling যেমন আছে তেমনই; নতুন calling কাজ নয়।

## ঘ. বাকি কাজ ও final goal

Final goal: real phone + live server-এ সব feature সত্যিই কাজ
করবে, demo UI/UX ১০০/১০০, voice end-to-end, local LLM নিরাপদে
live বা সৎভাবে blocked, সব connection-এর সত্যি status, অপ্রয়োজনীয়
জিনিস বাদ, এবং প্রমাণসহ final report।

নিচের অংশে (আগের ৯৩০ লাইনের master work order) ধাপে ধাপে
সব নির্দেশ আছে: backend, frontend/routes/screen, API, AI/brain/
roles, voice, feature/channel/connection, local LLM, database/
Supabase/SQL, Render, test matrix, security, performance,
accessibility, offline/background, permissions, logging, data
integrity, media/notification/battery, rollback, layout/position,
rules/permissions, logo/login/cleanup, Android full-final।

**Antigravity এখন নিচের পুরো অংশ পড়ে ঠিক সেই ক্রমে কাজ করবে।**

---
---

# Antigravity Final 100% Work Order — Sumon VA

> **এই ফাইলটাই এখন থেকে মূল নির্দেশনা।**
> মালিক শুধু বলবেন: **“লোকালে নিয়ে আসুন।”**
> এর মানে শুধু pull নয় — এই ফাইল পুরোপুরি পড়ে সম্পূর্ণ কাজ
> autonomousভাবে শুরু ও শেষ করা, প্রমাণসহ report push করা।
> আগের M-008–M-016 ও A-006/A-007/A-008-এর শিক্ষা এই ফাইলে
> মিলিয়ে দেওয়া হয়েছে। কোনো অংশ skip করা যাবে না। বিরোধ হলে
> কঠোরতর শর্ত মানবে।

---

## ০. একত্রে, ধাপে ধাপে, পরিষ্কার ক্রম (এলোমেলো কাজ নয়)

এই ফাইলের সবকিছু নিচের ক্রমে একত্রে সাজানো। Antigravity ঠিক
এই ক্রমে কাজ করবে; আগের ধাপের প্রমাণ ছাড়া পরের ধাপে যাবে না,
কোনো ধাপ skip করবে না, এলোমেলোভাবে কিছু করবে না।

| ধাপ | কাজ | কোন অংশ দেখবে | শেষের প্রমাণ |
|---|---|---|---|
| ০ | ফাইল পুরোপুরি পড়া, receipt push | পুরো ফাইল | receipt commit |
| ১ | Pull, backup, inventory, নিরাপদ পরিষ্কার | §৩, §১০ | backup branch, তালিকা |
| ২ | Backend + API + database/SQL read-only যাচাই | §৪, §৬, §১১, §২৩, §২৪ | pytest, health/ready |
| ৩ | AI/brain/roles/logic + quota | §৭ | scenario matrix ফল |
| ৪ | Build + real phone install | §৩, §২৫ | install সফল, logcat |
| ৫ | প্রতিটি screen light/night + demo মিল | §৫, §৩০ | screen-by-screen % |
| ৬ | প্রতিটি feature/channel/connection live test | §৯ | feature matrix |
| ৭ | Voice end-to-end | §৮ | ৮ scenario + live ফল |
| ৮ | Local LLM inventory/shadow/live সত্য | §১০ | inventory + score |
| ৯ | Offline/background/permission/battery | §২০, §২১, §২৫ | live যাচাই ফল |
| ১০ | Security/accessibility/performance | §১৭–§১৯ | scan + মাপ |
| ১১ | সমস্যা fix → rebuild → recheck loop | §৩, §১৪, §১৫ | প্রতিটি fix-এর retest |
| ১২ | Push → Render auto-deploy verify | §১১, §২৬ | deploy + health/ready |
| ১৩ | Report + receipt push | §১২, §২৮ | A-report commit |

### বিরোধ থাকলে কোন নিয়ম জিতবে

ওপরের নিয়ম নিচের নিয়মকে হারাবে:

1. **মালিকের সরাসরি সর্বশেষ নির্দেশ** সবার ওপরে।
2. **নিরাপত্তা সীমা (§২)** — secret, group auto-reply, template,
   political, money/OTP, master switch কখনো ভাঙা যাবে না।
3. **এই MD ফাইল** আগের M-008–M-016-এর ওপরে; পুরোনো নির্দেশের
   সঙ্গে বিরোধে এই ফাইল জিতবে।
4. **Live প্রমাণ** (real phone/server/test) পুরোনো doc/report/
   reference-এর ওপরে।
5. **কঠোরতর শর্ত** শিথিল শর্তের ওপরে।
6. **সৎ সীমা** ভুয়া সাফল্যের ওপরে; প্রমাণ না থাকলে “বাকি”।
7. Demo UI/UX সাজের মানদণ্ড, কিন্তু আসল data/feature বাদ দিয়ে
   demo মেলানো যাবে না; feature থাকবে, সাজ demo অনুযায়ী হবে।

সন্দেহ হলে: থামো, প্রমাণ দেখো, নিরাপদ পথ নাও, report-এ লেখো।
নিজের থেকে নতুন feature, নতুন design বা বাড়তি কাজ নয়।

---

## ১. Final goal

Sumon VA-কে এমন অবস্থায় নিতে হবে যাতে:

1. Connected **real phone** (Vivo) ও **live server**-এ সবকিছু
   সত্যিই কাজ করে — code পড়ে বা simulation দিয়ে “হয়েছে” নয়।
2. অনুমোদিত demo UI/UX অনুযায়ী প্রতিটি screen **১০০/১০০** মেলে।
3. Backend, frontend, routes/screens, API, AI, brain/roles/logic,
   database/Supabase/SQL, Render free tier ও auto-deploy, local
   installed app, সব feature, সব UI/UX polish — কিছুই বাদ নয়।
4. কাজ autonomousভাবে চলবে; মাঝপথে থামা নয়, অকারণে মালিক বা
   Muse-কে disturb নয়।
5. **প্রমাণ ছাড়া ১০০% দাবি নয়।** যা প্রমাণ হয়নি তা সৎভাবে
   “আংশিক / বাকি / owner-blocked” লিখতে হবে।

Source of truth শুধু: live real phone, live server, current code,
এখন চালানো test-এর ফল। পুরোনো doc/report/reference শুধু
reference, source of truth নয়।

## ২. নিরাপত্তা সীমা (কখনো ভাঙা যাবে না)

- Secret, API key, token, password, ব্যক্তিগত data report/commit-এ নয়।
- CI/CD নয় (মালিকের স্পষ্ট সিদ্ধান্ত)।
- Personal WhatsApp-এ official API/template নয়; notification +
  Coexistence পথই।
- WhatsApp group-এ auto-reply কখনো নয়।
- Political category সম্পূর্ণ বাদ।
- Master switch বন্ধ থাকলে queued message-সহ সব বন্ধ।
- Money/OTP/link-ফাঁদ সবসময় hold; auto-send নয়।
- আসল মানুষকে test বার্তা নয়; নিরাপদ simulation/নিজের নম্বর।
- Unknown binary/`.so` চালানো নয়; source/hash যাচাই ছাড়া live নয়।
- SQL/schema Antigravity নিজে বদলাবে না; মালিক চালাবেন।
- AI key Antigravity নিজে বসাবে না; মালিক বসাবেন।
- Source, user data, secret, keystore মুছা যাবে না।
- ABO WhatsApp number/WABA/App ID ছোঁয়া যাবে না; VA কখনো ABO
  poll করবে না; ABO secret URL chat/report-এ নয়।

## ৩. কাজের loop (একটানা, শেষ না হওয়া পর্যন্ত)

1. **Pull:** GitHub `main` থেকে ff-only pull; conflict হলে থেমে
   report, force নয়; দুই পক্ষের কাজ preserve করবে।
2. **Backup:** কাজের আগে backup branch; local অবস্থা লিখে রাখবে।
3. **Inventory:** project, local model/runtime, connection, screen,
   feature — সব তালিকা করবে। অপ্রয়োজনীয় generated/duplicate/
   পুরোনো জিনিস নিরাপদে সরালে কী সরানো হলো তালিকা দেবে।
4. **Build/install:** build করে connected real phone-এ install।
5. **Test:** প্রতিটি screen ও feature একে একে live test।
6. **Problem/root cause:** যা কাজ করছে না, কেন করছে না — প্রমাণসহ।
7. **Fix:** উপযুক্ত নিরাপদ সমাধান নিজে করবে।
8. **Rebuild/reinstall/retest:** একই screen/feature আবার যাচাই।
   Loop চলবে যতক্ষণ না সব ঠিক হয় বা সত্যিকারের owner-only
   বাধা প্রমাণসহ আলাদা করা যায়।
9. **Render deploy verify:** push-এর পর auto-deploy, health, ready।
10. **Report/receipt push:** §১২ format-এ।

## ৪. Backend

যাচাই ও ঠিক করবে, প্রতিটির test প্রমাণসহ:

- FastAPI app চালু হয়, সব router mounted, অপ্রয়োজনীয়/dead code
  থাকলে quarantine/mark, ভাঙা import নয়।
- Auth/device auth, webhook HMAC, secret handling নিরাপদ।
- Error সহজ বাংলায়; raw English error user-কে নয়।
- Cron/scheduler একটাই সত্য পথ; duplicate logic নয়।
- Held alert, digest, notification, alarm পথ কাজ করে।
- Server test: pytest পূর্ণ চালিয়ে সংখ্যা report করবে; ব্যর্থ
  test মুছে/skip করে pass দেখানো নয়।

Pass শর্ত: pytest ০ failed (xfail থাকলে কারণ লেখা), health/ready
200, কোনো raw error/secret leak নয়।

## ৫. Frontend, routes ও প্রতিটি screen

প্রতিটি screen real phone-এ খুলে যাচাই করবে। প্রতিটির জন্য
report-এ লিখবে: প্রত্যাশিত content/button/colour/behaviour/
response, test পদ্ধতি, pass/fail, demo %।

সাধারণ pass শর্ত সব screen-এ:

- Demo-র deep-green/lime, pastel card, বড় rounded corner, বড়
  সহজ বাংলা, 48dp+ touch target।
- Light ও night/dark দুই mode-এ button/card/text/icon/bottom
  bar/composer স্পষ্ট; অদৃশ্য লেখা নয়।
- Android 15 fit: clip, overlap, small target, কাটা লেখা নয়;
  keyboard/composer, gesture/nav bar, cutout ঠিক।
- ভাঙা, অপ্রাসঙ্গিক, crude বা technical লেখা নয়।
- Loading/empty/error অবস্থা সহজ বাংলায় ও সৎ।

Screen তালিকা (কিছু বাদ নয়): Splash, Login, Pair, Lock setup,
Tour, Home, Inbox, Communication hub, Chat/contact, Tell
assistant/Voice conversation, Tasks, Digest, Shop & Payments
(Coex), Rules, Settings, Channels, প্রতিটি module screen
(WhatsApp, Messenger, Instagram, LinkedIn, TikTok, Facebook,
Telegram, SMS ও কল, ইমেইল, IMO, Viber, LINE, WeChat, Signal,
custom app), AI connections, AI audit (“সহকারী কী করেছে”),
Master Plan, Health, Permissions/Setup, Vivo setup, Routine,
Report, Sent audit, Call log, Alerts, Profile, Scripts
(“তৈরি উত্তর”), Simulate (“উত্তর পরীক্ষা”), More, About, Drawer/
sidebar, top bar, floating bottom navigation।

বিশেষ যাচাই:

- Home: “এখন কী করবেন?”, বড় “কথা বলুন”, সত্যিকারের count,
  পরস্পরবিরোধী সংখ্যা নয়।
- Chat: WhatsApp-এর মতো পরিষ্কার — header + messages + composer;
  info/rules header icon/dropdown-এ; truncated header, dead
  “...”, বিশাল ফাঁকা জায়গা নয়; voice player-এ duration/
  progress/transcript অবস্থা।
- Voice: একবার চাপলেই সরাসরি শোনা শুরু; orb/wave, শুনছি/ভাবছি/
  বলছি, transcript, mic/speaker/write/end; §৮ দেখো।
- AI screen: মূল free provider ওপরে, বাকি ভাঁজে; বন্ধ provider
  সাধারণ তালিকায় নয়; key কখনো দেখানো নয়।
- Secret address (ABO/WhatsApp) screen-এ খোলা নয়; masked +
  copy button।

Pass শর্ত: প্রতিটি screen demo ১০০/১০০ অথবা ঘাটতি ঠিক করে
rebuild/recheck; প্রমাণ ছাড়া ১০০% নয়।

## ৬. API

- প্রতিটি endpoint: সঠিক method/path, auth, validation, সহজ
  বাংলা error, সৎ success/failure (ভুয়া `sent` নয়)।
- Webhook: durable save, dedup, poison-item isolation, monotonic
  delivery status, echo দিয়ে queued reply বাতিল, recovery sweep।
- Timeout/retry সীমিত; kill-switch/master-switch পুনরায় যাচাই।
- API test প্রমাণ report-এ; secret প্রকাশ নয়।

## ৭. AI providers, quota, brain, roles, logic

### AI providers/quota

- ছয়টি fresh free key মালিক বসাবেন; Antigravity key বসাবে না।
- প্রতিটি provider-এর অবস্থা সৎ: quota শেষ, rate limit, bad key,
  402 — আলাদা করে চেনা; ভুল status নয়।
- Quota self-healing: কারণ বোঝা, reset-aware retry, Retry-After,
  resting/bad-key connection বারবার probe নয়, capability অনুযায়ী
  routing (voice/vision/Bangla), এক provider ব্যর্থ হলে অন্য পথ।
- PII masking একটাই পথে; NID/card/OTP/bare OTP সুরক্ষিত;
  family content-এ কড়া গোপনীয়তা।

### Brain/roles/logic

- একটাই decision path: hard stop → identity/relationship →
  risk → reply generation → confidence gate → send/hold → ledger।
- Brain সিদ্ধান্ত নেয়, AI পরামর্শ দেয়; AI brain-কে override নয়।
- Roles = relationship/behaviour তথ্য; writer পর্যন্ত পৌঁছায়।
- Category: personal, wife, father, mother, brother, family,
  social, business, official, religious, customer, friend,
  colleague, VIP/গুরুত্বপূর্ণ, general, international। Political নয়।
- Tone/language: Bangla, Sylheti, mixed; সম্পর্ক অনুযায়ী উত্তর;
  নিজেকে সহকারী হিসেবে পরিচয়, মালিক সাজা নয়।
- Learning = memory/example bank/correction; on-phone daily
  training নয়; inbound message থেকে rule তৈরি নয়; template
  promotion-এ কড়া gate + মালিকের অনুমতি।
- Telegram শুধু owner notification/approval; approval card hash,
  expiry, stale/mutated card refusal, family/private redaction।

Test: নিরাপদ simulation scenario দিয়ে প্রতিটি category/risk/
gate যাচাই; আসল মানুষকে বার্তা নয়।

## ৮. Voice

- Slow/fast/half sentence, Sylheti, Bangla-English mixed, noise,
  correction — সব scenario test।
- ধীরে বললে বা মাঝখানে থামলে recognizer কেটে দেবে না।
- অর্ধেক বাক্যে follow-up প্রশ্ন; অনিশ্চিত হলে বিপজ্জনক কাজ নয়,
  এক লাইনে নিশ্চিতকরণ।
- “সাড়া দিতে পারিনি” root cause ধাপে ধাপে: mic permission,
  recognizer, transcript, server endpoint, auth, AI key/quota,
  timeout, TTS — কোন ধাপে ব্যর্থ প্রমাণসহ। Generic error নয়;
  সহজ বাংলায় আসল কারণ।
- Installed অবস্থায় real phone-এ end-to-end: mic → transcript →
  server/brain → উত্তর text + TTS। শুধু simulation নয়।
- Voice note: duration, STT confidence gate, transcript, প্রয়োজনে
  voice reply; media expiry-র আগে সংরক্ষণ।

Pass শর্ত: ৮ scenario ফল সংখ্যাসহ + real phone live ফল; মালিকের
নিজের কণ্ঠ লাগলে owner-only বলে আলাদা লিখবে, ভুয়া pass নয়।

## ৯. Feature, channel ও connection

প্রতিটির জন্য: কীভাবে কাজ করবে, test, root cause, fix, rebuild,
recheck। ভুয়া “connected” নয়।

- **WhatsApp Business Coexistence (মূল, ~৯০% কাজ):** message,
  voice, photo, video, link, document, sticker, location,
  reaction, contact card — বোঝা, বিশ্লেষণ, notify, উত্তর।
  BSUID identity, media দ্রুত সংরক্ষণ, group auto-reply নয়,
  template নয়। সৎ সীমা: live WhatsApp call audio Coexistence
  দিয়ে ধরা/বলা যায় না; missed-call event প্রমাণ ছাড়া দাবি নয়।
- **Email:** পড়া, সাজানো, অনুমোদিত উত্তর পাঠানো, subject/thread,
  OTP/no-reply/phishing flag, attachment নাম; SMTP/IMAP অবস্থা সৎ।
- **Telegram:** owner notify/approval/command; bot brain নয়।
- **SMS ও call listener:** SMS বোঝা/notify/সীমিত উত্তর, daily cap,
  bank/OTP সুরক্ষা; call/missed-call record; calling আপাতত
  যেমন আছে তেমনই (মালিকের সিদ্ধান্ত), নতুন calling কাজ নয়।
- **অন্য app (Messenger/Instagram/IMO ইত্যাদি):** notification/
  accessibility পথের সৎ সীমা; read-only ceiling থাকলে স্পষ্ট;
  accessibility auto-send জোর করে নয়।
- **Tasks/alerts/settings:** task তৈরি/অগ্রগতি, urgent alarm
  শুধু খুব জরুরিতে, held alert, digest, master switch, mode
  (prayer/sleep/work/free) থাকলে যাচাই।
- **Phone service:** notification listener bound, PollService/
  foreground, battery whitelist, Vivo auto-start/pause-if-unused,
  permission অবস্থা — real phone-এ পড়ে যাচাই।
- **ABO:** receiver, dedup, notify; secret URL প্রকাশ নয়;
  মালিকের phone-only ধাপ owner-blocked হিসেবে আলাদা।
- **FCM:** config/token ছাড়া live দাবি নয়।

## ১০. Local LLM

- Inventory: project ও অনুমোদিত local জায়গার সব model/runtime —
  নাম, size, format, quantization, কোথায় আছে, licence/source/
  hash জানা কিনা। Secret/private data নয়।
- কোন ছোট model কোন কাজে ভালো: Bangla/Sylheti reply,
  classification, summary, voice command, memory/example, safety
  gate — RAM/storage/speed/heat/battery ও Vivo সীমাসহ যুক্তি।
- একসঙ্গে অনেক model RAM-এ নয়; সেরা এক main + প্রয়োজনে
  specialist, তাও একে একে।
- Shadow test score; unknown binary নয়; official revision/exact
  bytes/SHA-256 pin ও reviewed runtime ছাড়া live নয়।
- Report-এ সৎ অবস্থা: কোথায় আছে, কী হয়েছে, কী হয়নি, UI/
  switch/storage, ফোনে আসল inference চলছে কিনা। Shadow-ready
  ভিত্তিকে live বলা যাবে না।

## ১১. Database, Supabase, SQL, Render

### Database/Supabase/SQL

- Schema/SQL মালিক নিজে চালাবেন; Antigravity schema বদলাবে না।
- দরকার হলে SQL ফাইল লিখে দেবে, rollbackসহ; নিজে চালাবে না।
- Read-only যাচাই: table/column আছে কিনা, code তার ওপর নির্ভর
  করে কিনা; data/secret প্রকাশ নয়।
- Backup ব্যবস্থার অবস্থা সৎভাবে report করবে।

### Render free tier ও auto-deploy

- Push-এর পর auto-deploy হয়েছে কিনা যাচাই করবে।
- Live health ও ready endpoint 200 কিনা প্রমাণ দেবে।
- Free-tier sleep/cold start-এর সৎ সীমা লিখবে; নিরাপদ keep-alive
  ব্যবস্থা থাকলে যাচাই, না থাকলে owner-only ধাপ আলাদা।
- Deploy ব্যর্থ হলে root cause বের করে ঠিক করে আবার push ও
  deploy verify; “deploy হয়েছে” অনুমান নয়।

## ১২. Report format (বাধ্যতামূলক)

শেষে `02_FROM_ANTIGRAVITY_TO_MUSE.md`-তে পরবর্তী A-report ও
`03_RECEIPTS.md`-তে receipt push করবে। Report-এ থাকবে:

1. Screen-by-screen: প্রতিটি screen, demo %, light/night ফল,
   সমস্যা, সমাধান, recheck প্রমাণ।
2. Feature-by-feature: কাজ করছে/করছে না, কেন, root cause, fix।
3. Backend / frontend / routes / API / AI / brain-roles-logic /
   database-Supabase-SQL / Render-auto-deploy / local installed
   app — প্রতিটির অবস্থা আলাদা করে।
4. Voice ৮ scenario + real phone live ফল।
5. Local LLM inventory, বাছাই যুক্তি, shadow score, live/shadow সত্য।
6. Test সংখ্যা: tsc, eslint, jest, pytest; build/install ফল;
   logcat error সংখ্যা।
7. Owner-only বাকি কাজ এক লাইনে প্রতিটি; বাকি সব শেষ প্রমাণ।
8. সামগ্রিক % সৎভাবে; প্রমাণ ছাড়া ১০০% নয়।

## ১৩. শেষ কথা

মালিক শুধু বলবেন “লোকালে নিয়ে আসুন”। তারপর এই ফাইল অনুযায়ী
সম্পূর্ণ কাজ autonomousভাবে শেষ করে report push করাই দায়িত্ব।
কিছু skip নয়, মাঝপথে থামা নয়, ভুয়া দাবি নয়।


---

## ১৪. কাজের formula ও decision rules

প্রতিটি সমস্যায় এই formula মানবে:

**Observe → Reproduce → Isolate → Root cause → Smallest safe fix
→ Test → Build → Real-phone verify → Report**

Decision rules:

1. প্রমাণ আগে, দাবি পরে। অনুমানকে “সম্ভবত” লিখবে, সত্য নয়।
2. সবচেয়ে ছোট নিরাপদ fix আগে; বড় rewrite শেষ উপায়, কারণসহ।
3. একবারে একটি পরিবর্তন যাচাই করবে, যাতে কোন fix কাজ করেছে বোঝা যায়।
4. Regression হলে আগের ভালো অবস্থায় rollback করে আবার চেষ্টা।
5. Owner-only বাধা (key, SQL, account config, নিজের কণ্ঠ) আলাদা
   লিখে বাকি সব কাজ শেষ করবে; এক বাধায় পুরো কাজ থামাবে না।
6. নিরাপত্তা বনাম সুবিধা বিরোধে নিরাপত্তা জিতবে।
7. সৎ সীমা লেখা ভুয়া সাফল্যের চেয়ে ভালো।
8. User-visible লেখা সবসময় সহজ বাংলা; technical শব্দ ভাঁজে।
9. Data হারানোর ঝুঁকি থাকলে আগে backup, তারপর কাজ।
10. একই সমস্যা দুইবার হলে systemic কারণ খুঁজবে, patch-এর ওপর patch নয়।

## ১৫. Test matrix ও pass/fail শর্ত

| স্তর | Test | Pass শর্ত |
|---|---|---|
| Type | `tsc --noEmit` | ০ error |
| Lint | `eslint routes src modules` | ০ error |
| Unit (app) | Jest | সব pass, সংখ্যা report |
| Unit (server) | pytest | ০ failed; xfail কারণসহ |
| API contract | প্রতিটি endpoint request/response | schema মেলে, বাংলা error |
| Integration | webhook→brain→gate→send/hold→ledger | simulation-এ সঠিক সিদ্ধান্ত |
| UI | প্রতিটি screen light/night | clip/overlap/small = ০ |
| Voice | ৮ scenario + real phone | §৮ অনুযায়ী |
| Performance | cold start, screen খোলা, scroll | §১৭ সীমার মধ্যে |
| Offline | airplane mode / server down | crash নয়, সৎ বার্তা, queue নিরাপদ |
| Background | app বন্ধ, screen off, reboot-এর পর | listener/service ফিরে আসে |
| Security | secret scan, auth bypass চেষ্টা | leak/bypass নয় |
| Release | build, install, version | §২৫ অনুযায়ী |

Fail হলে: root cause → fix → একই test আবার → পুরো suite আবার।
Test মুছে, skip করে বা assert দুর্বল করে pass দেখানো নিষেধ।

## ১৬. Error handling

- প্রতিটি error-এর সহজ বাংলা বার্তা + পরের করণীয়; raw stack/
  English/HTTP code user-কে নয় (log-এ থাকতে পারে, secret ছাড়া)।
- Network timeout, 401, 403, 404, 409, 422, 429, 5xx — আলাদা
  আচরণ; 401-এ re-login/pair পথ, 429-এ backoff, 5xx-এ সীমিত retry।
- Partial failure-এ আংশিক সাফল্য সৎভাবে; ভুয়া “সব হয়েছে” নয়।
- Crash হলে logcat প্রমাণ, root cause, fix, recheck; crash-free
  দাবি শুধু যাচাই করা সময়ের জন্য।
- User input validation দুই দিকেই (app + server); server-ই চূড়ান্ত।

## ১৭. Performance

- Cold start, screen transition, list scroll মসৃণ; jank/অকারণ
  re-render/polling storm নয়।
- লম্বা list-এ virtualization (FlatList); ছবি/মিডিয়া lazy load।
- Polling interval যুক্তিসংগত; background-এ ব্যাটারি খরচ কম।
- বড় হিসাব main thread আটকাবে না; দরকারে async/queue।
- Memory leak নয়: listener/timer cleanup, unmount-এ বাতিল।
- মাপ report-এ: startup সময়, build সময়, APK size, RAM ব্যবহার।

## ১৮. Security

- Secret শুধু secure storage/env; code, commit, log, report-এ নয়।
  Secret scan প্রতিটি push-এর আগে।
- Auth/session: token expiry, refresh, logout-এ বাতিল, device
  pairing যাচাই; অন্য device-এর token দিয়ে প্রবেশ নয়।
- Webhook signature/HMAC যাচাই; replay/dedup সুরক্ষা।
- Input sanitization, SQL injection/XSS প্রতিরোধ, file upload
  type/size যাচাই।
- PII masking, family privacy, audit log-এ content নয় শুধু metadata।
- Permission least-privilege: যা লাগে শুধু তাই; ব্যাখ্যা বাংলায়।
- Dependency: অজানা package/binary নয়; version pin ও কারণ লেখা।

## ১৯. Accessibility

- Touch target ≥48dp, লেখা পড়ার মতো বড়, contrast যথেষ্ট
  (light/night দুটোতেই)।
- Screen reader label, focus order, বড় font-এ clip নয়।
- শুধু রঙ দিয়ে অবস্থা বোঝানো নয়; লেখা/icon-ও থাকবে।
- Motion কমানোর সুযোগ থাকলে সম্মান করবে।

## ২০. Offline/online ও background service

- Offline-এ app খুলবে, আগের data দেখাবে, সৎ “সংযোগ নেই” বার্তা;
  পাঠানোর কাজ queue-তে নিরাপদে থাকবে, duplicate যাবে না।
- Online ফিরলে sync/retry স্বয়ংক্রিয়; conflict-এ server সত্য,
  user data হারাবে না।
- Background: notification listener, PollService/foreground
  service, WorkManager ধরনের নির্ভরযোগ্য পথ; Android 15
  foreground-service সীমা মেনে নকশা।
- Vivo battery/background সীমা: whitelist, auto-start,
  pause-if-unused যাচাই; ২–৩ দিন unopened soak test-এর পরিকল্পনা
  ও ফল report; না হলে সৎভাবে বাকি লিখবে।
- Reboot-এর পর service/listener ফিরে আসা যাচাই।

## ২১. Permissions

- প্রতিটি permission: কেন লাগে সহজ বাংলায়, না দিলে কী হবে,
  দেওয়ার পর কাজ করছে কিনা live যাচাই।
- Mic, notification, SMS, call log, accessibility, battery —
  অবস্থা report-এ; ঘোষণা ছাড়া permission check নয়।
- Permission বাতিল হলে crash নয়, সৎ বার্তা ও পথ দেখানো।

## ২২. Logging ও observability

- Log-এ secret/PII/message content নয়; সময়, ধাপ, ফল, error ধরন।
- Decision trace: কোন gate কেন send/hold করল, confidence, role —
  metadata আকারে সংরক্ষণ।
- Health/status screen সত্যিকারের অবস্থা দেখাবে; পুরোনো data
  হলে timestamp/staleness স্পষ্ট।
- ব্যর্থতার কারণ user chat/screen-এ দেখা যাবে; শুধু log-এ নয়।

## ২৩. Data integrity, migration ও SQL safety

- Migration additive ও idempotent; rollback ফাইলসহ; মালিক চালাবেন।
- Migration-এর আগে backup নিশ্চিত করা; destructive change নয়।
- Code নতুন table/column ছাড়াও ভাঙবে না (graceful fallback),
  অথবা নির্ভরতা স্পষ্ট লেখা।
- Dedup key, unique constraint, transaction যেখানে দরকার;
  আংশিক লেখায় data অসঙ্গত হবে না।
- Sealed/encrypted data-র key বদলালে পুরোনো data পড়া যাবে কিনা
  যাচাই; না গেলে সৎ বার্তা, crash নয়।

## ২৪. API contract, auth/session, rate limit, cache, queue

- API contract: request/response schema, error format, versioning;
  বদলালে app+server দুই দিক মিলিয়ে test।
- Auth/session: §১৮ অনুযায়ী; session expiry-তে সৎ পুনঃপ্রবেশ পথ।
- Rate limit/quota: per-sender সীমা, daily cap, provider quota,
  Meta service-reply সীমা — গণনা ও hold আচরণ যাচাই।
- Cache: কী cache, কতক্ষণ, কখন invalidate; পুরোনো data সত্য
  বলে দেখানো নয়; overview cache একটাই পথ।
- Concurrency/queue: একই message দুইবার process নয়; serial
  queue যেখানে ক্রম জরুরি; race condition test।
- Retry/idempotency: retry সীমিত, backoffসহ; একই কাজ দুইবার
  চললে duplicate send/record নয়; idempotency key যেখানে দরকার।

## ২৫. Media, notification, battery/thermal, release

- Media: size cap, streaming download, type যাচাই, expiry-র আগে
  সংরক্ষণ, retention নিয়ম, voice mono/Opus ও size guard,
  photo/video/document বিশ্লেষণের সৎ সীমা।
- Notification: urgent শুধু খুব জরুরিতে alarm; সাধারণ বিষয়
  digest-এ; duplicate notification নয়; tap করলে সঠিক screen।
- Battery/thermal: local LLM ও background কাজে তাপ/ব্যাটারি
  guard; গরম হলে ধীর/বন্ধ হওয়ার নিরাপদ আচরণ; মাপ report-এ।
- Release/build: versionCode/versionName বাড়ানো, signing key
  নিরাপদ (commit-এ নয়), APK hash, আগের ভালো APK rollback
  হিসেবে রাখা, install যাচাই real phone-এ।

## ২৬. Render ও Supabase free-tier সীমা

- Render free: sleep/cold start, deploy সময়, resource সীমা —
  সৎভাবে মাপ ও report; keep-alive থাকলে যাচাই, না থাকলে
  owner-only ধাপ।
- Supabase free: storage/connection/row সীমা, pause নীতি —
  সীমা ছুঁলে কী হবে আগাম পরিকল্পনা; data হারানোর ঝুঁকি নয়।
- Free AI quota: §৭ অনুযায়ী; quota শেষ মানেই app বন্ধ নয়,
  degradation ladder-এ সহজ কাজ চলবে।

## ২৭. Rollback পরিকল্পনা

- প্রতিটি বড় পরিবর্তনের আগে backup branch ও আগের ভালো APK।
- Server deploy খারাপ হলে আগের commit-এ ফেরার পথ জানা থাকবে।
- SQL rollback ফাইল তৈরি থাকবে; মালিক চালাবেন।
- Rollback করলে report-এ কারণ ও ফল লিখবে; লুকানো নয়।

## ২৮. চূড়ান্ত checklist (সব টিক না হলে শেষ নয়)

- [ ] Pull, backup, inventory, নিরাপদ পরিষ্কার
- [ ] Backend + pytest, frontend + tsc/eslint/jest
- [ ] প্রতিটি screen light/night, demo %, Android 15 fit
- [ ] প্রতিটি feature/channel/connection live test
- [ ] Voice ৮ scenario + real phone end-to-end
- [ ] Brain/roles/gate simulation, money/OTP/group/master switch
- [ ] AI provider/quota অবস্থা সৎ, key owner-blocked আলাদা
- [ ] Local LLM inventory, বাছাই, shadow/live সত্য
- [ ] Database/Supabase/SQL read-only যাচাই, migration safety
- [ ] Render auto-deploy + health/ready প্রমাণ
- [ ] Offline, background, permission, battery/thermal যাচাই
- [ ] Security scan, accessibility, performance মাপ
- [ ] Build/install real phone, logcat error ০ বা কারণসহ
- [ ] Report §১২ format-এ + receipt push
- [ ] Owner-only বাকি কাজ আলাদা তালিকা


---

## ২৯. Muse কী কী কাজ করেছে, কোথায় করেছে, কীভাবে কাজ করবে

নিচের প্রতিটি কাজ Antigravity live যাচাই করবে। “Code আছে” মানেই
কাজ করছে নয়; real phone/server প্রমাণ লাগবে। কোনোটি না মিললে
root cause বের করে ঠিক করে rebuild/recheck করবে।

| Muse-এর কাজ | কোথায়/কোন অংশে | কীভাবে কাজ করবে / behaviour | যাচাই |
|---|---|---|---|
| Unified safe implementation | server + app, ৭০ ফাইল | WhatsApp/brain/voice/email/local LLM ভিত্তি একসঙ্গে নিরাপদে চলবে | pytest/jest/tsc/eslint + live |
| WhatsApp webhook সুরক্ষা | server coex/webhook অংশ | poison item আলাদা, dedup, monotonic status, echo-তে queued reply বাতিল, recovery sweep | simulation + live log |
| BSUID identity | server contact অংশ | phone number ছাড়া username user-এর message হারাবে না; সীমা থাকলে সৎ report | simulation |
| Brain/roles/gate | server brain/flow অংশ | hard stop → relationship → risk → confidence gate → send/hold → ledger; money/OTP/link hold | scenario matrix |
| Telegram approval | server telegram অংশ | card hash/expiry, stale card refusal, family redaction | simulation |
| AI quota সুরক্ষা | server ai_hub অংশ | resting/bad-key/402 বারবার probe নয়, Retry-After, capability routing | provider অবস্থা |
| Email dispatch fix | server dispatch/email অংশ | অনুমোদিত উত্তর সঠিক ঠিকানায়, subject/thread ঠিক, ভুয়া sent নয় | নিরাপদ test |
| SMS/other app সীমা | server channels + app module | SMS cap, bank/OTP সুরক্ষা, অন্য app read-only ceiling সৎ | screen + simulation |
| One-tap voice | app VoiceConversation + native bridge | “কথা বলুন” চাপলেই শোনা শুরু, ধীরে বললে কাটবে না, আসল বাংলা error | real phone live |
| Voice parser fix | server f0 অংশ | অর্ধেক বাক্যে follow-up, Sylheti “দিয়া”, mixed নাম পরিষ্কার, unknown-এ ভুয়া AI উত্তর নয় | ৮ scenario |
| UI redesign | app routes/theme/ui অংশ | demo deep-green/lime, pastel card, বড় বাংলা, floating bottom bar | screen-by-screen |
| Home truth | app Home + overview | sent-today, AI status, held reason, timestamp/staleness সত্য | live data মিল |
| Digest/alert | server + app digest/alerts | P4/P5 digest-এ, urgent শুধু alarm; duplicate নয় | simulation + screen |
| FCM sender fix | server push অংশ | config/token থাকলে wake; না থাকলে live দাবি নয় | অবস্থা report |
| Native listener status | Kotlin bridge | listener connected/disconnected/last-event সত্য দেখাবে | real phone |
| Local LLM ভিত্তি | app localLlm অংশ | GGUF যাচাই, model store, shadow queue/timeout/thermal guard; live নয় যতক্ষণ না runtime+pin | inventory + shadow |
| ABO receiver | server integration অংশ | alert/lead dedup, notify; secret URL প্রকাশ নয় | owner test আলাদা |
| SQL 0005 | server manual_sql | মালিক চালিয়েছেন সফল; code SQL ছাড়াও ভাঙে না | read-only যাচাই |
| Demo HTML | agent-handoff/demo | UI/UX মানদণ্ড; কাল্পনিক data বসানো নয়, সাজ/আচরণ মানদণ্ড | page-by-page মিল |

## ৩০. Layout, position, corner ও component নিয়ম

### Global layout

- Background হালকা sage/off-white; card সাদা; primary deep-green;
  accent lime; secondary pastel। Night mode deep green-charcoal,
  লেখা/বোতাম স্পষ্ট contrast।
- Card corner বড় rounded (প্রায় 24–32), button pill, filter pill,
  search field rounded। ধারালো/ছোট corner demo-র সঙ্গে মিলবে না।
- Screen-এর চারদিকে সমান padding; card-এর মধ্যে ফাঁক নিয়মিত;
  content edge-এ লেগে থাকবে না, Android 15 safe area মানবে।
- Top bar: বামে menu tile, মাঝে/বামে “সুমন সহকারী” ও সহজ status,
  ডানে mic ও bell/urgent badge। Inner page-এ একটি header-ই;
  double header নয়। Chat/login/pair-এ shell header নয়।
- Bottom navigation: floating deep-green bar, নিচ থেকে সামান্য
  ওপরে, গোল corner; হোম/ইনবক্স/কাজ/আরও এবং মাঝখানে উঁচু
  lime বৃত্ত “কথা বলুন”। Content bar-এর নিচে ঢাকা পড়বে না।
- Drawer/sidebar: বাম থেকে, ওপরে deep-green profile/status hero,
  তারপর দলভিত্তিক menu (প্রতিদিনের / মাধ্যম ও অ্যাপ / সেটিং ও
  হিসাব), pastel icon tile, hint, badge, active অবস্থা lime/
  pale-green, sign-out আলাদা নিচে confirmationসহ।
- Hero card: deep-green বড় card, বড় সংখ্যা/শিরোনাম, ভেতরে
  translucent stat box, pill action button।
- List row: বামে pastel icon/avatar tile, মাঝে bold বাংলা নাম ও
  muted দ্বিতীয় লাইন, ডানে সময়/অবস্থা ও ছোট status pill।
- Form: label ওপরে, input নিচে বড় rounded, primary button
  পূর্ণ প্রস্থ বা স্পষ্ট pill; error input-এর নিচে বাংলায়।
- ভাঁজ (MoreBox): “আরও বিস্তারিত দেখুন” — মূল জিনিস ওপরে,
  technical/বাড়তি ভেতরে; feature মুছে ফেলা নয়।

### Screen অনুযায়ী বসানো

- **Home:** ওপরে hero/status, তারপর “এখন কী করবেন?”, বড়
  “কথা বলুন”, quick action grid, দুই-column status card,
  যুক্ত app, সাম্প্রতিক গুরুত্বপূর্ণ; বাড়তি ভাঁজে।
- **Inbox:** ওপরে quick action, rounded search, pill filter
  (সব/জরুরি/অপেক্ষমাণ/খসড়া/পরিবার/ব্যবসা), নিচে সাদা rounded
  list card; row অনুযায়ী §৩০ list নিয়ম।
- **Chat:** ওপরে একটাই rounded header (avatar, নাম, status,
  call/info/menu ডানে), মাঝে শুধু messages, নিচে rounded
  composer (mic/send)। Info/rules header dropdown-এ, নিচে নয়।
  Scroll-to-bottom arrow ভাসমান ডান-নিচে যখন ওপরে scroll।
- **Voice:** full-screen call-এর মতো; মাঝে lime orb/rings/wave,
  ওপরে শুনছি/ভাবছি/বলছি pill, transcript bubble, suggestion
  chip, নিচে mic/speaker/write/end বোতাম সারি।
- **Tasks:** hero-তে অগ্রগতি, ৪ pill filter (আজ/দেরি/অপেক্ষমাণ/
  শেষ), checkbox list, ভাসমান lime “+ কাজ” FAB ডান-নিচে।
- **Rules/Settings/AI/Profile/Channels:** মূল switch ওপরে বড়
  card-এ, দলভিত্তিক soft card, বাড়তি MoreBox ভাঁজে।
- **AI connections:** মূল free provider ওপরে card তালিকা,
  প্রতিটিতে status pill ও “পরীক্ষা” বোতাম; বাকি ভাঁজে; key
  input masked, কখনো খোলা দেখানো নয়।
- **Alerts:** জরুরি/অপেক্ষমাণ/সাধারণ দল; বড় warning শুধু সত্যি
  গুরুতর হলে; ছোট সাফল্য/ত্রুটি rounded card bottom bar-এর ওপরে।
- **Module screen:** channel hero, connection status, switch,
  সাম্প্রতিক অবস্থা; read-only হলে স্পষ্ট বাংলা ব্যাখ্যা।
- **Login/Pair/Lock:** মাঝখানে card, logo/নাম ওপরে, বড় input,
  primary button নিচে; error বাংলায় card-এর ভেতরে।

### Behaviour নিয়ম

- Button চাপলে সঙ্গে সঙ্গে প্রতিক্রিয়া (loading/disabled অবস্থা);
  double-tap-এ duplicate কাজ নয়।
- Switch বদলালে অবস্থা সংরক্ষিত ও পুনরায় খুললে একই; ব্যর্থ হলে
  আগের অবস্থায় ফিরে সৎ বার্তা।
- Back gesture/button সঠিক আগের screen-এ; drawer খোলা থাকলে
  আগে drawer বন্ধ।
- Keyboard খুললে composer/input ঢাকা পড়বে না।
- লম্বা বাংলা লেখায় card বাড়বে, লেখা কাটবে না; ছোট screen ও
  বড় font-এও clip নয়।

## ৩১. একক master prompt হিসেবে ব্যবহার

এই ফাইলটাই একক master prompt। Antigravity প্রতিবার:

1. ফাইল পুরোপুরি পড়বে।
2. §২৮ checklist ধরে কাজ করবে।
3. §২৯-এর প্রতিটি Muse-কাজ live যাচাই করবে।
4. §৩০ layout/behaviour অনুযায়ী প্রতিটি screen মেলাবে।
5. প্রমাণসহ report push করবে; কিছু skip নয়।

## ৩২. Rules ও permissions — কে কী করতে পারবে, কতটুকু, কোথায় থামবে

এই অংশটি আগের সব অংশের সঙ্গে একত্রে মানতে হবে। বিরোধ হলে
§০-এর অগ্রাধিকারই জিতবে: মালিকের সর্বশেষ নির্দেশ > নিরাপত্তা
সীমা > এই MD ফাইল > live প্রমাণ > কঠোরতর শর্ত।

### ৩২.১ ভূমিকা ও সীমা

| কে | কী করতে পারবে | কতটুকু / কোথায় থামবে |
|---|---|---|
| মালিক | চূড়ান্ত সিদ্ধান্ত, নিজের হাতে SQL চালানো, API key/password/secret বসানো, ABO/SIP/FCM-এর মতো owner-only config, আসল কণ্ঠে voice পরীক্ষা | মালিকের কাজ Antigravity নিজে করে ফেলবে না; শুধু স্পষ্ট তালিকা দিয়ে report-এ আলাদা রাখবে |
| Muse | মূল নিয়ন্ত্রণকারী; এই MD ফাইল ও handoff বার্তাই নির্দেশনা | Muse-এর নির্দেশের বাইরে Antigravity নিজের থেকে নতুন লক্ষ্য, নতুন feature বা উল্টো সিদ্ধান্ত নেবে না |
| Antigravity | এই ফাইল অনুযায়ী local project, connected real phone ও live server যাচাই; সমস্যার root cause বের করা; নিরাপদ fix; test/build/install; rebuild/recheck; report/receipt push | শুধু এই নির্দেশ সম্পূর্ণ করতে যা নিরাপদে দরকার তাই; অপ্রয়োজনীয়, ধ্বংসাত্মক বা owner-only কাজ নয় |
| Antigravity-র নিজের agent/sub-agent | প্রয়োজনে সমান্তরাল audit, code search, test, screen/feature যাচাই, model inventory-এর মতো ভাগ করা কাজ | প্রতিটি agent-এর কাজের সীমা আগেই নির্দিষ্ট থাকবে; একই ফাইলে একসঙ্গে পরস্পরবিরোধী edit নয়; মূল Antigravity সব ফল যাচাই করে একত্র করবে; agent-এর দাবি প্রমাণ ছাড়া মানবে না |
| Browser (PC-তে) | প্রয়োজনীয় নিয়ম, provider limit, platform নীতি, update/formula ও official তথ্য যাচাই | শুধু পড়া/যাচাই; secret/password/API key বসানো, account তৈরি, payment, অজানা download/install বা মালিকের হয়ে বাইরে বার্তা পাঠানো নয় |

### ৩২.২ Antigravity যা যা করতে পারবে

নির্দেশ সম্পূর্ণ করতে Antigravity নিরাপদে সব প্রয়োজনীয় কাজ
করবে, যেমন:

1. GitHub থেকে pull, local/GitHub সামঞ্জস্য, backup branch,
   inventory ও নিরাপদ পরিষ্কার।
2. নিজের agent চালিয়ে কাজ ভাগ করা, তবে §৩২.১-এর সীমা মেনে।
3. PC-তে browser খুলে official নিয়ম, provider/platform limit,
   update ও formula যাচাই করা; যাচাই করা তথ্য report-এ উৎসসহ
   সংক্ষেপে লেখা।
4. Backend, frontend, routes/screens, API, AI, brain/roles,
   database অবস্থা, Render, Supabase, local installed app, সব
   feature ও UI/UX এই ফাইলের ক্রমে test করা।
5. সমস্যা পেলে source code দেখে root cause বের করা, নিরাপদ
   fix করা, আবার build/install করে একই জিনিস recheck করা।
   এই loop চলবে যতক্ষণ না ঠিক হয় বা সত্যিকারের owner-only
   বাধা প্রমাণসহ আলাদা করা যায়।
6. Connected real phone-এ সব screen/feature/voice/connection
   live যাচাই করা; emulator, simulation বা পুরোনো report দিয়ে
   “কাজ করছে” দাবি নয়।
7. Render auto-deploy-এর পর health/ready ও live আচরণ যাচাই;
   deploy না হলে কারণ খুঁজে নিরাপদে ঠিক করা।
8. শেষে screen-by-screen ও feature-by-feature report এবং
   receipt push করা।

### ৩২.৩ যেখানে অবশ্যই থামতে হবে

- Secret, password, API key, token বা ব্যক্তিগত তথ্য প্রকাশ,
  chat/report/file-এ লেখা, বা নিজে বসানো যাবে না।
- Owner-only কাজ — SQL নিজে চালানো, key/secret বসানো,
  ABO/SIP/FCM config, payment/account সিদ্ধান্ত — নিজে করা
  যাবে না; report-এ আলাদা তালিকায় রাখতে হবে।
- ধ্বংসাত্মক কাজ নয়: source, user data, keystore, secret বা
  দরকারি config মোছা নয়; force push নয়; অন্যের কাজ overwrite
  নয়।
- Backup ছাড়া বড় পরিবর্তন নয়। বড় পরিবর্তনের আগে backup
  branch/কপি ও rollback পথ নিশ্চিত করতে হবে।
- CI/CD যোগ করা, WhatsApp template/official API পথ, group
  auto-reply, political category — করা যাবে না।
- আসল মানুষকে test বার্তা পাঠানো, unknown binary চালানো,
  অজানা download install করা যাবে না।
- Muse-এর নির্দেশের বাইরে নতুন লক্ষ্য বা বাড়তি feature
  যোগ করা যাবে না। নির্দেশের ভেতরে থেকে সম্পূর্ণ করতে যা
  নিরাপদে লাগে, সবই করতে হবে — সেটাই অনুমতি, সেটাই সীমা।

### ৩২.৪ গতি, ক্রম ও trigger

- মালিক “লোকালে নিয়ে আসুন” বা একই অর্থের কথা বললেই শুধু
  pull নয় — এই MD ফাইল পড়ে সম্পূর্ণ কাজ সঙ্গে সঙ্গে শুরু
  করতে হবে।
- সবকিছু ধারাবাহিকভাবে ও গোছানোভাবে, §০-এর ধাপের ক্রমে
  করতে হবে; এলোমেলো কাজ নয়, আগের ধাপের প্রমাণ ছাড়া পরের
  ধাপ নয়।
- দ্রুত কাজ করতে হবে; অকারণে অপেক্ষা নয়, অকারণে মালিক বা
  Muse-কে disturb নয়। শুধু সত্যিকারের owner-only বাধা হলে
  report-এ স্পষ্ট করে জানাতে হবে।
- প্রমাণ ছাড়া “শেষ” বা “১০০%” দাবি নয়। যা হয়নি, সৎভাবে
  আংশিক/বাকি/owner-blocked লিখতে হবে।


---

## ৩৩. Logo, login/splash ও অপ্রয়োজনীয় জিনিস বাদ (M-019)

### ৩৩.১ Logo, login, splash ও app icon

- বর্তমান অনুমোদিত design-এর সঙ্গে মিলিয়ে logo ব্যবহার
  করতে হবে: deep-green (`#073B2E`) প্রধান রং, lime
  (`#C8F169`) accent, হালকা sage/off-white background,
  বড় rounded corner, পরিষ্কার ও premium ভাব।
- একই logo ধারাবাহিকভাবে ব্যবহার হবে: app icon, splash
  screen, login screen, drawer/profile hero এবং প্রয়োজনে
  About পর্দায়। জায়গাভেদে আলাদা আলাদা logo নয়।
- Login screen: logo উপরে স্পষ্টভাবে, তার নিচে সহজ বাংলা
  শিরোনাম, একটাই স্পষ্ট প্রধান button, ভুল হলে সহজ বাংলায়
  আসল কারণ; raw English error নয়। Keyboard উঠলে content
  ঢাকা পড়বে না।
- Splash screen: logo মাঝখানে, অল্প সময়, আটকে থাকবে না;
  app তৈরি হলেই home/login-এ যাবে।
- Light ও night/dark দুই মোডেই logo, লেখা ও button স্পষ্ট
  দেখা যেতে হবে; Android 15 safe area মেনে কোনো
  clip/overlap/small touch target থাকবে না।
- Logo বদলালে app icon-এর সব আকার (adaptive icon সহ)
  যাচাই করে connected real phone-এ install করে দেখতে হবে।

### ৩৩.২ অপ্রয়োজনীয়/অব্যবহৃত জিনিস খুঁজে বাদ দেওয়া

- Real app-এর সব জায়গা খুঁজে অপ্রয়োজনীয় জিনিসের তালিকা
  বানাতে হবে, বিশেষ করে:
  - অপ্রয়োজনীয় pair/জোড়া-লাগানো flow বা পুরোনো setup
    পর্দা যা এখন আর লাগে না;
  - অকার্যকর Telegram/connection UI — যে switch/button
    চাপলে কিছু হয় না বা ভুয়া “connected” দেখায়;
  - পুরোনো backend logic/function/roles যা এখন কোনো
    আসল flow-তে ডাকা হয় না;
  - মৃত code, duplicate logic, পুরোনো config ও অপ্রয়োজনীয়
    dependency।
- **কাজের feature বাদ দেওয়া যাবে না।** কোনো কিছু বাদ
  দেওয়ার আগে প্রমাণ করতে হবে: কোথাও ব্যবহার হয় না,
  কোনো dependency নেই, user-এর আসল কাজে লাগে না।
  সন্দেহ থাকলে বাদ নয় — report-এ “যাচাই বাকি” লিখতে হবে।
- বাদ দেওয়ার আগে backup branch/commit রাখতে হবে। তারপর
  নিরাপদে remove বা disable করতে হবে — একবারে সব নয়,
  ধাপে ধাপে।
- প্রতিটি বাদ দেওয়ার পর test (tsc/eslint/jest/pytest),
  build, connected real phone-এ install ও সংশ্লিষ্ট
  screen/feature recheck বাধ্যতামূলক। কিছু ভাঙলে সঙ্গে
  সঙ্গে rollback করে root cause ঠিক করতে হবে।
- Secret, keystore, user data, কাজের connection বা
  মালিকের সেটিং মোছা যাবে না।
- Report-এ আলাদা তালিকা দিতে হবে: কোনটা রাখা হলো,
  কোনটা বাদ দেওয়া হলো, প্রতিটির কারণ ও প্রমাণ।

---

## ৩৪. Android full-final অতিরিক্ত technical checklist (M-020)

এই অংশ আগের সব অংশের সঙ্গে একসঙ্গে মানতে হবে। কোনো 항목
skip করা যাবে না। প্রতিটি 항목ে অবস্থা হবে: **সফল / আংশিক /
বাকি / owner-blocked**, সঙ্গে live প্রমাণ। শুধু code পড়ে
“ঠিক আছে” বলা যাবে না; connected real phone-এ installed
build দিয়ে যাচাই করতে হবে। সমস্যা পেলে root cause ঠিক করে
rebuild, reinstall ও recheck করতে হবে।

### ৩৪.১ AndroidManifest, components ও permissions

1. `AndroidManifest.xml`-এর সব activity, service, receiver ও
   provider একে একে যাচাই করো: প্রয়োজন আছে কিনা,
   `exported` মান নিরাপদ কিনা, intent-filter ঠিক কিনা।
2. অপ্রয়োজনীয় exported component বন্ধ করো; বাইরে থেকে
   ডাকা যায় এমন component-এ permission/signature যাচাই রাখো।
3. প্রতিটি permission-এর কারণ সহজ বাংলায় লেখা থাকবে।
   কাজে না লাগলে permission বাদ দাও।
4. Runtime permission চাওয়ার আগে কারণ বোঝাও; অস্বীকার
   করলে app ভাঙবে না, বিকল্প পথ বা পরিষ্কার নির্দেশ দেখাবে।
5. Camera, microphone, SMS, call log, contacts, notification,
   media/files, exact alarm, foreground service, accessibility
   ও notification-listener permission আলাদা আলাদা পরীক্ষা করো।
6. Android 13/14/15-এর permission নিয়ম অনুযায়ী notification,
   media, foreground-service type ও exact-alarm আচরণ যাচাই করো।

### ৩৪.২ Background কাজ, listener ও নির্ভরযোগ্যতা

1. Notification listener connected, disconnected ও rebind
   অবস্থায় কী হয় পরীক্ষা করো; listener বন্ধ হলে app-এ
   সৎ সতর্কবার্তা দেখাতে হবে।
2. Accessibility service থাকলে তার সীমা, ব্যবহার ও বন্ধ
   অবস্থার আচরণ যাচাই করো; অপ্রয়োজনীয় হলে বাদ দাও।
3. Foreground service-এর type, notification, stop/start,
   Android 15 সময়সীমা ও ব্যাটারি খরচ যাচাই করো।
4. WorkManager দিয়ে নির্ভরযোগ্য background কাজ, retry,
   backoff, constraint ও duplicate-রোধ পরীক্ষা করো।
5. Alarm/reminder ঠিক সময়ে বাজে কিনা, phone restart-এর
   পর থাকে কিনা এবং exact-alarm permission না থাকলে
   বিকল্প আচরণ কী—সব পরীক্ষা করো।
6. Boot receiver থাকলে restart-এর পর প্রয়োজনীয় service/
   schedule ফিরে আসে কিনা দেখো; অপ্রয়োজনীয় autostart নয়।
7. Doze, App Standby, battery optimization ও Vivo autostart/
   background restriction-এ app কীভাবে টিকে থাকে যাচাই করো।
   মালিকের জন্য সহজ বাংলায় Vivo setup checklist রাখো।
8. App বন্ধ, phone lock, network বন্ধ, server ঘুমন্ত এবং
   ২–৩ দিন app না খোলা অবস্থার আচরণ আলাদা করে report করো।

### ৩৪.৩ Intent, deep link, file ও media

1. সব deep link, app link, notification tap, share intent ও
   external intent পরীক্ষা করো; ভুল/ক্ষতিকর intent এলে
   crash বা অনিরাপদ কাজ হবে না।
2. File picker, photo picker, camera, microphone, document,
   audio, video ও share-sheet পথ পরীক্ষা করো।
3. বড় file, ভুল file type, permission অস্বীকার, storage
   পূর্ণ ও মাঝপথে বাতিল হলে সহজ বাংলা error দেখাতে হবে।
4. Media upload/download-এ progress, cancel, retry, size
   limit, MIME যাচাই ও duplicate-রোধ থাকতে হবে।
5. Cache ও temporary file নির্দিষ্ট সীমার মধ্যে রাখো;
   পুরোনো অপ্রয়োজনীয় file নিরাপদে পরিষ্কার করো।

### ৩৪.৪ Security, storage ও network

1. Secret, token ও সংবেদনশীল তথ্য Android Keystore/
   secure storage-এ রাখো; plain text, log বা report-এ নয়।
2. Network security config যাচাই করো; cleartext traffic
   বন্ধ থাকবে, শুধু প্রয়োজনীয় HTTPS domain চলবে।
3. Certificate/TLS error, timeout, DNS failure ও server
   error-এ raw English error নয়, সহজ বাংলা কারণ দেখাও।
4. WebView থাকলে JavaScript, file access, mixed content ও
   external link নিয়ম কঠোরভাবে যাচাই করো।
5. Backup rule যাচাই করো: সংবেদনশীল তথ্য অকারণে cloud/
   device backup-এ যাবে না।
6. Screenshot/screen-recording সুরক্ষা যেখানে দরকার সেখানে
   আছে কিনা এবং তাতে মালিকের স্বাভাবিক ব্যবহার আটকায়
   কিনা—দুটোই report করো।
7. Root/debug build, exposed provider, exported receiver ও
   insecure intent দিয়ে তথ্য ফাঁস হয় কিনা পরীক্ষা করো।

### ৩৪.৫ Build, release ও আকার

1. ProGuard/R8 চালু release build পরীক্ষা করো; reflection,
   Kotlin, React Native bridge ও native library ভাঙলে
   keep rule ঠিক করে আবার পরীক্ষা করো।
2. Signing key নিরাপদে আছে কিনা যাচাই করো; key বা
   password report/chat/file-এ প্রকাশ করবে না।
3. `versionCode` প্রতিবার বাড়বে, `versionName` পরিষ্কার
   হবে এবং installed build-এর version report-এ থাকবে।
4. ABI অনুযায়ী APK/AAB আকার, অপ্রয়োজনীয় native library,
   duplicate asset ও বড় image/font কমানো যায় কিনা দেখো।
5. Debug ও release আচরণ আলাদা করে পরীক্ষা করো; release-এ
   debug log, test data বা developer switch থাকবে না।
6. Update install-এ পুরোনো data, login, settings ও database
   অক্ষত থাকে কিনা পরীক্ষা করো। Rollback APK ও পদ্ধতি রাখো।

### ৩৪.৬ Performance, crash ও স্থিতি

1. Cold start, warm start ও প্রথম screen আসার সময় মাপো।
2. Scroll, typing, voice screen, chat, inbox ও বড় list-এ
   jank/আটকে যাওয়া আছে কিনা real phone-এ দেখো।
3. Memory leak, অতিরিক্ত RAM, battery drain ও phone গরম
   হওয়া দীর্ঘ ব্যবহারে যাচাই করো।
4. ANR, crash, freeze ও blank screen-এর সব পথ খুঁজে বের
   করে ঠিক করো; logcat-এ app error শূন্য প্রমাণ দাও।
5. Network ধীর, server timeout, AI quota শেষ, database
   ধীর ও local LLM ব্যস্ত থাকলে UI আটকে থাকবে না।
6. Offline অবস্থায় পড়া, draft, queue ও পরে online হলে
   sync/retry ঠিকমতো হয় কিনা পরীক্ষা করো; duplicate
   message বা duplicate কাজ তৈরি হবে না।

### ৩৪.৭ Database, migration, backup ও restore

1. Local database schema, index, query speed ও বড় data-তে
   আচরণ যাচাই করো।
2. প্রতিটি migration পুরোনো data রেখে সফল হয় কিনা এবং
   ব্যর্থ হলে rollback/পুনরুদ্ধার পথ আছে কিনা পরীক্ষা করো।
3. Supabase/SQL পরিবর্তন মালিক নিজে চালাবেন; Antigravity
   নিজে schema বদলাবে না। প্রয়োজন হলে owner-run SQL ও
   rollback SQL আলাদা করে দেবে।
4. Backup ও restore পরীক্ষা করো: settings, contacts,
   tasks, drafts ও প্রয়োজনীয় history ফিরে আসে কিনা।
5. Data corruption, অর্ধেক sync ও duplicate record হলে
   নিরাপদ পুনরুদ্ধার ও সৎ সতর্কবার্তা থাকতে হবে।

### ৩৪.৮ UI, accessibility ও device fit

1. Edge-to-edge, status bar, navigation bar, notch/cutout,
   keyboard ও bottom composer কোনো content ঢাকবে না।
2. Light ও night/dark mode-এ সব button, card, text, icon,
   badge, input ও bottom bar স্পষ্ট দেখা যাবে।
3. বড় font, font scaling, TalkBack, touch target, contrast,
   focus order ও content description যাচাই করো।
4. Portrait, landscape, split-screen, foldable ও tablet
   আকারে layout ভাঙবে না; মূল ব্যবহার phone-এ নিখুঁত হবে।
5. Bangla font, যুক্তাক্ষর, সংখ্যা, তারিখ, সময়, locale ও
   দীর্ঘ Bangla লেখা clip/overlap হবে না।
6. Loading, empty, error, offline, permission-denied ও
   success অবস্থা প্রতিটি প্রধান screen-এ সুন্দরভাবে দেখাও।

### ৩৪.৯ Privacy, policy ও ব্যবহারকারীর নিয়ন্ত্রণ

1. কোন data কোথায় যায়, কেন যায় এবং কতদিন থাকে—app-এর
   ভেতরে সহজ বাংলায় বোঝা যাবে।
2. Master switch বন্ধ করলে সব auto কাজ সত্যিই বন্ধ হবে;
   queue-তে থাকা কাজও পাঠানো হবে না।
3. Group auto-reply, template message, political category,
   money/OTP auto-send—এসব নিষিদ্ধ নিয়ম ভাঙা যাবে না।
4. Accessibility/notification listener ব্যবহারের কারণ
   পরিষ্কার থাকবে; Play policy-সংক্রান্ত ঝুঁকি থাকলে
   report-এ সৎভাবে আলাদা করে লিখবে, লুকাবে না।
5. Data delete, export, logout ও permission বন্ধ করার পথ
   কাজ করে কিনা পরীক্ষা করো।

### ৩৪.১০ Diagnostics ও acceptance test

1. Logcat, crash log, network error, background service ও
   listener অবস্থা থেকে root cause বের করার ব্যবস্থা রাখো;
   log-এ secret বা ব্যক্তিগত message content রাখবে না।
2. প্রতিটি release-এর আগে এই ক্রম মানো: clean inventory →
   test → release build → real phone install → সব screen →
   সব feature → voice → connection → offline/background →
   light/night → performance → Render health → report।
3. Acceptance pass হবে শুধু তখনই, যখন: crash/ANR নেই,
   প্রধান screen/feature কাজ করে, demo UI/UX মিল প্রমাণিত,
   voice end-to-end কাজ করে বা owner-only বাধা স্পষ্ট,
   connection অবস্থা সৎ, data নষ্ট হয়নি এবং rollback আছে।
4. কোনো 항목 ব্যর্থ হলে “শেষ” বলা যাবে না। Fix করে
   rebuild, reinstall ও একই test আবার চালাতে হবে।
5. Final report-এ Android checklist-এর প্রতিটি ভাগের
   অবস্থা, প্রমাণ, বাকি কাজ ও owner-only বাধা আলাদা করে দাও।
