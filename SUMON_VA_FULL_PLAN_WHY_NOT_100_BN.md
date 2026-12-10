# Sumon VA — পূর্ণ পরিকল্পনা, এখন কোথায় আছি, আর কেন এখনো ১০০% হয়নি

> এই ফাইল মালিকের নিজের পড়ার জন্য। সহজ বাংলায় লেখা।
> এখানে কোনো গোপন চাবি, পাসওয়ার্ড বা ব্যক্তিগত তথ্য নেই।

---

## ১. প্রথমে সবচেয়ে সহজ কথা

Sumon VA-র মূল উদ্দেশ্য হলো:

**মালিক app না খুললেও সহকারী নিজে নিজে কাজ করবে।**
মানুষের বার্তা বুঝবে, কে কোন সম্পর্কের মানুষ তা বুঝবে, ঠিক ভাষা ও ভঙ্গিতে উত্তর দেবে, দরকার হলে কাজ তৈরি করবে, আর শুধু খুব জরুরি হলে মালিককে alarm/notification দিয়ে জানাবে।

এখন কাজ অনেক দূর এগিয়েছে, কিন্তু **১০০% বলা যাচ্ছে না**। কারণ কিছু জিনিস code দিয়ে শেষ হলেও আসল ফোনে, আসল কণ্ঠে, আসল AI সংযোগে এবং ২–৩ দিনের ব্যবহারে এখনো পুরো প্রমাণ হয়নি। কিছু জিনিস মালিকের হাতে বসাতে হবে। কিছু জিনিস বাইরের সেবার সীমার কারণে আটকে আছে।

এই ফাইলে আলাদা করে বলা আছে:

- কোথায় কী হবে
- কী আচরণ হবে
- কেন হবে
- কী জন্য হবে
- এখন কী হয়েছে
- প্রমাণ কী
- কেন ১০০% হচ্ছে না
- ১০০% হতে ঠিক কী বাকি
- কে করবে
- কী প্রমাণ লাগবে

---

## ২. Final goal — শেষ পর্যন্ত কী হতে হবে

শেষ অবস্থায় Sumon VA হবে মালিকের ব্যক্তিগত সহকারী।

### ২.১ মূল কাজ

- WhatsApp Business-এর বার্তা নিজে বুঝবে ও উত্তর দেবে।
- পরিবার, বন্ধু, গ্রাহক, ব্যবসা, প্রবাসী, স্থানীয়—সবার সঙ্গে সম্পর্ক অনুযায়ী আলাদা ভঙ্গিতে কথা বলবে।
- বাংলা, সিলেটি ও মিশ্র ভাষা বুঝবে।
- লেখা, voice, ছবি, video, document, link, reaction—যতটা পাওয়া যায় বুঝবে।
- Email ও SMS বুঝবে।
- SIM call এলে অন্তত record, missed-call তথ্য ও জরুরি হলে alarm দেবে। Live AI call আলাদা সংযোগ ছাড়া হবে না।
- কাজ, reminder ও pending উত্তর মনে রাখবে।
- কোন কাজ শেষ, কোন কাজ বাকি—মালিককে মনে করিয়ে দেবে।
- টাকা, OTP, password, বিপজ্জনক link—এসব নিজে পাঠাবে না; ধরে রাখবে।
- Group chat-এ auto-reply দেবে না।
- Master switch বন্ধ করলে সব auto কাজ বন্ধ হবে, queue-তে থাকা বার্তাও যাবে না।
- নিজেকে মালিক বলে পরিচয় দেবে না; প্রয়োজনে বলবে সে মালিকের ভার্চুয়াল সহকারী।

### ২.২ মালিকের অভিজ্ঞতা কেমন হবে

- App খুললে সহজ বাংলা, বড় লেখা, বড় button, কম জটিলতা।
- “কথা বলুন” চাপলেই সরাসরি শোনা শুরু হবে।
- Home দেখলেই বোঝা যাবে: এখন কী অবস্থা, কয়টা জরুরি, কয়টা উত্তর বাকি, AI চলছে কি না।
- অপ্রয়োজনীয় technical শব্দ সামনে থাকবে না।
- Light mode ও night/dark mode—দুটোতেই সব লেখা ও button স্পষ্ট দেখা যাবে।

---

## ৩. ৯০% WhatsApp Business থাকলে কীভাবে কাজ করবে

মালিকের আসল কাজের প্রায় **৯০% WhatsApp Business Coexistence**। তাই পুরো ব্যবস্থার কেন্দ্র WhatsApp Business।

### ৩.১ বার্তা এলে ধাপে ধাপে কী হবে

1. **বার্তা আসবে** WhatsApp Business Coexistence পথে server-এ।
2. **Server বার্তা সংরক্ষণ করবে**, যাতে পরে হারিয়ে না যায়।
3. **একই বার্তা দুইবার এলে** duplicate আটকাবে।
4. **কে পাঠিয়েছে** তা চিনবে: নাম, নম্বর বা নতুন BSUID পরিচয়, আগের সম্পর্ক ও category।
5. **Group কি না** দেখবে। Group হলে auto-reply নয়।
6. **বিপদ আছে কি না** দেখবে: টাকা, OTP, password, phishing link, রাজনৈতিক বিষয়, অজানা দাবি।
7. **Brain সিদ্ধান্ত নেবে**: উত্তর দেওয়া যাবে, ধরে রাখতে হবে, নাকি মালিককে জানাতে হবে।
8. **AI উত্তর সাজাবে**, কিন্তু brain-এর সিদ্ধান্ত বদলাতে পারবে না।
9. **Confidence কম হলে** auto-send নয়; draft/held থাকবে।
10. **উত্তর পাঠানো হলে** record থাকবে: কাকে, কখন, কেন, কোন নিয়মে।
11. **মালিক নিজে উত্তর দিলে** queue-তে থাকা সহকারীর উত্তর বাতিল হবে, যাতে দুই উত্তর না যায়।
12. **খুব জরুরি হলে** alarm/notification যাবে; সাধারণ বিষয়ে অকারণে বিরক্ত করা হবে না।

### ৩.২ কোন ধরনের WhatsApp content কীভাবে হবে

| Content | প্রত্যাশিত আচরণ | সীমা |
|---|---|---|
| লেখা | বুঝে উত্তর | ভাষা অস্পষ্ট হলে ধরে রাখা |
| Voice note | শুনে লেখায় বদলে বোঝা, প্রয়োজনে voice/text উত্তর | STT ভুল হলে confidence কম |
| ছবি | ছবি বুঝে উত্তর বা জানানো | Vision AI লাগবে |
| Video | শব্দ ও দৃশ্য বোঝার চেষ্টা | সব video পুরো বোঝা সবসময় সম্ভব নয় |
| Document/PDF | লেখা পড়ে সারাংশ/উত্তর | বড় বা scan করা file কঠিন |
| Link | নিরাপদ কি না যাচাই | সন্দেহ হলে hold |
| Location/contact card | record ও বোঝা | সব তথ্য API-তে নাও আসতে পারে |
| Reaction | কোন বার্তায় reaction বোঝা | সবসময় পূর্ণ তথ্য নাও মিলতে পারে |
| Group | record/জানানো, auto-reply নয় | ইচ্ছা করেই বন্ধ |
| WhatsApp live call | Coexistence দিয়ে AI কথা বলতে পারে না | আলাদা calling ব্যবস্থা লাগবে |
| Missed call | তথ্য পেলে record/alarm | সব call event API-তে আসে কি না প্রমাণ বাকি |

### ৩.৩ কেন WhatsApp-কে কেন্দ্র করা হয়েছে

কারণ মালিকের আসল কাজ এখানেই। সব app একসঙ্গে চালু করতে গিয়ে আগে ব্যবস্থা জটিল হয়েছিল। তাই সিদ্ধান্ত:

**আগে WhatsApp Business ঠিকমতো চলবে, তারপর email, তারপর SIM call, তারপর অন্য app ধাপে ধাপে।**

এতে feature বাদ যাচ্ছে না; ঝুঁকিপূর্ণ বা কম ব্যবহৃত জিনিস shadow/switch-এর ভেতরে থাকবে, প্রমাণ হলে চালু হবে।

---

## ৪. বাকি মাধ্যম কীভাবে হবে

### ৪.১ Email

- নতুন email এলে বুঝবে, জরুরি কি না দেখবে, সারাংশ দেবে।
- উত্তর draft তৈরি করবে।
- অনুমোদিত উত্তর পাঠানোর code ঠিক করা হয়েছে।
- কিন্তু আসল SMTP/IMAP config ও live email test ছাড়া “email পুরো live” বলা যাবে না।
- OTP, bank, phishing email-এ auto-reply নয়।

### ৪.২ SMS

- SMS পড়ে বুঝবে, জরুরি হলে জানাবে।
- Bank/OTP SMS-এ উত্তর নয়।
- SMS পাঠানোর সীমা ও নিরাপত্তা নিয়ম থাকবে।
- আসল ফোনে test ছাড়া পূর্ণ প্রমাণ নয়।

### ৪.৩ SIM call

- Call/missed-call record, কে কল করেছে, কখন, জরুরি কি না—এসব হবে।
- Live AI কথা বলতে হলে SIP/LiveKit বা অন্য calling সংযোগ লাগবে।
- iptsp-র উত্তর এসেছে, কিন্তু তাদের নিয়মে বিদেশি server থেকে চালানো ঝুঁকিপূর্ণ/নিষিদ্ধ হতে পারে।
- মালিকের সিদ্ধান্ত অনুযায়ী calling আপাতত আগের মতোই থাকবে।

### ৪.৪ Messenger, Instagram, IMO, Telegram ও অন্য app

- Telegram মূলত মালিকের remote/approval ও notification-এর জন্য; brain নয়।
- Messenger/Instagram/IMO-তে সরাসরি নির্ভরযোগ্য official পথ সবসময় নেই।
- Notification/accessibility দিয়ে কিছু পড়া যায়, কিন্তু ভুল জায়গায় auto-send ঝুঁকিপূর্ণ।
- তাই এখন এসব read-only/notification বা draft পর্যায়ে রাখা নিরাপদ।
- প্রমাণ ছাড়া auto-send চালু করলে ভুল মানুষকে ভুল উত্তর যেতে পারে।

### ৪.৫ ABO Enterprise

- ABO একদিকে VA-তে alert ও hot-lead পাঠাবে।
- VA ABO-কে poll করবে না।
- WhatsApp number/WABA/App ID ছোঁয়া হবে না।
- Secret URL শুধু app-এর ভেতরে থাকবে, chat-এ নয়।
- মালিকের phone-only ধাপ শেষ না হলে live ABO প্রমাণ হবে না।

---

## ৫. Demo অনুযায়ী app কেমন হবে

অনুমোদিত demo-ই UI/UX-এর মানদণ্ড।

### ৫.১ Design

- হালকা sage/off-white পটভূমি।
- Deep green প্রধান রং।
- Lime accent।
- সাদা rounded card।
- বড় Bangla লেখা।
- বড় touch target।
- নিচে floating deep-green bottom bar।
- মাঝখানে উঁচু lime “কথা বলুন” button।
- অপ্রয়োজনীয় জটিলতা “আরও বিস্তারিত দেখুন”-এর ভেতরে।

### ৫.২ প্রতিটি screen-এ প্রত্যাশিত আচরণ

| Screen | কী থাকবে / কী হবে |
|---|---|
| Splash/Login | সুন্দর logo, সহজ login, ভুল হলে সহজ বাংলায় কারণ |
| Home | এখন কী করবেন, জরুরি সংখ্যা, pending, AI অবস্থা, দ্রুত কাজ |
| Inbox | সব বার্তা পরিষ্কার তালিকায়, search/filter, জরুরি আলাদা |
| Chat | WhatsApp-এর মতো পরিষ্কার: header, messages, composer; বাড়তি তথ্য icon-এর ভেতরে |
| কথা বলুন | একবার চাপলেই শুনবে, শুনছি/ভাবছি/বলছি দেখাবে, লেখা ও কণ্ঠে উত্তর |
| Tasks | আজ/দেরি/অপেক্ষমাণ/শেষ, যোগ করা, অগ্রগতি |
| Rules | Master switch, mode, category নিয়ম, সহজ switch |
| Channels | কোন মাধ্যম চালু/বন্ধ/সমস্যা—সৎ অবস্থা |
| AI সংযোগ | কোন AI চলছে, কোনটা বন্ধ, quota শেষ কি না |
| Profile | মানুষটি কে, সম্পর্ক, ভাষা, বিশেষ নিয়ম |
| Alerts | জরুরি/অপেক্ষমাণ/সাধারণ আলাদা |
| Digest | দিনের সারাংশ, পাঠানো/ব্যর্থ/held হিসাব |
| Report/Sent audit | কী পাঠানো হয়েছে, কেন, কখন |
| Call log | call/missed-call record |
| Settings | দরকারি switch সহজ বাংলায় |
| Vivo setup | battery/autostart/listener ঠিক আছে কি না |
| Master plan | পুরো ব্যবস্থার অবস্থা, technical জিনিস ভাঁজে |
| About/Help | সহজ ব্যাখ্যা, ভাঙা বা English লেখা নয় |

### ৫.৩ Demo অনুযায়ী কী হবে না

- Demo-র কাল্পনিক তথ্য আসল app-এ বসবে না।
- কাজ করে না এমন switch সামনে থাকবে না।
- Raw English error দেখানো হবে না।
- Button/card কেটে যাবে না।
- Night mode-এ লেখা হারিয়ে যাবে না।
- Bottom bar content ঢেকে দেবে না।
- “...” জাতীয় মৃত placeholder থাকবে না।

---

## ৬. Brain, roles ও AI — কে কী করবে

### ৬.১ Brain

Brain হলো সিদ্ধান্তের মালিক।

- উত্তর দেওয়া যাবে কি না ঠিক করবে।
- টাকা/OTP/link/group/master switch-এর মতো hard stop মানবে।
- সম্পর্ক, ভাষা, জরুরি মাত্রা ও confidence দেখবে।
- AI ভুল বললেও brain আটকাতে পারবে।

### ৬.২ Roles

Roles মানে মানুষ অনুযায়ী আচরণের তথ্য।

- স্ত্রী/বাবা/মা/ভাই: পরিবারভিত্তিক ভঙ্গি।
- গ্রাহক: ভদ্র, পরিষ্কার, দাম অনুমান নয়।
- প্রবাসী: সময় ও ভাষা অনুযায়ী।
- বন্ধু: স্বাভাবিক ভঙ্গি।
- অপরিচিত: সতর্ক ভঙ্গি।

### ৬.৩ Cloud AI

- কঠিন বাংলা/সিলেটি, ছবি, বড় সারাংশে সাহায্য করবে।
- Free AI-র quota শেষ হলে অন্য provider-এ যাবে।
- কোন provider কেন বন্ধ, কখন ফিরতে পারে—সৎভাবে দেখাবে।
- কিন্তু free AI সবসময় নির্ভরযোগ্য নয়; key/quota শেষ হলে উত্তর আটকাতে পারে।

### ৬.৪ Local LLM

- ফোনের ভেতরের ছোট model সহজ কাজ করবে: classification, ছোট সারাংশ, draft, voice command বোঝা।
- এতে cloud quota বাঁচবে ও offline কিছু কাজ হবে।
- কিন্তু এখনো live নয়। কারণ reviewed runtime ও official model hash pin বাকি।
- Qwen2.5-1.5B Q4_K_M ফোনে আছে এবং উপযুক্ত বলে report এসেছে, কিন্তু প্রমাণ ছাড়া সরাসরি auto-reply-তে বসানো নিরাপদ নয়।

### ৬.৫ শেখা কীভাবে হবে

- প্রতিদিন ফোনে model training হবে না; এতে ফোন গরম, battery শেষ ও ভুল শেখার ঝুঁকি থাকে।
- শেখা হবে memory, example bank, মালিকের সংশোধন ও সম্পর্কের তথ্য দিয়ে।
- ভুল উত্তর থেকে নিজে নিজে বিপজ্জনক নিয়ম বানাবে না।

---

## ৭. Voice কীভাবে হবে

### ৭.১ মালিকের সঙ্গে কথা

1. “কথা বলুন” চাপলেই শোনা শুরু।
2. ধীরে বললে মাঝখানে থামলেও কেটে যাবে না।
3. দ্রুত বললেও বোঝার চেষ্টা করবে।
4. অর্ধেক বাক্য বললে follow-up প্রশ্ন করবে।
5. সিলেটি ও মিশ্র ভাষা বুঝবে।
6. না বুঝলে ভুল কাজ না করে এক লাইনে নিশ্চিত করবে।
7. উত্তর লেখা ও কণ্ঠ—দুটোতেই দেবে।

### ৭.২ আগে “সাড়া দিতে পারিনি” কেন আসত

Report অনুযায়ী দুটি মূল কারণ পাওয়া গেছে:

- অজানা voice command AI-র কাছে যেত; AI key/quota না থাকলে ব্যর্থ হতো।
- App আসল কারণ না দেখিয়ে generic error দেখাত।

Code fix হয়েছে এবং parser scenario ৮/৮ পাস করেছে। কিন্তু মালিকের আসল কণ্ঠে mic-to-TTS live test এখনো বাকি। তাই voice ১০০% বলা যাচ্ছে না।

---

## ৮. এখন পর্যন্ত কী হয়েছে ও প্রমাণ কী

### ৮.১ Code ও server

- নিরাপদ implementation GitHub main-এ push হয়েছে।
- Render health/ready ঠিক আছে বলে report এসেছে।
- Supabase SQL মালিক চালিয়েছেন: “Success. No rows returned”।
- Antigravity A-012 report পর্যন্ত পাঠিয়েছে।
- সর্বশেষ report অনুযায়ী:
  - Server test: **৯৪৫ passed, ৩ xfailed**
  - App test: **৮২/৮২ passed**
  - TypeScript: ০ error
  - ESLint: ০ error
  - ফোনে versionCode 48 install
  - Logcat error: নেই

### ৮.২ ফোন

- Vivo V2317, Android 15-এ build install হয়েছে।
- Notification listener সক্রিয়।
- PollService চলছে।
- Battery whitelist চালু।
- মূল screen-গুলোতে clip/small target পাওয়া যায়নি বলে report এসেছে।
- Light/dark mode মূল screen-এ স্পষ্ট বলে report এসেছে।

### ৮.৩ AI

- A-012 অনুযায়ী ৭টি AI সংযোগের মধ্যে ৫টি live চলছে।
- ২টিতে সীমা/সমস্যা আছে।
- তাই AI পুরো নির্ভরযোগ্য বলা যাচ্ছে না।

### ৮.৪ Local LLM

- নিরাপদ ভিত্তি তৈরি: GGUF যাচাই, model store, shadow test, queue, timeout, rollback সুরক্ষা।
- ফোনে Qwen2.5-1.5B Q4_K_M ও Q5_K_M পাওয়া গেছে।
- Q4_K_M বেশি উপযুক্ত বলে report এসেছে।
- কিন্তু আসল inference এখনো live নয়।

### ৮.৫ নির্দেশনা

- Antigravity-র জন্য master MD ও MUST READ ফাইল GitHub main-এ দেওয়া হয়েছে।
- MUST READ ফাইল ১০৫৬ লাইনের।
- উদ্দেশ্য: Antigravity যেন আগের অনেক ফাইল খুঁজে বিভ্রান্ত না হয়; এক ফাইল পড়েই কাজ করে।

---

## ৯. কেন এখনো ১০০% হচ্ছে না — প্রতিটি gap-এর আসল কারণ

### ৯.১ AI key/quota

**সমস্যা:** Free AI provider-এর quota শেষ হয়, key বদলায়, rate limit আসে।  
**প্রমাণ:** ৭টি সংযোগের ৫টি live, ২টিতে সমস্যা।  
**কার হাতে:** কিছু code দিয়ে auto-switch হবে; key বসানো/পরীক্ষা মালিকের হাতে।  
**১০০% শর্ত:** সব দরকারি provider test পাস, quota শেষ হলে বিকল্পে যাওয়া live প্রমাণ।

### ৯.২ Local LLM runtime/hash

**সমস্যা:** Model ফোনে থাকলেই app তা চালাতে পারে না। Reviewed native runtime লাগবে। Official model revision ও SHA-256 pin লাগবে।  
**কার হাতে:** Code/runtime কাজ Antigravity/Muse; official pin অনুমোদন দরকার।  
**১০০% শর্ত:** ফোনে আসল inference, গতি, গরম হওয়া, battery, বাংলা মান ও shadow score প্রমাণ।

### ৯.৩ Real voice test

**সমস্যা:** Parser test পাস হলেও মালিকের আসল কণ্ঠ, ঘরের শব্দ, সিলেটি টান, ধীর/দ্রুত বলা—এসব live test হয়নি।  
**কার হাতে:** মালিকের কণ্ঠে test; সমস্যা পেলে code fix।  
**১০০% শর্ত:** ধীর, স্বাভাবিক, দ্রুত, অর্ধেক, সিলেটি, মিশ্র, noise, সংশোধন—সব scenario আসল ফোনে পাস।

### ৯.৪ Battery/background soak test

**সমস্যা:** Vivo battery ব্যবস্থা app বন্ধ করে দিতে পারে। ২–৩ দিন app না খুললে listener/service বেঁচে থাকে কি না প্রমাণ বাকি।  
**কার হাতে:** সময় ও আসল ব্যবহার; দরকার হলে Vivo setting/code fix।  
**১০০% শর্ত:** ২–৩ দিনের record, missed notification নেই, service বেঁচে আছে।

### ৯.৫ Demo match

**সমস্যা:** মূল screen ভালো হলেও বাকি page আগে প্রায় ৮৫–৯২% demo match বলা হয়েছে। পরে audit এগিয়েছে, কিন্তু প্রতিটি screen ১০০/১০০ প্রমাণ এখনো পরিষ্কার নয়।  
**কার হাতে:** Code/UI fix ও real-phone যাচাই।  
**১০০% শর্ত:** প্রতিটি screen light/night mode-এ demo অনুযায়ী, clip/overlap/small target নেই।

### ৯.৬ Email config

**সমস্যা:** Code থাকলেও SMTP/IMAP live config ও আসল email test বাকি।  
**কার হাতে:** মালিকের config; code test Antigravity।  
**১০০% শর্ত:** আসল email আসা, বোঝা, draft, অনুমোদিত reply পাঠানো প্রমাণ।

### ৯.৭ ABO config

**সমস্যা:** Secret URL app থেকে ABO admin-এ বসানো ও test call বাকি থাকতে পারে।  
**কার হাতে:** মালিকের phone-only ধাপ।  
**১০০% শর্ত:** Alert ও hot-lead test-এ 200 response ও notification প্রমাণ।

### ৯.৮ FCM

**সমস্যা:** Firebase config ও app token registration ছাড়া server থেকে ঘুমন্ত ফোন জাগানো live নয়।  
**কার হাতে:** Firebase setup মালিকের; code wiring পরীক্ষা।  
**১০০% শর্ত:** বন্ধ/ঘুমন্ত অবস্থায় push পৌঁছানো প্রমাণ।

### ৯.৯ SIP/live call

**সমস্যা:** Live AI call-এর জন্য SIP/LiveKit সংযোগ লাগবে। iptsp নিয়মে বিদেশি server ঝুঁকি আছে।  
**কার হাতে:** মালিকের সিদ্ধান্ত ও provider config।  
**১০০% শর্ত:** আসল call-এ AI কথা বলা ও record প্রমাণ। বর্তমান সিদ্ধান্তে calling আগের মতোই।

### ৯.১০ Render free tier

**সমস্যা:** Free server ঘুমিয়ে গেলে প্রথম উত্তর দেরি হতে পারে।  
**কার হাতে:** Keep-alive ব্যবস্থা বা paid plan সিদ্ধান্ত।  
**১০০% শর্ত:** দীর্ঘ বিরতির পরও দ্রুত response প্রমাণ।

### ৯.১১ WhatsApp সীমা

**সমস্যা:** Coexistence দিয়ে live WhatsApp call audio পাওয়া যায় না। Group, poll, কিছু call event-এর পূর্ণ তথ্য নাও আসতে পারে। Media ID মেয়াদ শেষ হতে পারে।  
**কার হাতে:** Meta-র সীমা; code দিয়ে যতটা সম্ভব সংরক্ষণ ও সৎ সীমা দেখানো।  
**১০০% শর্ত:** যা পাওয়া যায় সব ঠিকমতো কাজ, যা পাওয়া যায় না তা পরিষ্কারভাবে জানানো।

### ৯.১২ অপ্রয়োজনীয় জিনিস

**সমস্যা:** পুরোনো pair flow, অকার্যকর connection UI, পুরোনো backend logic/roles থাকলে app জটিল ও ভুল বোঝার ঝুঁকি থাকে।  
**কার হাতে:** Code audit ও নিরাপদ cleanup।  
**১০০% শর্ত:** কাজের feature না বাদ দিয়ে অব্যবহৃত জিনিস সরানো, test/build/phone recheck।

---

## ১০. কোনটা code দিয়ে হবে, কোনটা মালিকের হাতে, কোনটা সময় লাগবে

### Code দিয়ে হবে

- Demo UI gap পূরণ
- Voice error-এর আসল কারণ দেখানো
- অর্ধেক বাক্য/Sylheti parser উন্নতি
- AI quota auto-switch ও সৎ status
- অপ্রয়োজনীয় code/UI cleanup
- Local LLM runtime wiring, যদি reviewed runtime পাওয়া যায়
- Test, build, logcat, screen audit

### মালিকের হাতে

- AI key বসানো ও test
- আসল কণ্ঠে voice test
- ABO secret URL বসানো ও test
- Email/FCM/SIP config, যদি চালু করতে চান
- Local LLM official pin অনুমোদন
- ফোনের Vivo battery/autostart setting নিশ্চিত করা

### সময়/পরীক্ষা লাগবে

- ২–৩ দিন battery/background soak test
- আসল WhatsApp বার্তায় ধারাবাহিক পর্যবেক্ষণ
- AI quota শেষ হয়ে ফিরে আসা পর্যন্ত আচরণ
- Local LLM গরম/battery/গতি পরীক্ষা

---

## ১১. ১০০% হতে ঠিক কী বাকি, কোন ক্রমে, কে করবে, কী প্রমাণ লাগবে

### ধাপ ১ — Antigravity MUST READ ফাইল পুরো পড়বে

- **কে:** Antigravity
- **প্রমাণ:** Receipt ও report-এ ফাইলের মূল নিয়ম অনুসরণের উল্লেখ

### ধাপ ২ — সব screen/feature আবার real phone-এ যাচাই

- **কে:** Antigravity
- **প্রমাণ:** Screen-by-screen ও feature-by-feature report, light/night, clip=0, small=0, logcat error=0

### ধাপ ৩ — Demo gap ও অপ্রয়োজনীয় জিনিস ঠিক করা

- **কে:** Antigravity
- **প্রমাণ:** আগে/পরে অবস্থা, কোনটা বাদ গেল ও কেন, rebuild/install/recheck

### ধাপ ৪ — AI সংযোগ ঠিক করা

- **কে:** মালিক key বসাবেন, Antigravity test করবে
- **প্রমাণ:** কোন provider live, কোনটা quota/key সমস্যা, বিকল্পে switch প্রমাণ

### ধাপ ৫ — আসল voice test

- **কে:** মালিক বলবেন, Antigravity/Muse সমস্যা ঠিক করবে
- **প্রমাণ:** ৮টি scenario-র ফল, mic-to-TTS সম্পূর্ণ

### ধাপ ৬ — WhatsApp live আচরণ পর্যবেক্ষণ

- **কে:** মালিক/Antigravity
- **প্রমাণ:** আসল বার্তা, voice, ছবি, link, group, টাকা/OTP hold, master switch—সব ঠিক

### ধাপ ৭ — Email/ABO/FCM, যদি চালু করা হয়

- **কে:** মালিক config, Antigravity test
- **প্রমাণ:** Live email reply, ABO 200, FCM push

### ধাপ ৮ — Local LLM live বা সৎ shadow সিদ্ধান্ত

- **কে:** Antigravity/Muse, মালিক অনুমোদন
- **প্রমাণ:** Official hash, runtime, ফোনে inference, speed/heat/battery/Bangla score

### ধাপ ৯ — ২–৩ দিন soak test

- **কে:** মালিকের ফোন, Antigravity report
- **প্রমাণ:** App না খুললেও listener/service/notification ঠিক ছিল

### ধাপ ১০ — Final report

- **কে:** Antigravity, Muse যাচাই
- **প্রমাণ:** কী ১০০%, কী owner-blocked, কী বাইরের সীমা—আলাদা করে লেখা

---

## ১২. সৎ সীমা

কিছু জিনিস code দিয়ে জোর করে ১০০% করা যায় না:

- Free AI quota সবসময় থাকবে—এমন নিশ্চয়তা নেই।
- WhatsApp Coexistence দিয়ে live call audio পাওয়া যায় না।
- SIP ছাড়া live AI phone call হবে না।
- Local LLM ছোট model বড় cloud AI-এর মতো সব কঠিন কাজ পারবে না।
- Vivo battery ব্যবস্থা কখনো app বন্ধ করতে পারে; soak test ছাড়া নিশ্চয়তা নয়।
- Email/ABO/FCM config ছাড়া live প্রমাণ হবে না।

তাই সৎ ১০০% মানে:

**যা করার কথা, তা প্রমাণসহ কাজ করছে; যা বাইরের সীমা বা মালিকের config-এর জন্য আটকে, তা পরিষ্কারভাবে আলাদা বলা আছে। ভুয়া ১০০% নয়।**

---

## ১৩. শেষ কথা

পরিকল্পনা অনুযায়ী কাজ এগিয়েছে এবং অনেক প্রমাণ এসেছে। কিন্তু ১০০% না হওয়ার কারণ একটাই নয়—AI quota, local LLM runtime, আসল voice test, battery soak, demo-র বাকি gap, email/ABO/FCM/SIP config, Render free tier ও WhatsApp সীমা—সব মিলিয়ে কিছু প্রমাণ বাকি।

পরের কাজ হলো ধাপে ধাপে সেই প্রমাণগুলো শেষ করা। প্রমাণ ছাড়া ১০০% বলা হবে না।
