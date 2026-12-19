import { describe, expect, test } from '@jest/globals';
import { MODEL_CATALOG, STORAGE_HEADROOM_BYTES, marketedRamGb, modelFits, pickBestModel, slowNoteBn, whyNotFitBn } from '../localLlm/catalog';
import { isPinnedManifest, manifestBlockers } from '../localLlm/manifest';
import { cleanLocalOutput, plainPath } from '../localLlm/runtime';

const GB = 1024 * 1024 * 1024;
const phone = (ramGb: number, freeGb: number) => ({ totalRam: ramGb * GB, freeStorage: freeGb * GB });

describe('ফোনের ছোট AI — মডেলের তালিকা', () => {
  test('প্রতিটি মডেল পুরো যাচাই-যোগ্য: নির্দিষ্ট commit, ঠিক আকার, SHA-256, GGUF ধরন', () => {
    expect(MODEL_CATALOG.length).toBeGreaterThanOrEqual(5);
    for (const m of MODEL_CATALOG) {
      expect(manifestBlockers(m)).toEqual([]);
      expect(isPinnedManifest(m)).toBe(true);
      expect(m.revision).toMatch(/^[0-9a-f]{40}$/);
      expect(m.url).toBe(`https://huggingface.co/${m.url!.split('/').slice(3, 5).join('/')}/resolve/${m.revision}/${m.fileName}`);
      expect(m.expectedFileType).toBe(15);
      expect(['qwen3', 'qwen2', 'gemma3']).toContain(m.expectedArchitecture);
      expect(m.goodForBn.length).toBeGreaterThan(10);
    }
    expect(new Set(MODEL_CATALOG.map((m) => m.id)).size).toBe(MODEL_CATALOG.length);
  });

  test('ফোন দেখে নিজে বাছাই: ৮ GB → বাংলায় সেরা বড়টা, ৪ GB → Gemma 1B, ৩ GB → সবচেয়ে ছোট', () => {
    expect(pickBestModel(phone(7.4, 40))?.id).toBe('gemma-3-4b-it-q4_k_m');
    expect(pickBestModel(phone(5.6, 40))?.id).toBe('gemma-3-1b-it-q4_k_m');
    expect(pickBestModel(phone(3.7, 40))?.id).toBe('gemma-3-1b-it-q4_k_m');
    expect(pickBestModel(phone(2.8, 40))?.id).toBe('qwen3-0.6b-q4_k_m');
    expect(pickBestModel(phone(1.5, 40))).toBeNull();
  });

  test('জায়গা কম হলে বড়টা বাদ, ছোট যেটা ধরে সেটা', () => {
    const big = MODEL_CATALOG.find((m) => m.id === 'gemma-3-4b-it-q4_k_m')!;
    const free = (big.exactBytes! + STORAGE_HEADROOM_BYTES - 1) / GB;
    expect(modelFits(big, phone(8, free)).storageOk).toBe(false);
    expect(pickBestModel(phone(8, free))?.id).toBe('gemma-3-1b-it-q4_k_m');
    expect(whyNotFitBn(big, phone(8, free))).toContain('জায়গা কম');
    expect(whyNotFitBn(big, phone(3, 40))).toContain('৮ GB');
  });

  test('ফোনের মাপ পড়া না গেলে শুধু সবচেয়ে ছোটটা', () => {
    expect(pickBestModel(null)?.id).toBe('qwen3-0.6b-q4_k_m');
    expect(marketedRamGb(MODEL_CATALOG.find((m) => m.id === 'qwen3-1.7b-q4_k_m')!)).toBe(6);
  });

  test('মডেলের "ভাবনা" ও শেষ-চিহ্ন বাদ, পথ থেকে file:// বাদ', () => {
    expect(cleanLocalOutput('<think>হিসাব</think>\nজি ভাই, কাল আসবে।<|im_end|>')).toBe('জি ভাই, কাল আসবে।');
    expect(cleanLocalOutput('ঠিক আছে<end_of_turn>')).toBe('ঠিক আছে');
    // cut off mid-thought: the half thinking is never shown as the answer
    expect(cleanLocalOutput('<think>মালিক জানতে চায় কাল')).toBe('');
    expect(cleanLocalOutput('ঠিক আছে ভাই <think>আরো ভাবি')).toBe('ঠিক আছে ভাই');
    expect(plainPath('file:///data/user/0/x/files/models/a.gguf')).toBe('/data/user/0/x/files/models/a.gguf');
  });
});

describe('speed-aware pick (Snapdragon 695 class: 2 fast cores)', () => {
  const sd695 = { totalRam: 7.27 * GB, freeStorage: 50 * GB, fastCores: 2 };
  test('8 GB phone with 2 fast cores picks Gemma 3 4B (measured 5–11 s on owner phone) with no false slow warning', () => {
    expect(pickBestModel(sd695)?.id).toBe('gemma-3-4b-it-q4_k_m');
    const gemma4b = MODEL_CATALOG.find((m) => m.id === 'gemma-3-4b-it-q4_k_m')!;
    expect(slowNoteBn(gemma4b, sd695)).toBeNull();
  });
  test('same RAM with 4 fast cores still gets the 4B model', () => {
    expect(pickBestModel({ ...sd695, fastCores: 4 })?.id).toBe('gemma-3-4b-it-q4_k_m');
  });
  test('unknown core speed falls back to RAM only', () => {
    expect(pickBestModel({ ...sd695, fastCores: -1 })?.id).toBe('gemma-3-4b-it-q4_k_m');
  });
  test('a heavier 4-core model (Qwen3 4B) can still be chosen by hand, with a slow warning', () => {
    const qwen4b = MODEL_CATALOG.find((m) => m.id === 'qwen3-4b-instruct-2507-q4_k_m')!;
    expect(modelFits(qwen4b, sd695).fits).toBe(true);
    expect(slowNoteBn(qwen4b, sd695)).toContain('ধীর');
  });
});
