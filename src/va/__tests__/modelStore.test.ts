import { describe, expect, test } from '@jest/globals';
import { ModelStore, type ModelInstallRecord } from '../localLlm/modelStore';
import { ON_DEVICE_MODEL_MANIFEST, type PinnedModelManifest } from '../localLlm/manifest';

// Minimal GGUF head (architecture qwen3, file_type 15) + padding to exact size.
function ggufBytes(totalSize: number): Uint8Array {
  const parts: number[] = [];
  const u32 = (v: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v, true); parts.push(...b); };
  const u64 = (v: number) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(v), true); parts.push(...b); };
  const str = (s: string) => { const e = [...new TextEncoder().encode(s)]; u64(e.length); parts.push(...e); };
  parts.push(0x47, 0x47, 0x55, 0x46); u32(3); u64(1); u64(2);
  str('general.architecture'); u32(8); str('qwen3');
  str('general.file_type'); u32(4); u32(15);
  const head = new Uint8Array(parts);
  const out = new Uint8Array(totalSize);
  out.set(head.subarray(0, Math.min(head.length, totalSize)));
  return out;
}

const SIZE = 4096;
const SHA = 'b'.repeat(64);
const PINNED: PinnedModelManifest = {
  ...ON_DEVICE_MODEL_MANIFEST,
  status: 'pinned',
  url: 'https://example.invalid/model.gguf',
  revision: '0123456789abcdef0123456789abcdef01234567',
  exactBytes: SIZE,
  sha256: SHA,
  expectedArchitecture: 'qwen3',
  expectedFileType: 15,
  blockedReason: null,
};
const STAGING = '/models/model.gguf.part';
const FINAL = `/models/${PINNED.fileName}`;

function fakeEnv(opts: {
  staging?: Uint8Array | null;
  final?: Uint8Array | null;
  hash?: string;
  record?: ModelInstallRecord | null;
  failRename?: boolean;
  failRecordWrite?: boolean;
} = {}) {
  const files = new Map<string, Uint8Array>();
  if (opts.staging !== null) files.set(STAGING, opts.staging ?? ggufBytes(SIZE));
  if (opts.final) files.set(FINAL, opts.final);
  let record = opts.record ?? null;
  const calls: string[] = [];
  const store = new ModelStore({
    manifest: PINNED,
    stagingPath: STAGING,
    finalPath: FINAL,
    now: () => 123456,
    fs: {
      stat: async (p) => { calls.push(`stat:${p}`); const f = files.get(p); return { exists: !!f, size: f?.length ?? 0 }; },
      readHead: async (p, max) => { calls.push(`readHead:${p}`); return (files.get(p) ?? new Uint8Array()).subarray(0, max); },
      rename: async (from, to) => {
        calls.push(`rename:${from}->${to}`);
        if (opts.failRename) throw new Error('rename failed');
        files.set(to, files.get(from)!);
        files.delete(from);
      },
      remove: async (p) => { calls.push(`remove:${p}`); files.delete(p); },
    },
    hashFile: async (p) => { calls.push(`hash:${p}`); return opts.hash ?? SHA; },
    records: {
      read: async () => record,
      write: async (r) => {
        calls.push('record:write');
        if (opts.failRecordWrite) throw new Error('record failed');
        record = r;
      },
    },
  });
  return { store, files, calls, getRecord: () => record };
}

const OLD_RECORD: ModelInstallRecord = {
  modelId: PINNED.id, fileName: PINNED.fileName, revision: PINNED.revision!,
  exactBytes: SIZE, sha256: SHA, verifiedAt: 111,
};

describe('modelStore (verify exact size+GGUF+sha, rename, record last)', () => {
  test('happy path: lands in shadow (not ready), record written after rename', async () => {
    const env = fakeEnv();
    const r = await env.store.install();
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.state).toBe('shadow');
      expect(r.record.sha256).toBe(SHA);
      expect(r.record.verifiedAt).toBe(123456);
    }
    expect(env.files.has(FINAL)).toBe(true);
    expect(env.files.has(STAGING)).toBe(false);
    const renameAt = env.calls.findIndex((c) => c.startsWith('rename:'));
    const recordAt = env.calls.indexOf('record:write');
    expect(renameAt).toBeGreaterThan(-1);
    expect(recordAt).toBeGreaterThan(renameAt);
    // size and hash were checked on staging, before the rename
    expect(env.calls.indexOf(`hash:${STAGING}`)).toBeLessThan(renameAt);
  });

  test('blocked manifest touches nothing', async () => {
    const env = fakeEnv();
    const store = new ModelStore({
      manifest: ON_DEVICE_MODEL_MANIFEST,
      stagingPath: STAGING, finalPath: FINAL,
      fs: {
        stat: async () => { throw new Error('must not be called'); },
        readHead: async () => { throw new Error('must not be called'); },
        rename: async () => { throw new Error('must not be called'); },
        remove: async () => { throw new Error('must not be called'); },
      },
      hashFile: async () => { throw new Error('must not be called'); },
      records: { read: async () => null, write: async () => { throw new Error('must not be called'); } },
    });
    const r = await store.install();
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.state).toBe('blocked');
      expect(r.preservedPrevious).toBe(true);
    }
    expect(env.files.has(STAGING)).toBe(true);
  });

  const corruptCases: [string, Parameters<typeof fakeEnv>[0], string][] = [
    ['size mismatch', { staging: ggufBytes(SIZE - 1) }, 'size-mismatch'],
    ['not gguf', { staging: new Uint8Array(SIZE) }, 'gguf-invalid'],
    ['sha mismatch', { hash: 'c'.repeat(64) }, 'sha256-mismatch'],
    ['staging missing', { staging: null }, 'file-missing'],
  ];
  for (const [name, opts, code] of corruptCases) {
    test(`${name}: corrupt, previous final+record preserved, no rename`, async () => {
    const oldFinal = ggufBytes(SIZE);
    const env = fakeEnv({ ...opts, final: oldFinal, record: OLD_RECORD });
    const r = await env.store.install();
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.state).toBe('corrupt');
      expect(r.code).toBe(code);
      expect(r.preservedPrevious).toBe(true);
    }
    expect(env.files.get(FINAL)).toBe(oldFinal);
    expect(env.getRecord()).toBe(OLD_RECORD);
    expect(env.calls.some((c) => c.startsWith('rename:'))).toBe(false);
    expect(env.calls).not.toContain('record:write');
    });
  }

  test('rename failure preserves previous and writes no record', async () => {
    const env = fakeEnv({ final: ggufBytes(SIZE), record: OLD_RECORD, failRename: true });
    const r = await env.store.install();
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('rename-failed');
    expect(env.getRecord()).toBe(OLD_RECORD);
    expect(env.calls).not.toContain('record:write');
  });

  test('record failure after rename never claims shadow', async () => {
    const env = fakeEnv({ failRecordWrite: true });
    const r = await env.store.install();
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.code).toBe('record-failed');
      expect(r.preservedPrevious).toBe(false);
    }
    const v = await env.store.verifyInstalled();
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.state).toBe('corrupt'); // file present, record missing
  });

  test('verifyInstalled: shadow only with matching record + file checks', async () => {
    const good = fakeEnv({ staging: null, final: ggufBytes(SIZE), record: OLD_RECORD });
    const v = await good.store.verifyInstalled();
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.state).toBe('shadow');

    const noRecord = fakeEnv({ staging: null, final: ggufBytes(SIZE), record: null });
    expect((await noRecord.store.verifyInstalled()).ok).toBe(false);

    const staleRecord = fakeEnv({
      staging: null, final: ggufBytes(SIZE),
      record: { ...OLD_RECORD, sha256: 'd'.repeat(64) },
    });
    const sv = await staleRecord.store.verifyInstalled();
    expect(sv.ok).toBe(false);
    if (!sv.ok) expect(sv.state).toBe('corrupt');

    const nothing = fakeEnv({ staging: null, record: null });
    const nv = await nothing.store.verifyInstalled();
    expect(nv.ok).toBe(false);
    if (!nv.ok) expect(nv.state).toBe('not-downloaded');
  });

  test('unsafe paths are blocked before any IO', async () => {
    const env = fakeEnv();
    const store = new ModelStore({
      manifest: PINNED,
      stagingPath: '/elsewhere/model.gguf.part',
      finalPath: FINAL,
      fs: {
        stat: async () => { throw new Error('must not be called'); },
        readHead: async () => new Uint8Array(),
        rename: async () => undefined,
        remove: async () => undefined,
      },
      hashFile: async () => SHA,
      records: { read: async () => null, write: async () => undefined },
    });
    const r = await store.install();
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reasons).toContain('staging-not-same-directory');
    expect(env.files.has(STAGING)).toBe(true);
  });
});
