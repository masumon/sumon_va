# Antigravity Final 100% Work Order — Sumon VA

> **এই ফাইলটাই এখন থেকে মূল নির্দেশনা।**
> মালিক শুধু বলবেন: **“লোকালে নিয়ে আসুন।”**
> এর মানে শুধু pull নয় — এই ফাইল পুরোপুরি পড়ে সম্পূর্ণ কাজ
> autonomousভাবে শুরু ও শেষ করা, প্রমাণসহ report push করা।
> আগের M-008–M-016 ও A-006/A-007/A-008-এর শিক্ষা এই ফাইলে
> মিলিয়ে দেওয়া হয়েছে। কোনো অংশ skip করা যাবে না। বিরোধ হলে
> কঠোরতর শর্ত মানবে।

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
