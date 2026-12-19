/**
 * ফোনের ছোট AI চালানো (llama.rn) — যাচাই-পাস মডেলই শুধু খোলা হয়।
 *
 * - একবারে একটাই মডেল মেমরিতে থাকে; অন্য মডেল খুললে আগেরটা ছেড়ে দেয়।
 * - llama.rn দরকারের সময়ই লোড হয় (পুরোনো বিল্ড/পরীক্ষায় নেটিভ অংশ না থাকলেও কিছু ভাঙে না)।
 * - ফল শুধু খসড়া: কাউকে নিজে থেকে পাঠানো হয় না — মালিক দেখে পাঠান।
 * - ফোন গরম হলে বা বেশি চালালে onDevice.shouldThrottle থামিয়ে দেয় (ডাকার আগে দেখা হয়)।
 */
import type { CatalogModel } from './catalog';

type LlamaContextLike = {
  completion: (params: Record<string, unknown>, onToken?: (data: { token?: string }) => void) => Promise<{ text?: string; content?: string }>;
  stopCompletion?: () => Promise<void> | void;
  release?: () => Promise<void> | void;
};

let loaded: { id: string; path: string; ctx: LlamaContextLike } | null = null;
let loading: Promise<LlamaContextLike> | null = null;

/** "file:///data/…" → "/data/…" (llama.cpp খোলে সাধারণ পথ)। */
export function plainPath(uri: string): string {
  return uri.startsWith('file://') ? decodeURI(uri.slice('file://'.length)) : uri;
}

function llama(): { initLlama: (p: Record<string, unknown>) => Promise<LlamaContextLike>; releaseAllLlama: () => Promise<void> } {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('llama.rn');
}

export function loadedModelId(): string | null {
  return loaded?.id ?? null;
}

export async function openModel(model: CatalogModel, fileUri: string, threads: number): Promise<LlamaContextLike> {
  const path = plainPath(fileUri);
  if (loaded && loaded.id === model.id && loaded.path === path) return loaded.ctx;
  if (loading) {
    await loading.catch(() => undefined);
    // the load we waited for may be this very model: use it, never release and reload it
    if (loaded && loaded.id === model.id && loaded.path === path) return loaded.ctx;
  }
  await closeModel();
  loading = llama().initLlama({
    model: path,
    n_ctx: 2048,
    n_threads: Math.max(2, Math.min(6, threads - 2)),
    use_mlock: false,
    n_gpu_layers: 0,
  });
  try {
    const ctx = await loading;
    loaded = { id: model.id, path, ctx };
    return ctx;
  } finally {
    loading = null;
  }
}

export async function closeModel(): Promise<void> {
  const cur = loaded;
  loaded = null;
  if (cur) {
    try { await Promise.resolve(cur.ctx.release?.()).catch(() => undefined); }
    catch { /* ignore */ }
  }
}

export type LocalTurn = { user: string; assistant: string };
/** `examples` are worked example turns sent before the question (small models copy them well). */
export type LocalAsk = { system: string; user: string; maxTokens?: number; timeoutMs?: number; examples?: LocalTurn[]; temperature?: number };

/**
 * একটা ছোট প্রশ্ন চালায়। সময় পেরোলে লেখা থামিয়ে দেয় — যতটুকু লেখা হয়েছে সেটাই ফেরত দেয়
 * (একেবারে কিছু না হলে 'local-timeout' ত্রুটি)।
 */
// llama.rn runs ONE completion at a time per context, and opening another model releases the
// current one. So every question waits its turn here — a chat draft and an offline voice answer
// arriving together no longer crash with "context busy" or lose the model mid-answer.
let queue: Promise<unknown> = Promise.resolve();

export function askLocal(model: CatalogModel, fileUri: string, threads: number, q: LocalAsk): Promise<string> {
  const run = queue.then(() => askLocalNow(model, fileUri, threads, q));
  queue = run.catch(() => undefined);
  return run;
}

async function askLocalNow(model: CatalogModel, fileUri: string, threads: number, q: LocalAsk): Promise<string> {
  const ctx = await openModel(model, fileUri, threads);
  const timeoutMs = q.timeoutMs ?? 60_000;
  let partial = '';
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    // llama.rn's stopCompletion() may return void (undefined), not a Promise — never call .catch() directly on it.
    try { void Promise.resolve(ctx.stopCompletion?.()).catch(() => undefined); }
    catch { /* ignore */ }
  }, timeoutMs);
  try {
    const r = await ctx.completion(
      {
        messages: [
          { role: 'system', content: q.system },
          ...(q.examples ?? []).flatMap((t) => [
            { role: 'user', content: t.user },
            { role: 'assistant', content: t.assistant },
          ]),
          { role: 'user', content: q.user },
        ],
        n_predict: q.maxTokens ?? 220,
        temperature: q.temperature ?? 0.4,
        top_p: 0.9,
        ...(model.disableThinking ? { enable_thinking: false } : {}),
      },
      (data: { token?: string }) => {
        if (data?.token) partial += data.token;
      },
    );
    const text = cleanLocalOutput(r?.content ?? r?.text ?? partial);
    if (!text && timedOut) throw new Error('local-timeout');
    return text;
  } catch (e) {
    const got = cleanLocalOutput(partial);
    if (timedOut && got) return got;
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** মডেলের "ভাবনা" অংশ আর অপ্রয়োজনীয় ফাঁকা জায়গা বাদ দেয়। */
export function cleanLocalOutput(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    // stopped mid-thought (time ran out): the unfinished thinking is never shown as the answer
    .replace(/<think>[\s\S]*$/, '')
    .replace(/<\/?think>/g, '')
    .replace(/<end_of_turn>|<\|im_end\|>|<eos>/g, '')
    .trim();
}
