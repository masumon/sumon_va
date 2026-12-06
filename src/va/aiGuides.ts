/**
 * "How to get a key" for every AI provider: link, what you need, Bangla steps, what the key starts with.
 * Copied from the ABO admin (masumon/abo-enterprise frontend/src/lib/aiHub.ts, 2026-11-07) so the phone app
 * explains it the same way. Ids match the server's provider ids (server/app/assistant/ai_providers.py).
 */
export type ProviderGuide = {
  id: string; name: string; tier: "free" | "paid"; recommended?: boolean; tagline: string; needs: string;
  link: string; linkLabel: string; steps: string[]; keyHint?: string; needsAccount?: boolean; needsBase?: boolean; keyOptional?: boolean;
};

export const PROVIDER_GUIDES: ProviderGuide[] = [
  {
    id: "gemini", name: "Google Gemini", tier: "free", recommended: true,
    tagline: "ফ্রি · বাংলায় সেরা · ছবি বোঝে", needs: "শুধু একটি Gmail অ্যাকাউন্ট — কার্ড বা ফোন লাগে না",
    link: "https://aistudio.google.com/apikey", linkLabel: "Google AI Studio খুলুন",
    steps: ["নিচের বোতামে চাপুন — Google AI Studio খুলবে", "আপনার Gmail দিয়ে লগইন করুন (প্রথমবার শর্তে “রাজি” চাপুন)",
      "“Create API key” চাপুন, তারপর কী-এর পাশের কপি (⧉) বোতাম চাপুন", "এখানে ফিরে “পেস্ট” চাপুন, তারপর “যোগ করুন”"],
    keyHint: "AIza… বা AQ. দিয়ে শুরু",
  },
  {
    id: "groq", name: "Groq", tier: "free", recommended: true,
    tagline: "ফ্রি · খুব দ্রুত", needs: "ইমেইল বা Google অ্যাকাউন্ট — কার্ড লাগে না",
    link: "https://console.groq.com/keys", linkLabel: "Groq Console খুলুন",
    steps: ["নিচের বোতামে চাপুন, Google বা ইমেইল দিয়ে লগইন করুন", "“Create API Key” চাপুন, যেকোনো নাম দিয়ে “Submit”",
      "কী সাথে সাথে কপি করুন — এটা একবারই দেখায়", "এখানে ফিরে “পেস্ট” চাপুন, তারপর “যোগ করুন”"],
    keyHint: "gsk_ দিয়ে শুরু",
  },
  {
    id: "openrouter", name: "OpenRouter", tier: "free", recommended: true,
    tagline: "ফ্রি · এক কী-তে অনেক ফ্রি মডেল", needs: "ইমেইল বা Google অ্যাকাউন্ট — কার্ড লাগে না (দিনে ~৫০ বার ফ্রি)",
    link: "https://openrouter.ai/keys", linkLabel: "OpenRouter খুলুন",
    steps: ["নিচের বোতামে চাপুন, Google বা ইমেইল দিয়ে লগইন করুন", "“Create API Key” চাপুন, নাম দিয়ে “Create”",
      "কী কপি করুন", "এখানে ফিরে “পেস্ট” চাপুন, তারপর “যোগ করুন”"],
    keyHint: "sk-or- দিয়ে শুরু",
  },
  {
    id: "cerebras", name: "Cerebras", tier: "free", recommended: true,
    tagline: "ফ্রি · বিশ্বের সবচেয়ে দ্রুতগতির AI", needs: "ইমেইল বা Google অ্যাকাউন্ট — কার্ড লাগে না",
    link: "https://cloud.cerebras.ai/", linkLabel: "Cerebras Cloud খুলুন",
    steps: ["নিচের বোতামে চাপুন, Google বা ইমেইল দিয়ে লগইন করুন", "বাম মেনু থেকে “API Keys” → “Create API Key” চাপুন",
      "চাবি কপি করুন", "এখানে ফিরে “পেস্ট করে চালু করুন” চাপুন"],
    keyHint: "csk- দিয়ে শুরু",
  },
  {
    id: "sambanova", name: "SambaNova", tier: "free", recommended: true,
    tagline: "ফ্রি · দ্রুত ও নির্ভরযোগ্য ব্যাকআপ", needs: "ইমেইল বা Google অ্যাকাউন্ট — কার্ড লাগে না",
    link: "https://cloud.sambanova.ai/apis", linkLabel: "SambaNova Cloud খুলুন",
    steps: ["নিচের বোতামে চাপুন, লগইন করুন", "“Create new API key” চেপে চাবি তৈরি ও কপি করুন",
      "এখানে ফিরে “পেস্ট করে চালু করুন” চাপুন"],
  },
  {
    id: "huggingface", name: "Hugging Face", tier: "free",
    tagline: "ফ্রি · হাজারো ওপেন-সোর্স মডেল", needs: "ফ্রি Hugging Face অ্যাকাউন্ট — কার্ড লাগে না",
    link: "https://huggingface.co/settings/tokens", linkLabel: "Hugging Face Tokens খুলুন",
    steps: ["নিচের বোতামে চাপুন → “Create new token”", "“Inference” অনুমতি চালু করে টোকেন তৈরি ও কপি করুন",
      "এখানে ফিরে “পেস্ট করে চালু করুন” চাপুন"],
    keyHint: "hf_ দিয়ে শুরু",
  },
  {
    id: "github", name: "GitHub Models", tier: "free",
    tagline: "⛔ বন্ধ হয়ে গেছে — নতুন কী যোগ করবেন না", needs: "GitHub এই সেবাটি বন্ধ করে দিয়েছে (জুলাই ২০২৬)",
    link: "https://github.com/settings/tokens", linkLabel: "GitHub Token খুলুন",
    steps: ["এই সেবাটি GitHub বন্ধ করে দিয়েছে — এখানে আর নতুন কী কাজ করবে না",
      "আগে যোগ করা থাকলে নিজে থেকেই বাদ পড়ে যাবে, অন্য AI দিয়ে কাজ চলবে",
      "ফ্রি-র জন্য Gemini, Groq বা Z.AI ব্যবহার করুন"],
    keyHint: "github_pat_ বা ghp_ দিয়ে শুরু",
  },
  {
    id: "zai", name: "Z.AI (GLM)", tier: "free", recommended: true,
    tagline: "ফ্রি · ছবি বোঝে এমন GLM মডেলও ফ্রি", needs: "ইমেইল বা Google অ্যাকাউন্ট — কার্ড লাগে না",
    link: "https://z.ai/manage-apikey/apikey-list", linkLabel: "Z.AI API Key খুলুন",
    steps: ["নিচের বোতামে চাপুন, অ্যাকাউন্ট খুলে লগইন করুন", "“Create API Key” চেপে কী তৈরি ও কপি করুন",
      "এখানে ফিরে ওপরে “Z.AI (GLM)” বেছে “পেস্ট করে চালু করুন” চাপুন"],
    keyHint: "লম্বা অক্ষর-সংখ্যার কী (মাঝে একটা . থাকে)",
  },
  {
    id: "llm7", name: "LLM7.io", tier: "free",
    tagline: "ফ্রি · দিনে অনেক বার ব্যবহার করা যায়", needs: "ইমেইল অ্যাকাউন্ট — কার্ড লাগে না",
    link: "https://token.llm7.io/", linkLabel: "LLM7 Token খুলুন",
    steps: ["নিচের বোতামে চাপুন, ইমেইল দিয়ে অ্যাকাউন্ট খুলুন", "আপনার Token-টি কপি করুন",
      "এখানে ফিরে ওপরে “LLM7” বেছে “পেস্ট করে চালু করুন” চাপুন"],
  },
  {
    id: "siliconflow", name: "SiliconFlow", tier: "free",
    tagline: "ফ্রি · ছোট দ্রুত মডেল ও ছবি বোঝা মডেল", needs: "অ্যাকাউন্ট খুলতে পরিচয় যাচাই লাগতে পারে",
    link: "https://cloud.siliconflow.cn/account/ak", linkLabel: "SiliconFlow API Keys খুলুন",
    steps: ["নিচের বোতামে চাপুন, অ্যাকাউন্ট খুলে যাচাই শেষ করুন", "“Create API Key” চেপে কী কপি করুন",
      "এখানে ফিরে ওপরে “SiliconFlow” বেছে “পেস্ট করে চালু করুন” চাপুন"],
    keyHint: "sk- দিয়ে শুরু",
  },
  {
    id: "ovh", name: "OVH AI Endpoints", tier: "free",
    tagline: "ফ্রি · ইউরোপের সার্ভার থেকে বড় মডেল", needs: "ফ্রি OVHcloud অ্যাকাউন্ট — কার্ড লাগে না",
    link: "https://endpoints.ai.cloud.ovh.net/", linkLabel: "OVH AI Endpoints খুলুন",
    steps: ["নিচের বোতামে চাপুন, ফ্রি অ্যাকাউন্ট খুলুন", "“API Tokens” থেকে একটি Token তৈরি ও কপি করুন",
      "এখানে ফিরে ওপরে “OVH” বেছে “পেস্ট করে চালু করুন” চাপুন"],
  },
  {
    id: "opencode", name: "OpenCode Zen", tier: "free",
    tagline: "ফ্রি · বদলে যাওয়া ফ্রি মডেলের পুল", needs: "ফ্রি OpenCode অ্যাকাউন্ট — কার্ড লাগে না",
    link: "https://opencode.ai/auth", linkLabel: "OpenCode খুলুন",
    steps: ["নিচের বোতামে চাপুন, অ্যাকাউন্ট খুলে লগইন করুন", "Zen-এর API Key তৈরি ও কপি করুন",
      "এখানে ফিরে ওপরে “OpenCode Zen” বেছে “পেস্ট করে চালু করুন” চাপুন",
      "কোন মডেল ফ্রি আছে তা সিস্টেম নিজে খুঁজে নেবে"],
  },
  {
    id: "cohere", name: "Cohere", tier: "free",
    tagline: "ফ্রি ট্রায়াল · বাংলা ও ইংরেজিতে ভালো", needs: "ইমেইল বা Google অ্যাকাউন্ট — কার্ড লাগে না",
    link: "https://dashboard.cohere.com/api-keys", linkLabel: "Cohere Dashboard খুলুন",
    steps: ["নিচের বোতামে চাপুন, লগইন করুন", "“Trial keys” থেকে চাবি কপি করুন",
      "এখানে ফিরে “পেস্ট করে চালু করুন” চাপুন"],
  },
  {
    id: "nvidia", name: "NVIDIA", tier: "free",
    tagline: "ফ্রি · ১০০+ বড় মডেল", needs: "ইমেইল — কার্ড লাগে না",
    link: "https://build.nvidia.com/", linkLabel: "NVIDIA Build খুলুন",
    steps: ["নিচের বোতামে চাপুন, “Login” করে অ্যাকাউন্ট খুলুন", "যেকোনো মডেলে চাপুন, তারপর “Get API Key” → “Generate Key”",
      "কী কপি করুন", "এখানে ফিরে “পেস্ট” চাপুন, তারপর “যোগ করুন”"],
    keyHint: "nvapi- দিয়ে শুরু",
  },
  {
    id: "cloudflare", name: "Cloudflare Workers AI", tier: "free", needsAccount: true,
    tagline: "ফ্রি · দিনে ১০,০০০ ইউনিট", needs: "আপনার Cloudflare অ্যাকাউন্ট (আগে থেকেই আছে)",
    link: "https://dash.cloudflare.com/profile/api-tokens", linkLabel: "Cloudflare API Tokens খুলুন",
    steps: ["নিচের বোতামে চাপুন → “Create Token”", "“Workers AI” টেমপ্লেটের পাশে “Use template” → “Continue” → “Create Token”",
      "টোকেন কপি করে নিচের প্রথম ঘরে পেস্ট করুন", "Cloudflare-এর হোম পাতার ডান পাশে “Account ID” কপি করে দ্বিতীয় ঘরে দিন"],
  },
  {
    id: "mistral", name: "Mistral", tier: "free",
    tagline: "ফ্রি মাসিক কোটা", needs: "ইমেইল + ফোন নম্বর যাচাই",
    link: "https://console.mistral.ai/api-keys", linkLabel: "Mistral Console খুলুন",
    steps: ["নিচের বোতামে চাপুন, অ্যাকাউন্ট খুলুন", "ফ্রি “Experiment” প্ল্যান বেছে ফোন নম্বর যাচাই করুন",
      "“Create new key” চাপুন, কী কপি করুন", "এখানে ফিরে “পেস্ট” চাপুন, তারপর “যোগ করুন”"],
  },
  {
    id: "vercel", name: "Vercel AI Gateway", tier: "free",
    tagline: "মাসে $৫ ফ্রি ক্রেডিট · অনেক মডেল", needs: "আপনার Vercel অ্যাকাউন্ট (আগে থেকেই আছে)",
    link: "https://vercel.com/dashboard", linkLabel: "Vercel খুলুন",
    steps: ["নিচের বোতামে চাপুন, উপরের মেনু থেকে “AI Gateway” খুলুন", "“API Keys” → “Create key”",
      "কী কপি করুন", "এখানে ফিরে “পেস্ট” চাপুন, তারপর “যোগ করুন”"],
    keyHint: "vck_ দিয়ে শুরু",
  },
  {
    id: "openai", name: "ChatGPT (OpenAI)", tier: "paid",
    tagline: "পেইড · খুব ভালো মান", needs: "কার্ড দিয়ে কিছু টাকা জমা (Billing)",
    link: "https://platform.openai.com/api-keys", linkLabel: "OpenAI খুলুন",
    steps: ["লগইন করে “Billing”-এ কিছু ক্রেডিট কিনুন", "“API keys” → “Create new secret key”", "কী কপি করুন", "এখানে “পেস্ট” → “যোগ করুন”"],
    keyHint: "sk- দিয়ে শুরু",
  },
  {
    id: "anthropic", name: "Claude (Anthropic)", tier: "paid",
    tagline: "পেইড · লেখায় খুব ভালো", needs: "কার্ড দিয়ে ক্রেডিট কেনা",
    link: "https://console.anthropic.com/settings/keys", linkLabel: "Anthropic Console খুলুন",
    steps: ["লগইন করে “Billing”-এ ক্রেডিট কিনুন", "“Create Key” চাপুন", "কী কপি করুন", "এখানে “পেস্ট” → “যোগ করুন”"],
    keyHint: "sk-ant- দিয়ে শুরু",
  },
  {
    id: "deepseek", name: "DeepSeek", tier: "paid",
    tagline: "পেইড · খুব সস্তা", needs: "অল্প টাকা টপ-আপ",
    link: "https://platform.deepseek.com/api_keys", linkLabel: "DeepSeek খুলুন",
    steps: ["লগইন করে “Top up” করুন", "“Create new API key”", "কী কপি করুন", "এখানে “পেস্ট” → “যোগ করুন”"],
  },
  {
    id: "xai", name: "Grok (xAI)", tier: "paid",
    tagline: "পেইড", needs: "কার্ড দিয়ে ক্রেডিট কেনা",
    link: "https://console.x.ai/", linkLabel: "xAI Console খুলুন",
    steps: ["লগইন করে ক্রেডিট কিনুন", "“API Keys” → “Create API Key”", "কী কপি করুন", "এখানে “পেস্ট” → “যোগ করুন”"],
    keyHint: "xai- দিয়ে শুরু",
  },
  {
    id: "local", name: "নিজের কম্পিউটারের AI", tier: "free", needsBase: true, keyOptional: true,
    tagline: "সীমাহীন ফ্রি · কম্পিউটার চালু থাকলে", needs: "৮–১৬ GB RAM-এর কম্পিউটার + ফ্রি Cloudflare Tunnel",
    link: "https://ollama.com/download", linkLabel: "Ollama ডাউনলোড",
    steps: ["Ollama ইনস্টল করুন, তারপর কমান্ডে লিখুন: ollama pull qwen3:8b (বা gemma3:12b)",
      "cloudflared ইনস্টল করে লিখুন: cloudflared tunnel --url http://localhost:11434",
      "যে https://….trycloudflare.com ঠিকানা দেখাবে, তার শেষে /v1 লাগিয়ে নিচের “ঠিকানা” ঘরে দিন",
      "কী খালি রাখতে পারেন। কম্পিউটার বন্ধ হলে সিস্টেম নিজে অন্য AI ব্যবহার করবে"],
  },
  {
    id: "custom", name: "অন্য যেকোনো (OpenAI-সামঞ্জস্যপূর্ণ)", tier: "free", needsBase: true,
    tagline: "LM Studio, Together, Fireworks ইত্যাদি", needs: "সার্ভারের ঠিকানা (Base URL) ও কী",
    link: "https://lmstudio.ai/", linkLabel: "LM Studio দেখুন",
    steps: ["সেবাটির ড্যাশবোর্ড থেকে API কী ও Base URL কপি করুন", "নিচে ঠিকানা ও কী দিন", "“যোগ করুন” চাপুন — মডেল নিজে খুঁজে নেবে"],
  },
];

export const guideOf = (id: string) => PROVIDER_GUIDES.find((g) => g.id === id);
