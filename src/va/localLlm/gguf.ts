/**
 * Minimal, hardened GGUF header reader (adapted from the offline-memory
 * staging `gguf.ts` text; no staging code/binaries copied wholesale).
 *
 * Only the header + metadata KV block is parsed, never tensor data. The
 * staging version trusted several counts; this one fails closed:
 * - versions 2–3 only (v1 has a different layout),
 * - bounded tensor/KV counts, key/string/array lengths and nesting depth,
 * - strict UTF-8, boolean bytes must be 0/1,
 * - a header that runs past the supplied bytes is `truncated`, never
 *   silently "good enough" for verification.
 *
 * Layout (little-endian): magic "GGUF", version u32, n_tensors u64,
 * n_kv u64, then KV entries: key(string) + value_type(u32) + value.
 * A GGUF string is u64 length + UTF-8 bytes.
 */

export type GgufValue = string | number | bigint | boolean | GgufValue[];

export interface GgufHeader {
  version: number;
  tensorCount: number;
  kvCount: number;
  metadata: Record<string, GgufValue>;
  /** True when the metadata block did not fully fit/parse in the given bytes. */
  truncated: boolean;
}

const GGUF_MAGIC = 0x46554747; // "GGUF" as little-endian uint32

const T_UINT8 = 0, T_INT8 = 1, T_UINT16 = 2, T_INT16 = 3, T_UINT32 = 4, T_INT32 = 5,
  T_FLOAT32 = 6, T_BOOL = 7, T_STRING = 8, T_ARRAY = 9, T_UINT64 = 10, T_INT64 = 11, T_FLOAT64 = 12;

// Hard bounds. Real headers: a few hundred KV entries; tokenizer arrays are
// the big ones (~10^5 entries). Anything beyond these is corrupt/hostile.
export const GGUF_MAX_KV = 8192;
export const GGUF_MAX_TENSORS = 1 << 20;
export const GGUF_MAX_KEY_BYTES = 256;
export const GGUF_MAX_STRING_BYTES = 1 << 20;
export const GGUF_MAX_ARRAY_LEN = 1 << 20;
export const GGUF_MAX_DEPTH = 3;
const GGUF_ARRAY_KEEP = 64; // summary never needs a whole vocab array

class Cursor {
  offset = 0;
  constructor(readonly view: DataView, readonly bytes: Uint8Array) {}
  need(n: number) {
    if (!Number.isSafeInteger(n) || n < 0 || this.offset + n > this.view.byteLength) {
      throw new RangeError('gguf: out of bounds');
    }
  }
  u8() { this.need(1); return this.view.getUint8(this.offset++); }
  i8() { this.need(1); return this.view.getInt8(this.offset++); }
  u16() { this.need(2); const v = this.view.getUint16(this.offset, true); this.offset += 2; return v; }
  i16() { this.need(2); const v = this.view.getInt16(this.offset, true); this.offset += 2; return v; }
  u32() { this.need(4); const v = this.view.getUint32(this.offset, true); this.offset += 4; return v; }
  i32() { this.need(4); const v = this.view.getInt32(this.offset, true); this.offset += 4; return v; }
  f32() { this.need(4); const v = this.view.getFloat32(this.offset, true); this.offset += 4; return v; }
  f64() { this.need(8); const v = this.view.getFloat64(this.offset, true); this.offset += 8; return v; }
  u64() { this.need(8); const v = this.view.getBigUint64(this.offset, true); this.offset += 8; return v; }
  i64() { this.need(8); const v = this.view.getBigInt64(this.offset, true); this.offset += 8; return v; }
  /** Bounded count from a u64; rejects values JS cannot represent exactly. */
  count(max: number, what: string): number {
    const v = this.u64();
    if (v > BigInt(max)) throw new RangeError(`gguf: implausible ${what}`);
    return Number(v);
  }
  str(maxBytes: number): string {
    const len = this.count(maxBytes, 'string length');
    this.need(len);
    const slice = this.bytes.subarray(this.offset, this.offset + len);
    this.offset += len;
    return utf8DecodeStrict(slice);
  }
}

function utf8DecodeStrict(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }
  // Fallback: ASCII-only acceptance rather than lossy decoding.
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    if (b > 0x7f) throw new RangeError('gguf: non-utf8 string');
    out += String.fromCharCode(b);
  }
  return out;
}

function readScalar(c: Cursor, type: number): GgufValue {
  switch (type) {
    case T_UINT8: return c.u8();
    case T_INT8: return c.i8();
    case T_UINT16: return c.u16();
    case T_INT16: return c.i16();
    case T_UINT32: return c.u32();
    case T_INT32: return c.i32();
    case T_FLOAT32: return c.f32();
    case T_FLOAT64: return c.f64();
    case T_BOOL: {
      const b = c.u8();
      if (b !== 0 && b !== 1) throw new RangeError('gguf: invalid bool byte');
      return b === 1;
    }
    case T_STRING: return c.str(GGUF_MAX_STRING_BYTES);
    case T_UINT64: { const v = c.u64(); return v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v; }
    case T_INT64: { const v = c.i64(); const abs = v < 0n ? -v : v; return abs <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v; }
    default: throw new RangeError(`gguf: unknown value type ${type}`);
  }
}

function readValue(c: Cursor, type: number, depth: number): GgufValue {
  if (type !== T_ARRAY) return readScalar(c, type);
  if (depth >= GGUF_MAX_DEPTH) throw new RangeError('gguf: array nesting too deep');
  const elemType = c.u32();
  if (elemType > T_FLOAT64) throw new RangeError(`gguf: unknown array element type ${elemType}`);
  const len = c.count(GGUF_MAX_ARRAY_LEN, 'array length');
  const out: GgufValue[] = [];
  for (let i = 0; i < len; i++) {
    const v = readValue(c, elemType, depth + 1);
    if (i < GGUF_ARRAY_KEEP) out.push(v);
  }
  return out;
}

export function hasGgufMagic(input: ArrayBuffer | Uint8Array): boolean {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x47 && bytes[1] === 0x47 && bytes[2] === 0x55 && bytes[3] === 0x46 // GGUF
  );
}

/**
 * Parse a GGUF header from the first bytes of a file.
 * Returns null when the bytes are not a plausible GGUF container at all.
 * A returned header with `truncated:true` must never pass verification.
 */
export function parseGgufHeader(input: ArrayBuffer | Uint8Array): GgufHeader | null {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < 24 || !hasGgufMagic(bytes)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== GGUF_MAGIC) return null;

  const c = new Cursor(view, bytes);
  c.offset = 4;
  let version: number;
  let tensorCount: number;
  let kvCount: number;
  try {
    version = c.u32();
    tensorCount = c.count(GGUF_MAX_TENSORS, 'tensor count');
    kvCount = c.count(GGUF_MAX_KV, 'kv count');
  } catch {
    return null;
  }
  if (version < 2 || version > 3) return null;

  const metadata: Record<string, GgufValue> = {};
  let truncated = false;
  for (let i = 0; i < kvCount; i++) {
    try {
      const key = c.str(GGUF_MAX_KEY_BYTES);
      if (!key) throw new RangeError('gguf: empty key');
      const type = c.u32();
      const value = readValue(c, type, 0);
      // First occurrence wins: a later duplicate must not overwrite the
      // architecture/file_type an earlier check already saw.
      if (!(key in metadata)) metadata[key] = value;
    } catch {
      truncated = true;
      break;
    }
  }
  return { version, tensorCount, kvCount, metadata, truncated };
}

// --- Human-friendly summary -------------------------------------------------

export interface GgufSummary {
  architecture: string | null;
  name: string | null;
  quantLabel: string;
  quantIsMobileFriendly: boolean;
  contextLength: number | null;
  parameterCount: number | null;
  version: number;
}

const FTYPE: Record<number, { label: string; mobile: boolean }> = {
  0: { label: 'F32 (unquantized)', mobile: false },
  1: { label: 'F16', mobile: false },
  2: { label: 'Q4_0', mobile: true },
  3: { label: 'Q4_1', mobile: true },
  7: { label: 'Q8_0', mobile: true },
  8: { label: 'Q5_0', mobile: true },
  9: { label: 'Q5_1', mobile: true },
  10: { label: 'Q2_K', mobile: true },
  11: { label: 'Q3_K_S', mobile: true },
  12: { label: 'Q3_K_M', mobile: true },
  13: { label: 'Q3_K_L', mobile: true },
  14: { label: 'Q4_K_S', mobile: true },
  15: { label: 'Q4_K_M', mobile: true },
  16: { label: 'Q5_K_S', mobile: true },
  17: { label: 'Q5_K_M', mobile: true },
  18: { label: 'Q6_K', mobile: true },
  19: { label: 'IQ2_XXS', mobile: true },
  20: { label: 'IQ2_XS', mobile: true },
  23: { label: 'IQ3_XXS', mobile: true },
  25: { label: 'IQ1_S', mobile: true },
  29: { label: 'IQ4_NL', mobile: true },
  30: { label: 'IQ4_XS', mobile: true },
};

const SUPPORTED_ARCH = new Set([
  'llama', 'qwen2', 'qwen3', 'gemma', 'gemma2', 'gemma3', 'phi2', 'phi3', 'phi4',
  'stablelm', 'mistral', 'starcoder2', 'gptneox', 'falcon', 'mpt', 'bloom', 'olmo',
  'internlm2', 'command-r', 'minicpm', 'smollm',
]);

function num(v: GgufValue | undefined): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'bigint' && v <= BigInt(Number.MAX_SAFE_INTEGER)) return Number(v);
  return null;
}

export function summarizeGguf(header: GgufHeader): GgufSummary {
  const md = header.metadata;
  const architecture = typeof md['general.architecture'] === 'string' ? md['general.architecture'] : null;
  const name = typeof md['general.name'] === 'string' ? md['general.name'] : null;
  const ftype = num(md['general.file_type']);
  const q = ftype != null ? FTYPE[ftype] : undefined;
  return {
    architecture,
    name,
    quantLabel: q?.label ?? (ftype != null ? `type ${ftype}` : 'unknown'),
    quantIsMobileFriendly: q?.mobile ?? false,
    contextLength: architecture ? num(md[`${architecture}.context_length`]) : null,
    parameterCount: num(md['general.parameter_count']),
    version: header.version,
  };
}

/** Advisory only — not proof the bundled runtime can load the model. */
export function isArchitectureSupported(arch: string | null): boolean {
  return arch != null && SUPPORTED_ARCH.has(arch.toLowerCase());
}

// --- Verification -----------------------------------------------------------

export type GgufExpectation = {
  expectedArchitecture?: string | null;
  expectedFileType?: number | null;
};

export type GgufVerification =
  | { ok: true; header: GgufHeader; summary: GgufSummary }
  | { ok: false; reasons: string[]; header: GgufHeader | null };

/**
 * Strict header check used before a model file may be installed/used.
 * Fails on: not GGUF, truncated header, missing architecture/file_type,
 * or any mismatch with the pinned expectation.
 */
export function verifyGgufHeader(
  input: ArrayBuffer | Uint8Array,
  expect: GgufExpectation = {},
): GgufVerification {
  const header = parseGgufHeader(input);
  if (!header) return { ok: false, reasons: ['not-gguf'], header: null };
  const reasons: string[] = [];
  if (header.truncated) reasons.push('header-truncated');
  const summary = summarizeGguf(header);
  if (!summary.architecture) reasons.push('architecture-missing');
  else if (
    expect.expectedArchitecture &&
    summary.architecture.toLowerCase() !== expect.expectedArchitecture.toLowerCase()
  ) {
    reasons.push('architecture-mismatch');
  }
  const ftype = num(header.metadata['general.file_type']);
  if (ftype === null) reasons.push('file-type-missing');
  else if (expect.expectedFileType != null && ftype !== expect.expectedFileType) {
    reasons.push('file-type-mismatch');
  }
  if (reasons.length > 0) return { ok: false, reasons, header };
  return { ok: true, header, summary };
}
