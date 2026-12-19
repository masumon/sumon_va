/**
 * ফোনের ছোট AI — মডেলের তালিকা ও স্বয়ংক্রিয় বাছাই (চ-১৩, ২০২৬-১২-১৫)।
 *
 * প্রতিটি মডেলের revision (commit), ঠিক আকার (bytes) আর SHA-256 Hugging Face-এর
 * অফিসিয়াল API থেকে নেওয়া, আর GGUF মাথা (architecture + file_type) ফাইলের প্রথম অংশ
 * নামিয়ে মিলিয়ে দেখা হয়েছে — কিছুই আন্দাজে বসানো নয়। ফোনে নামানোর পর আবার আকার,
 * GGUF মাথা ও SHA-256 মিলিয়ে তবেই বসানো হয় (modelStore.ts)।
 *
 * বাছাইয়ের নিয়ম: ফোনের মোট RAM ও খালি জায়গায় যেগুলো ধরে, তার মধ্যে বাংলায় যেটা
 * সবচেয়ে ভালো সেটা আগে; সমান হলে বড় (বেশি বুদ্ধিমান) মডেল আগে।
 */
import type { PinnedModelManifest } from './manifest';

export type CatalogModel = PinnedModelManifest & {
  /** কোন পরিবারের মডেল — চলার নিয়ম (যেমন Qwen3-এর "ভাবনা" বন্ধ) এতে বোঝা যায়। */
  family: 'qwen3' | 'qwen2' | 'gemma3';
  /** এই মডেল ঠিকঠাক চালাতে ফোনের মোট RAM অন্তত কত GB হতে হবে (Android যা দেখায়)। */
  minTotalRamGb: number;
  /** দ্রুত গতিতে চলতে কয়টা "দ্রুত কোর" (≥ ২.০ GHz) লাগে — কম হলে নিজে থেকে বাছা হয় না (হাতে বাছা যায়, সতর্কতাসহ)। */
  minFastCores: number;
  /** বাংলায় কতটা ভালো, ১–৫ (বাছাইয়ের প্রথম মাপকাঠি)। */
  bnScore: number;
  /** সাধারণ বুদ্ধি/গোছানো লেখা, ১–৫। */
  smartScore: number;
  /** কীসের জন্য ভালো — সহজ বাংলায়। */
  goodForBn: string;
  goodForEn: string;
  /** লাইসেন্স — ব্যক্তিগত ব্যবহারে সবগুলোই চলে। */
  license: 'apache-2.0' | 'gemma';
  /** Qwen3 হাইব্রিড মডেলে "ভাবনা" বন্ধ রাখতে হয়, নইলে লম্বা ভাবনা-লেখা আসে। */
  disableThinking: boolean;
};

const HF = 'https://huggingface.co';
const pin = (repo: string, rev: string, file: string) => `${HF}/${repo}/resolve/${rev}/${file}`;

export const MODEL_CATALOG: CatalogModel[] = [
  {
    id: 'gemma-3-4b-it-q4_k_m',
    labelBn: 'বড় — Gemma 3 (4B)',
    labelEn: 'Large — Gemma 3 (4B)',
    fileName: 'gemma-3-4b-it-Q4_K_M.gguf',
    status: 'pinned',
    url: pin('unsloth/gemma-3-4b-it-GGUF', '5a3566e716d80f709ed7b79817eaf7733d2a1fce', 'gemma-3-4b-it-Q4_K_M.gguf'),
    revision: '5a3566e716d80f709ed7b79817eaf7733d2a1fce',
    exactBytes: 2489894016,
    sha256: '04a43a22e8d2003deda5acc262f68ec1005fa76c735a9962a8c77042a74a7d19',
    expectedArchitecture: 'gemma3',
    expectedFileType: 15,
    blockedReason: null,
    family: 'gemma3',
    minTotalRamGb: 7,
    // measured 2026-12-20 on the owner's phone (7.3 GB, 2 fast cores): 5–11 s per reply with correct
    // Bangla/Sylheti meaning, so 2 fast cores are enough (the old "4" rule wrongly warned "over a minute").
    minFastCores: 2,
    bnScore: 5,
    smartScore: 4,
    goodForBn: 'বাংলা সবচেয়ে ভালো বোঝে ও লেখে — খসড়া উত্তর, সারাংশ, কে কী চাইছে বোঝা। ৮ GB বা বেশি RAM-এর ফোনে।',
    goodForEn: 'Best Bangla — reply drafts, summaries, understanding what people want. Needs an 8 GB+ RAM phone.',
    license: 'gemma',
    disableThinking: false,
  },
  {
    id: 'qwen3-4b-instruct-2507-q4_k_m',
    labelBn: 'বড় — Qwen3 (4B)',
    labelEn: 'Large — Qwen3 (4B)',
    fileName: 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
    status: 'pinned',
    url: pin('unsloth/Qwen3-4B-Instruct-2507-GGUF', 'a06e946bb6b655725eafa393f4a9745d460374c9', 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf'),
    revision: 'a06e946bb6b655725eafa393f4a9745d460374c9',
    exactBytes: 2497281120,
    sha256: '3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597',
    expectedArchitecture: 'qwen3',
    expectedFileType: 15,
    blockedReason: null,
    family: 'qwen3',
    minTotalRamGb: 7,
    minFastCores: 4,
    bnScore: 3,
    smartScore: 5,
    goodForBn: 'হিসাব, তারিখ ও টাকার অঙ্ক বের করা, গুছিয়ে লেখায় সবচেয়ে ভালো; বাংলা মাঝারি। ৮ GB বা বেশি RAM-এর ফোনে।',
    goodForEn: 'Best at sums, pulling out dates/amounts and tidy writing; Bangla is fair. Needs an 8 GB+ RAM phone.',
    license: 'apache-2.0',
    disableThinking: false,
  },
  {
    id: 'qwen3-1.7b-q4_k_m',
    labelBn: 'মাঝারি — Qwen3 (1.7B)',
    labelEn: 'Medium — Qwen3 (1.7B)',
    fileName: 'Qwen3-1.7B-Q4_K_M.gguf',
    status: 'pinned',
    url: pin('unsloth/Qwen3-1.7B-GGUF', 'd7f544eead698dbd1f15126ef60b45a1e1933222', 'Qwen3-1.7B-Q4_K_M.gguf'),
    revision: 'd7f544eead698dbd1f15126ef60b45a1e1933222',
    exactBytes: 1107409472,
    sha256: 'b139949c5bd74937ad8ed8c8cf3d9ffb1e99c866c823204dc42c0d91fa181897',
    expectedArchitecture: 'qwen3',
    expectedFileType: 15,
    blockedReason: null,
    family: 'qwen3',
    minTotalRamGb: 5,
    minFastCores: 2,
    bnScore: 2,
    smartScore: 3,
    goodForBn: 'দ্রুত; ইংরেজি বা মিশ্র লেখা, বিষয় বাছাই আর ছোট সারাংশে ভালো। ৬ GB RAM-এর ফোনে।',
    goodForEn: 'Fast; good for English/mixed text, sorting topics and short summaries. 6 GB RAM phones.',
    license: 'apache-2.0',
    disableThinking: true,
  },
  {
    // Owner 2026-12-20: the same model the owner's Apon app already runs well on this phone. SUMONIX keeps
    // its OWN copy (Android never lets one app open another app's files, which also keeps Apon safe).
    // Revision, exact bytes and SHA-256 from the Hugging Face API; GGUF head checked: qwen2, file_type 15.
    id: 'qwen2.5-1.5b-instruct-q4_k_m',
    labelBn: 'মাঝারি — Qwen2.5 (1.5B)',
    labelEn: 'Medium — Qwen2.5 (1.5B)',
    fileName: 'Qwen2.5-1.5B-Instruct-Q4_K_M.gguf',
    status: 'pinned',
    url: pin('bartowski/Qwen2.5-1.5B-Instruct-GGUF', '9eadc66189c7641e1ddd226b8267a9119b2ce2d4', 'Qwen2.5-1.5B-Instruct-Q4_K_M.gguf'),
    revision: '9eadc66189c7641e1ddd226b8267a9119b2ce2d4',
    exactBytes: 986048768,
    sha256: '1adf0b11065d8ad2e8123ea110d1ec956dab4ab038eab665614adba04b6c3370',
    expectedArchitecture: 'qwen2',
    expectedFileType: 15,
    blockedReason: null,
    family: 'qwen2',
    minTotalRamGb: 4,
    minFastCores: 2,
    bnScore: 2, // not yet proven on Bangla here: never auto-picked over Gemma; chosen by hand
    smartScore: 3,
    goodForBn: 'দ্রুত ও নির্ভরযোগ্য — আপন অ্যাপে এই ফোনেই ভালো চলছে; ছোট খসড়া উত্তর ও নির্দেশ বোঝায় ভালো। ৪ GB RAM-এর ফোনে।',
    goodForEn: 'Fast and dependable — already runs well in the Apon app on this phone; good for short reply drafts and following instructions. 4 GB RAM phones.',
    license: 'apache-2.0',
    disableThinking: false,
  },
  {
    id: 'gemma-3-1b-it-q4_k_m',
    labelBn: 'মাঝারি — Gemma 3 (1B)',
    labelEn: 'Medium — Gemma 3 (1B)',
    fileName: 'gemma-3-1b-it-Q4_K_M.gguf',
    status: 'pinned',
    url: pin('unsloth/gemma-3-1b-it-GGUF', 'f0b45be0aac41bd6a100a4b5734cad5f67255bfb', 'gemma-3-1b-it-Q4_K_M.gguf'),
    revision: 'f0b45be0aac41bd6a100a4b5734cad5f67255bfb',
    exactBytes: 806058272,
    sha256: '8270790f3ab69fdfe860b7b64008d9a19986d8df7e407bb018184caa08798ebd',
    expectedArchitecture: 'gemma3',
    expectedFileType: 15,
    blockedReason: null,
    family: 'gemma3',
    minTotalRamGb: 3.5,
    minFastCores: 0,
    bnScore: 3,
    smartScore: 2,
    goodForBn: 'মাঝারি ফোনে বাংলার জন্য সবচেয়ে ভালো — ছোট খসড়া, সারাংশ, বিষয় বাছাই। ৪ GB RAM-এর ফোনে।',
    goodForEn: 'Best Bangla on mid phones — short drafts, summaries, topic sorting. 4 GB RAM phones.',
    license: 'gemma',
    disableThinking: false,
  },
  {
    id: 'qwen3-0.6b-q4_k_m',
    labelBn: 'ছোট — Qwen3 (0.6B)',
    labelEn: 'Small — Qwen3 (0.6B)',
    fileName: 'Qwen3-0.6B-Q4_K_M.gguf',
    status: 'pinned',
    url: pin('unsloth/Qwen3-0.6B-GGUF', '50968a4468ef4233ed78cd7c3de230dd1d61a56b', 'Qwen3-0.6B-Q4_K_M.gguf'),
    revision: '50968a4468ef4233ed78cd7c3de230dd1d61a56b',
    exactBytes: 396705472,
    sha256: 'ac2d97712095a558e31573f62f466a3f9d93990898b0ec79d7c974c1780d524a',
    expectedArchitecture: 'qwen3',
    expectedFileType: 15,
    blockedReason: null,
    family: 'qwen3',
    minTotalRamGb: 2.5,
    minFastCores: 0,
    bnScore: 1,
    smartScore: 1,
    goodForBn: 'সবচেয়ে ছোট ও দ্রুত; শুধু সহজ কাজ — বিষয় বাছাই। বাংলা দুর্বল। পুরোনো বা কম RAM-এর ফোনে।',
    goodForEn: 'Smallest and fastest; simple jobs only (topic sorting). Weak Bangla. Old or low-RAM phones.',
    license: 'apache-2.0',
    disableThinking: true,
  },
];

const GB = 1024 * 1024 * 1024;
/** নামানোর পরেও ফোনে এতটা জায়গা খালি থাকা চাই (ফোন যেন আটকে না যায়)। */
export const STORAGE_HEADROOM_BYTES = 1024 * 1024 * 1024;

/** fastCores: ≥ ২.০ GHz কোরের সংখ্যা; অজানা হলে বাদ বা -১ (তখন গতি দেখা হয় না)। */
export type DeviceFit = { totalRam: number; freeStorage: number; fastCores?: number };

export type FitResult = { fits: boolean; ramOk: boolean; storageOk: boolean; speedOk: boolean };

export function modelFits(m: CatalogModel, d: DeviceFit | null): FitResult {
  if (!d) return { fits: m.minTotalRamGb <= 2.5, ramOk: m.minTotalRamGb <= 2.5, storageOk: true, speedOk: true };
  const ramOk = d.totalRam / GB >= m.minTotalRamGb;
  const storageOk = d.freeStorage >= (m.exactBytes ?? Infinity) + STORAGE_HEADROOM_BYTES;
  const known = typeof d.fastCores === 'number' && d.fastCores >= 0;
  const speedOk = !known || (d.fastCores as number) >= m.minFastCores;
  return { fits: ramOk && storageOk, ramOk, storageOk, speedOk };
}

/** ধরে, কিন্তু এই প্রসেসরে ধীর চলবে — হাতে বাছলে এই সতর্কতা দেখানো হয়। */
export function slowNoteBn(m: CatalogModel, d: DeviceFit | null): string | null {
  const f = modelFits(m, d);
  return f.fits && !f.speedOk ? 'এই ফোনের প্রসেসরে এটা ধীর চলবে — একটা উত্তর লিখতে এক মিনিটের বেশি লাগতে পারে' : null;
}

/** ফোনে যেগুলো ধরে আর দ্রুত চলে, তার মধ্যে সেরা — বাংলা আগে, তারপর বুদ্ধি। কিছু না ধরলে null। */
export function pickBestModel(d: DeviceFit | null, catalog: CatalogModel[] = MODEL_CATALOG): CatalogModel | null {
  const fits = catalog.filter((m) => modelFits(m, d).fits);
  const quick = fits.filter((m) => modelFits(m, d).speedOk);
  const fitting = quick.length > 0 ? quick : fits;
  if (fitting.length === 0) return null;
  return [...fitting].sort((a, b) => b.bnScore - a.bnScore || b.smartScore - a.smartScore || (b.exactBytes ?? 0) - (a.exactBytes ?? 0))[0] ?? null;
}

export function findModel(id: string | null | undefined): CatalogModel | null {
  return MODEL_CATALOG.find((m) => m.id === id) ?? null;
}

/** কেন এটা মানাবে না — সহজ বাংলায়। */
export function whyNotFitBn(m: CatalogModel, d: DeviceFit | null): string | null {
  const f = modelFits(m, d);
  if (f.fits) return null;
  if (!f.ramOk) return `এই ফোনের RAM কম — অন্তত ${bnDigits(String(marketedRamGb(m)))} GB RAM-এর ফোন লাগবে`;
  const needGb = (((m.exactBytes ?? 0) + STORAGE_HEADROOM_BYTES) / GB).toFixed(1);
  return `ফোনে জায়গা কম — অন্তত ${bnDigits(needGb)} GB খালি জায়গা লাগবে`;
}

/** দোকানে যে মাপে ফোন বিক্রি হয় (৩/৪/৬/৮/১২ GB) — Android মোট RAM একটু কম দেখায়, তাই পরের ধাপ। */
export function marketedRamGb(m: CatalogModel): number {
  return [3, 4, 6, 8, 12, 16].find((t) => t > m.minTotalRamGb) ?? 16;
}

function bnDigits(s: string): string {
  return s.replace(/[0-9]/g, (c) => '০১২৩৪৫৬৭৮৯'[Number(c)] ?? c);
}

export function sizeLabel(bytes: number | null, bn: boolean): string {
  if (bytes === null) return '';
  const mb = bytes / (1024 * 1024);
  const s = mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
  return bn ? s.replace(/[0-9]/g, (c) => '০১২৩৪৫৬৭৮৯'[Number(c)] ?? c) : s;
}
