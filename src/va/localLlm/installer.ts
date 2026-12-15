/**
 * ফোনের ছোট AI — নামানো, যাচাই, বসানো আর মোছা (expo-file-system + নেটিভ SHA-256)।
 *
 * ধাপ সবসময় এক: আগে ".part" ফাইলে নামে → modelStore আকার, GGUF মাথা আর SHA-256 মেলায় →
 * মিললে তবেই আসল নামে সরে → সবশেষে রেকর্ড লেখা হয়। একসাথে একটাই মডেল রাখা হয়;
 * নতুনটা বসার পর পুরোনোটা মুছে জায়গা ফেরত দেওয়া হয়।
 */
import { Directory, File, Paths } from 'expo-file-system';
import { hashFileSha256 } from '../../../modules/va-bridge';
import { PREF_ONDEVICE_MODEL_ID, PREF_ONDEVICE_MODEL_RECORD, modelRecordStore, readPref, writeJsonPref, writePref, type PrefDb } from '../localPrefs';
import type { CatalogModel } from './catalog';
import { MODEL_CATALOG } from './catalog';
import { ModelStore, type InstallResult, type ModelFileSystem, type VerifyInstalledResult } from './modelStore';
import { plainPath } from './runtime';

const DIR_NAME = 'models';

function modelDir(): Directory {
  const d = new Directory(Paths.document, DIR_NAME);
  if (!d.exists) d.create({ intermediates: true, idempotent: true });
  return d;
}

export function finalFile(m: CatalogModel): File {
  return new File(modelDir(), m.fileName);
}

export function stagingFile(m: CatalogModel): File {
  return new File(modelDir(), `${m.fileName}.part`);
}

const fsAdapter: ModelFileSystem = {
  stat: async (uri) => {
    const f = new File(uri);
    return { exists: f.exists, size: f.exists ? f.size ?? 0 : 0 };
  },
  readHead: async (uri, maxBytes) => {
    const f = new File(uri);
    const h = f.open();
    try {
      return h.readBytes(Math.min(maxBytes, f.size ?? maxBytes));
    } finally {
      h.close();
    }
  },
  rename: async (from, to) => {
    new File(from).moveSync(new File(to), { overwrite: true });
  },
  remove: async (uri) => {
    const f = new File(uri);
    if (f.exists) f.delete();
  },
};

export function storeFor(db: PrefDb, m: CatalogModel): ModelStore {
  return new ModelStore({
    manifest: m,
    fs: fsAdapter,
    hashFile: (uri) => hashFileSha256(plainPath(uri)),
    records: modelRecordStore(db),
    stagingPath: stagingFile(m).uri,
    finalPath: finalFile(m).uri,
  });
}

export async function selectedModelId(db: PrefDb): Promise<string | null> {
  return readPref(db, PREF_ONDEVICE_MODEL_ID);
}

export async function setSelectedModelId(db: PrefDb, id: string): Promise<void> {
  await writePref(db, PREF_ONDEVICE_MODEL_ID, id);
}

/** যাচাই-পাস মডেলটি (থাকলে) — ফাইল + রেকর্ড দুটোই মিলতে হবে। */
export async function verifiedModel(db: PrefDb): Promise<{ model: CatalogModel; uri: string } | null> {
  const rec = await modelRecordStore(db).read().catch(() => null);
  const m = MODEL_CATALOG.find((x) => x.id === rec?.modelId);
  if (!rec || !m) return null;
  const f = finalFile(m);
  if (!f.exists || (f.size ?? 0) !== m.exactBytes) return null;
  if (rec.sha256 !== m.sha256 || rec.revision !== m.revision || rec.exactBytes !== m.exactBytes) return null;
  return { model: m, uri: f.uri };
}

export type DownloadProgress = { written: number; total: number };

/** নামায় (".part"-এ), তারপর পুরো যাচাই করে বসায়। ব্যর্থ হলে আগের মডেল যেমন ছিল তেমনই থাকে। */
export async function downloadAndInstall(db: PrefDb, m: CatalogModel, onProgress: (p: DownloadProgress) => void): Promise<InstallResult> {
  if (!m.url || m.exactBytes === null) {
    return { ok: false, state: 'blocked', code: 'manifest-blocked', reasons: ['url-unset'], preservedPrevious: true };
  }
  const part = stagingFile(m);
  await File.downloadFileAsync(m.url, part, {
    idempotent: true,
    onProgress: ({ bytesWritten, totalBytes }: { bytesWritten: number; totalBytes: number }) =>
      onProgress({ written: bytesWritten, total: totalBytes > 0 ? totalBytes : m.exactBytes ?? 0 }),
  } as never);
  const res = await storeFor(db, m).install();
  if (res.ok) {
    await setSelectedModelId(db, m.id);
    removeOtherModels(m);
  }
  return res;
}

export async function verify(db: PrefDb, m: CatalogModel): Promise<VerifyInstalledResult> {
  return storeFor(db, m).verifyInstalled();
}

/** বেছে নেওয়া মডেল বাদে বাকি সব মডেল-ফাইল মুছে জায়গা ফেরত দেয়। */
export function removeOtherModels(keep: CatalogModel | null): void {
  try {
    for (const item of modelDir().list()) {
      if (item instanceof File && (!keep || (item.name !== keep.fileName))) {
        try { item.delete(); } catch { /* next */ }
      }
    }
  } catch { /* nothing to clean */ }
}

/** মডেল মুছে ফেলে (ফাইল + রেকর্ড)। */
export async function removeModel(db: PrefDb): Promise<void> {
  removeOtherModels(null);
  await writeJsonPref(db, PREF_ONDEVICE_MODEL_RECORD, null);
}
