import { describe, expect, test } from '@jest/globals';
import {
  hasGgufMagic, isArchitectureSupported, parseGgufHeader, summarizeGguf, verifyGgufHeader,
} from '../localLlm/gguf';
import { isPinnedManifest, manifestBlockers, ON_DEVICE_MODEL_MANIFEST } from '../localLlm/manifest';

class Writer {
  private parts: number[] = [];
  bytes(arr: number[]) { this.parts.push(...arr); return this; }
  u32(v: number) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v, true); return this.bytes([...b]); }
  u64(v: number) { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(v), true); return this.bytes([...b]); }
  str(s: string) { const enc = [...new TextEncoder().encode(s)]; this.u64(enc.length); return this.bytes(enc); }
  kvString(key: string, value: string) { this.str(key); this.u32(8); return this.str(value); }
  kvU32(key: string, value: number) { this.str(key); this.u32(4); return this.u32(value); }
  build() { return new Uint8Array(this.parts); }
}

type KvSpec = ['s', string, string] | ['u', string, number];
function makeGguf(kv: KvSpec[], version = 3): Uint8Array {
  const w = new Writer();
  w.bytes([0x47, 0x47, 0x55, 0x46]); // GGUF
  w.u32(version);
  w.u64(10); // tensors
  w.u64(kv.length);
  for (const e of kv) {
    if (e[0] === 's') w.kvString(e[1], e[2]);
    else w.kvU32(e[1], e[2]);
  }
  return w.build();
}

const GOOD: KvSpec[] = [
  ['s', 'general.architecture', 'qwen3'],
  ['s', 'general.name', 'Test 0.6B'],
  ['u', 'general.file_type', 15],
  ['u', 'qwen3.context_length', 32768],
];

describe('gguf (hardened header parser)', () => {
  test('parses a well-formed header and summarises it', () => {
    const header = parseGgufHeader(makeGguf(GOOD));
    expect(header).not.toBeNull();
    expect(header!.version).toBe(3);
    expect(header!.truncated).toBe(false);
    const s = summarizeGguf(header!);
    expect(s.architecture).toBe('qwen3');
    expect(s.quantLabel).toBe('Q4_K_M');
    expect(s.quantIsMobileFriendly).toBe(true);
    expect(s.contextLength).toBe(32768);
    expect(isArchitectureSupported('qwen3')).toBe(true);
    expect(isArchitectureSupported(null)).toBe(false);
  });

  test('rejects non-GGUF, too-short and v1/v4 headers', () => {
    expect(parseGgufHeader(new Uint8Array(24))).toBeNull();
    expect(parseGgufHeader(new Uint8Array([0x47, 0x47, 0x55, 0x46]))).toBeNull();
    expect(parseGgufHeader(makeGguf(GOOD, 1))).toBeNull();
    expect(parseGgufHeader(makeGguf(GOOD, 4))).toBeNull();
    expect(hasGgufMagic(makeGguf(GOOD))).toBe(true);
    expect(hasGgufMagic(new Uint8Array([1, 2, 3, 4]))).toBe(false);
  });

  test('truncated KV block is flagged, never verified', () => {
    const full = makeGguf(GOOD);
    const cut = full.subarray(0, full.length - 6);
    expect(parseGgufHeader(cut)!.truncated).toBe(true);
    const v = verifyGgufHeader(cut, { expectedArchitecture: 'qwen3', expectedFileType: 15 });
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.reasons).toContain('header-truncated');
  });

  test('implausible counts fail closed instead of allocating', () => {
    const w = new Writer();
    w.bytes([0x47, 0x47, 0x55, 0x46]); w.u32(3); w.u64(0); w.u64(10_000_000);
    expect(parseGgufHeader(w.build())).toBeNull();
  });

  test('duplicate keys: first architecture wins', () => {
    const header = parseGgufHeader(makeGguf([
      ['s', 'general.architecture', 'qwen3'],
      ['s', 'general.architecture', 'llama'],
      ['u', 'general.file_type', 15],
    ]));
    expect(header!.metadata['general.architecture']).toBe('qwen3');
  });

  test('verify requires architecture + file_type and pinned expectations', () => {
    expect(verifyGgufHeader(makeGguf(GOOD), { expectedArchitecture: 'qwen3', expectedFileType: 15 }).ok).toBe(true);
    const wrongArch = verifyGgufHeader(makeGguf(GOOD), { expectedArchitecture: 'llama', expectedFileType: 15 });
    expect(wrongArch.ok).toBe(false);
    if (!wrongArch.ok) expect(wrongArch.reasons).toContain('architecture-mismatch');
    const wrongType = verifyGgufHeader(makeGguf(GOOD), { expectedFileType: 7 });
    expect(wrongType.ok).toBe(false);
    if (!wrongType.ok) expect(wrongType.reasons).toContain('file-type-mismatch');
    const missing = verifyGgufHeader(makeGguf([['s', 'general.name', 'x']]));
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.reasons).toContain('architecture-missing');
      expect(missing.reasons).toContain('file-type-missing');
    }
  });
});

describe('pinned manifest (official values unset = blocked)', () => {
  test('shipped manifest is blocked with every pin unset — nothing guessed', () => {
    const m = ON_DEVICE_MODEL_MANIFEST;
    expect(m.status).toBe('blocked');
    expect(m.url).toBeNull();
    expect(m.revision).toBeNull();
    expect(m.exactBytes).toBeNull();
    expect(m.sha256).toBeNull();
    expect(isPinnedManifest(m)).toBe(false);
    expect(manifestBlockers(m)).toEqual(expect.arrayContaining([
      'status-blocked', 'url-unset-or-not-https', 'revision-unset-or-unpinned',
      'exact-bytes-unset', 'sha256-unset-or-invalid', 'architecture-unset', 'file-type-unset',
    ]));
  });

  test('claiming pinned with null/branch pins still blocks', () => {
    const fake = {
      ...ON_DEVICE_MODEL_MANIFEST,
      status: 'pinned' as const,
      url: 'https://example.invalid/model.gguf',
      revision: 'main',
      exactBytes: 484 * 1024 * 1024,
      sha256: 'not-a-hash',
      expectedArchitecture: 'qwen3',
      expectedFileType: 15,
    };
    expect(isPinnedManifest(fake)).toBe(false);
    expect(manifestBlockers(fake)).toEqual(expect.arrayContaining([
      'revision-unset-or-unpinned', 'sha256-unset-or-invalid',
    ]));
  });

  test('a fully pinned manifest passes; unsafe file names do not', () => {
    const pinned = {
      ...ON_DEVICE_MODEL_MANIFEST,
      status: 'pinned' as const,
      url: 'https://example.invalid/model.gguf',
      revision: '0123456789abcdef0123456789abcdef01234567',
      exactBytes: 1234,
      sha256: 'a'.repeat(64),
      expectedArchitecture: 'qwen3',
      expectedFileType: 15,
      blockedReason: null,
    };
    expect(isPinnedManifest(pinned)).toBe(true);
    expect(isPinnedManifest({ ...pinned, fileName: '../evil.gguf' })).toBe(false);
    expect(isPinnedManifest({ ...pinned, fileName: 'model.bin' })).toBe(false);
  });
});
