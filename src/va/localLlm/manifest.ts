/**
 * Pinned local-model manifest (slice 6A).
 *
 * A model may only be downloaded/installed when EVERY pin below is set from an
 * official, verified source: an immutable revision, the exact byte size and
 * the SHA-256 of that exact file. Approximate sizes ("~484 MB"), branch URLs
 * ("/resolve/main/…") and guessed hashes are NOT pins and must never be
 * treated as verification.
 *
 * The official values are currently UNSET, so the shipped manifest is
 * `blocked`: nothing may download, install or report "ready" from it. Fill the
 * nulls only with values copied from the official source and re-verified
 * against the downloaded file — never invent them.
 */

export type PinnedModelManifest = {
  id: string;
  labelBn: string;
  labelEn: string;
  /** Bare file name only (no directories), must end in .gguf. */
  fileName: string;
  /** 'blocked' until every pin below is set and verified; never auto-flips. */
  status: 'blocked' | 'pinned';
  /** Download URL for the pinned revision. Null while unset. */
  url: string | null;
  /** Immutable revision (commit hash / release tag), never a branch. Null while unset. */
  revision: string | null;
  /** Exact size in bytes of the pinned file. Null while unset — approximations do not belong here. */
  exactBytes: number | null;
  /** Lower-case hex SHA-256 of the pinned file. Null while unset. */
  sha256: string | null;
  /** Expected GGUF `general.architecture` (e.g. 'qwen3'). Null = not yet pinned. */
  expectedArchitecture: string | null;
  /** Expected GGUF `general.file_type` (llama_ftype, e.g. 15 = Q4_K_M). Null = not yet pinned. */
  expectedFileType: number | null;
  /** Human-readable reason while blocked; null once pinned. */
  blockedReason: string | null;
};

export type ManifestBlocker =
  | 'status-blocked'
  | 'url-unset-or-not-https'
  | 'revision-unset-or-unpinned'
  | 'exact-bytes-unset'
  | 'sha256-unset-or-invalid'
  | 'file-name-unsafe'
  | 'architecture-unset'
  | 'file-type-unset';

const SHA256_HEX = /^[0-9a-f]{64}$/;
/** Branch-like revisions that can move under us; a pin must be immutable. */
const UNPINNED_REVISIONS = new Set(['main', 'master', 'latest', 'head', 'trunk', 'dev', 'develop']);

/** Bare `name.gguf` — no path separators, no traversal, no leading dot. */
export function isSafeModelFileName(fileName: string): boolean {
  return (
    typeof fileName === 'string' &&
    /^[A-Za-z0-9][A-Za-z0-9._-]*\.gguf$/.test(fileName) &&
    !fileName.includes('..')
  );
}

/**
 * Every reason this manifest cannot be used yet. Empty array = fully pinned.
 * This is the single gate: download/install/verify all consult it, and a
 * manifest that merely *claims* `status:'pinned'` with null pins still fails.
 */
export function manifestBlockers(m: PinnedModelManifest): ManifestBlocker[] {
  const blockers: ManifestBlocker[] = [];
  if (m.status !== 'pinned') blockers.push('status-blocked');
  if (!m.url || !/^https:\/\//.test(m.url)) blockers.push('url-unset-or-not-https');
  if (!m.revision || UNPINNED_REVISIONS.has(m.revision.trim().toLowerCase())) {
    blockers.push('revision-unset-or-unpinned');
  }
  if (m.exactBytes === null || !Number.isSafeInteger(m.exactBytes) || m.exactBytes <= 0) {
    blockers.push('exact-bytes-unset');
  }
  if (!m.sha256 || !SHA256_HEX.test(m.sha256)) blockers.push('sha256-unset-or-invalid');
  if (!isSafeModelFileName(m.fileName)) blockers.push('file-name-unsafe');
  if (!m.expectedArchitecture) blockers.push('architecture-unset');
  if (m.expectedFileType === null || !Number.isInteger(m.expectedFileType) || m.expectedFileType < 0) {
    blockers.push('file-type-unset');
  }
  return blockers;
}

export function isPinnedManifest(m: PinnedModelManifest): boolean {
  return manifestBlockers(m).length === 0;
}

/**
 * The shipped manifest. Official pin values are UNSET (null) on purpose:
 * the previous entry carried an approximate byte count as if exact and an
 * unpinned `/main/` URL with no hash, which could never verify anything.
 * Until an owner-verified revision/size/SHA-256 are filled in, the local
 * model stays blocked and the app must say so honestly.
 */
export const ON_DEVICE_MODEL_MANIFEST: PinnedModelManifest = {
  id: 'qwen3-0.6b-q4_k_m',
  labelBn: 'ফোনের ছোট বুদ্ধি (Qwen3 0.6B)',
  labelEn: 'On-phone small brain (Qwen3 0.6B)',
  fileName: 'Qwen3-0.6B.Q4_K_M.gguf',
  status: 'blocked',
  url: null,
  revision: null,
  exactBytes: null,
  sha256: null,
  expectedArchitecture: null,
  expectedFileType: null,
  blockedReason:
    'Official pinned revision, exact byte size and SHA-256 are not set yet; ' +
    'download/install stay blocked until they are verified from the official source.',
};
