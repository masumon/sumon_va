/**
 * Verified model install store (slice 6A).
 *
 * Order is the safety property, and it never changes:
 *   1. manifest must be fully pinned (else: blocked, touch nothing),
 *   2. staging file: exact size, then GGUF header, then SHA-256,
 *   3. atomic rename staging -> final (same directory),
 *   4. install record written LAST.
 * Any failure before the rename leaves the previous final file and the
 * previous record exactly as they were. A verified install lands in
 * `shadow`, never `ready` — promotion needs shadow scoring (shadow.ts).
 *
 * All IO is injected: this module imports no filesystem/native code, so it
 * is unit-testable and cannot accidentally pick an unsafe platform API.
 * The injected `rename` MUST be an atomic replace within one directory;
 * if the platform cannot provide that, the adapter must not be wired up.
 */

import { verifyGgufHeader } from './gguf';
import { isSafeModelFileName, manifestBlockers, type PinnedModelManifest } from './manifest';

export type ModelFileStat = { exists: boolean; size: number };

export type ModelFileSystem = {
  stat: (path: string) => Promise<ModelFileStat>;
  /** First `maxBytes` of the file (header check only). */
  readHead: (path: string, maxBytes: number) => Promise<Uint8Array>;
  /** Atomic same-directory replace. Must not delete the destination first. */
  rename: (from: string, to: string) => Promise<void>;
  remove: (path: string) => Promise<void>;
};

/** Streaming SHA-256 of a whole file, lower-case hex. Injected. */
export type ModelHasher = (path: string) => Promise<string>;

export type ModelInstallRecord = {
  modelId: string;
  fileName: string;
  revision: string;
  exactBytes: number;
  sha256: string;
  /** Epoch ms when verification completed. */
  verifiedAt: number;
};

export type ModelRecordStore = {
  read: () => Promise<ModelInstallRecord | null>;
  write: (record: ModelInstallRecord) => Promise<void>;
};

export type ModelStoreDeps = {
  manifest: PinnedModelManifest;
  fs: ModelFileSystem;
  hashFile: ModelHasher;
  records: ModelRecordStore;
  /** Downloaded-but-unverified file, in the SAME directory as finalPath. */
  stagingPath: string;
  /** Installed file; its basename must equal manifest.fileName. */
  finalPath: string;
  now?: () => number;
  /** Header bytes to read for the GGUF check. Default 8 MiB. */
  maxHeaderBytes?: number;
};

export type ModelStoreState = 'blocked' | 'not-downloaded' | 'verifying' | 'corrupt' | 'shadow';

export type InstallResult =
  | { ok: true; state: 'shadow'; record: ModelInstallRecord }
  | {
      ok: false;
      state: 'blocked' | 'corrupt' | 'error';
      code: string;
      reasons: string[];
      /** True when the previous final file + record were left untouched. */
      preservedPrevious: boolean;
    };

export type VerifyInstalledResult =
  | { ok: true; state: 'shadow'; record: ModelInstallRecord }
  | { ok: false; state: 'blocked' | 'not-downloaded' | 'corrupt'; code: string; reasons: string[] };

const DEFAULT_MAX_HEADER_BYTES = 8 * 1024 * 1024;
const SHA256_HEX = /^[0-9a-f]{64}$/;

function dirOf(path: string): string {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return i < 0 ? '' : path.slice(0, i);
}
function baseOf(path: string): string {
  const i = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return i < 0 ? path : path.slice(i + 1);
}

function pathProblems(deps: ModelStoreDeps): string[] {
  const problems: string[] = [];
  if (!isSafeModelFileName(deps.manifest.fileName)) problems.push('file-name-unsafe');
  if (baseOf(deps.finalPath) !== deps.manifest.fileName) problems.push('final-path-name-mismatch');
  if (deps.stagingPath === deps.finalPath) problems.push('staging-equals-final');
  if (dirOf(deps.stagingPath) !== dirOf(deps.finalPath)) problems.push('staging-not-same-directory');
  if (deps.stagingPath.includes('..') || deps.finalPath.includes('..')) problems.push('path-traversal');
  return problems;
}

export class ModelStore {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: ModelStoreDeps) {}

  /** Serialise install/verify so two runs can never interleave a rename. */
  private run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  install(): Promise<InstallResult> {
    return this.run(() => this.installOnce());
  }

  verifyInstalled(): Promise<VerifyInstalledResult> {
    return this.run(() => this.verifyInstalledOnce());
  }

  private async checkFile(
    path: string,
  ): Promise<{ ok: true } | { ok: false; code: string; reasons: string[]; missing?: boolean }> {
    const { manifest, fs, hashFile } = this.deps;
    // Callers guarantee the manifest is pinned, so these are non-null.
    const exactBytes = manifest.exactBytes!;
    const sha256 = manifest.sha256!;

    let stat: ModelFileStat;
    try {
      stat = await fs.stat(path);
    } catch {
      return { ok: false, code: 'stat-failed', reasons: ['stat-failed'] };
    }
    if (!stat.exists) return { ok: false, code: 'file-missing', reasons: ['file-missing'], missing: true };
    if (stat.size !== exactBytes) {
      return { ok: false, code: 'size-mismatch', reasons: [`size-mismatch:${stat.size}!=${exactBytes}`] };
    }

    let head: Uint8Array;
    try {
      head = await fs.readHead(path, this.deps.maxHeaderBytes ?? DEFAULT_MAX_HEADER_BYTES);
    } catch {
      return { ok: false, code: 'read-failed', reasons: ['read-failed'] };
    }
    const gguf = verifyGgufHeader(head, {
      expectedArchitecture: manifest.expectedArchitecture,
      expectedFileType: manifest.expectedFileType,
    });
    if (!gguf.ok) return { ok: false, code: 'gguf-invalid', reasons: gguf.reasons };

    let digest: string;
    try {
      digest = (await hashFile(path)).trim().toLowerCase();
    } catch {
      return { ok: false, code: 'hash-failed', reasons: ['hash-failed'] };
    }
    if (!SHA256_HEX.test(digest)) return { ok: false, code: 'hash-invalid', reasons: ['hash-invalid'] };
    if (digest !== sha256) return { ok: false, code: 'sha256-mismatch', reasons: ['sha256-mismatch'] };
    return { ok: true };
  }

  private async installOnce(): Promise<InstallResult> {
    const { manifest, fs, records, stagingPath, finalPath } = this.deps;

    const blockers = manifestBlockers(manifest);
    if (blockers.length > 0) {
      return { ok: false, state: 'blocked', code: 'manifest-blocked', reasons: blockers, preservedPrevious: true };
    }
    const paths = pathProblems(this.deps);
    if (paths.length > 0) {
      return { ok: false, state: 'blocked', code: 'path-unsafe', reasons: paths, preservedPrevious: true };
    }

    const check = await this.checkFile(stagingPath);
    if (!check.ok) {
      // Best-effort removal of the unverified staging file only. The final
      // file and record are never touched on this path.
      try { await fs.remove(stagingPath); } catch { /* staging left for next attempt */ }
      return { ok: false, state: 'corrupt', code: check.code, reasons: check.reasons, preservedPrevious: true };
    }

    try {
      await fs.rename(stagingPath, finalPath);
    } catch {
      return { ok: false, state: 'error', code: 'rename-failed', reasons: ['rename-failed'], preservedPrevious: true };
    }

    const record: ModelInstallRecord = {
      modelId: manifest.id,
      fileName: manifest.fileName,
      revision: manifest.revision!,
      exactBytes: manifest.exactBytes!,
      sha256: manifest.sha256!,
      verifiedAt: (this.deps.now ?? Date.now)(),
    };
    try {
      await records.write(record); // LAST, after the verified file is in place
    } catch {
      // The verified file is installed but unrecorded: verifyInstalled()
      // will report corrupt until a record matching the manifest exists.
      // Never claim shadow/ready from an unrecorded install.
      return { ok: false, state: 'error', code: 'record-failed', reasons: ['record-failed'], preservedPrevious: false };
    }
    return { ok: true, state: 'shadow', record };
  }

  private async verifyInstalledOnce(): Promise<VerifyInstalledResult> {
    const { manifest, records, finalPath } = this.deps;

    const blockers = manifestBlockers(manifest);
    if (blockers.length > 0) {
      return { ok: false, state: 'blocked', code: 'manifest-blocked', reasons: blockers };
    }
    const paths = pathProblems(this.deps);
    if (paths.length > 0) {
      return { ok: false, state: 'blocked', code: 'path-unsafe', reasons: paths };
    }

    let record: ModelInstallRecord | null;
    try {
      record = await records.read();
    } catch {
      return { ok: false, state: 'corrupt', code: 'record-unreadable', reasons: ['record-unreadable'] };
    }
    if (!record) {
      // A file with no matching record is unverified, however it got there.
      const stat = await this.deps.fs.stat(finalPath).catch(() => ({ exists: false, size: 0 }));
      return stat.exists
        ? { ok: false, state: 'corrupt', code: 'record-missing', reasons: ['record-missing'] }
        : { ok: false, state: 'not-downloaded', code: 'not-downloaded', reasons: ['not-downloaded'] };
    }
    const mismatches: string[] = [];
    if (record.modelId !== manifest.id) mismatches.push('record-model-mismatch');
    if (record.fileName !== manifest.fileName) mismatches.push('record-file-mismatch');
    if (record.revision !== manifest.revision) mismatches.push('record-revision-mismatch');
    if (record.exactBytes !== manifest.exactBytes) mismatches.push('record-size-mismatch');
    if (record.sha256 !== manifest.sha256) mismatches.push('record-sha256-mismatch');
    if (mismatches.length > 0) {
      return { ok: false, state: 'corrupt', code: 'record-mismatch', reasons: mismatches };
    }

    const check = await this.checkFile(finalPath);
    if (!check.ok) {
      return check.missing
        ? { ok: false, state: 'not-downloaded', code: 'not-downloaded', reasons: check.reasons }
        : { ok: false, state: 'corrupt', code: check.code, reasons: check.reasons };
    }
    // Verified ≠ ready. Shadow scoring still has to pass before any use
    // that can reach a person.
    return { ok: true, state: 'shadow', record };
  }
}
