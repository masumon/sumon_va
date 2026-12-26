import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { AppText as Text } from '../src/ui/AppText';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { formatBangladeshNumber } from '../src/i18n/date-time';
import { Page } from '../src/va/Page';
import { GlassInput, Pill, Section, useKitColors } from '../src/va/ui/Kit';
import { downloadToPhone, errorText, pcPanel, uploadToPc, type PcFile } from '../src/va/pc';
import { ApprovalCard, OfflineBanner, StateBox, useApprovals, useBn, usePcStatus } from '../src/va/pcKit';

type Dir = { path: string; parent: string; items: PcFile[] };
const nameOf = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
const joinPath = (dir: string, name: string) => `${dir.replace(/[\\/]+$/, '')}\\${name}`;

/**
 * "পিসির ফাইল": browse, search, open on the PC, new folder, send/get files.
 * Deleting and renaming are never done directly: the assistant turns them into an approval card (Recycle Bin, can be undone).
 */
export default function PcFilesScreen() {
  const { t, language } = useBn();
  const { pal } = useKitColors();
  const { showSnackbar } = useAppFeedback();
  const { pc, online } = usePcStatus();
  const approvals = useApprovals('pending', online);
  const [dir, setDir] = useState<Dir | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<string[] | null>(null);
  const [busy, setBusy] = useState('');
  const [picked, setPicked] = useState<PcFile | null>(null);  // the file whose actions are shown
  const [newName, setNewName] = useState('');
  const [folderName, setFolderName] = useState('');
  const [del, setDel] = useState<PcFile | null>(null);
  const n = (v: number) => formatBangladeshNumber(v, language);

  const open = useCallback(async (path = '') => {
    setLoading(true); setError(''); setPicked(null);
    try { setDir(await pcPanel.files(path)); } catch (e) { setError(errorText(e)); } finally { setLoading(false); }
  }, []);
  // Owner 2026-12-22: "pages are empty" — once the PC is on, show its folders straight away instead of a lone button.
  const autoOpened = useRef(false);
  useEffect(() => {
    if (!online || autoOpened.current) return;
    autoOpened.current = true;
    const id = setTimeout(() => { void open(''); }, 0);
    return () => clearTimeout(id);
  }, [online, open]);

  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    if (busy) return;
    setBusy(key);
    try { await fn(); if (ok) showSnackbar(ok, 'success'); } catch (e) { showSnackbar(errorText(e), 'danger'); } finally { setBusy(''); }
  };

  const here = dir && dir.path !== 'DRIVES' ? dir.path : '';
  const search = () => run('search', async () => {
    const r = await pcPanel.searchFiles(q.trim(), here);
    setFound(r.matches ?? []);
  });
  const upload = () => run('up', async () => {
    const pick = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false });
    if (pick.canceled || !pick.assets?.[0]) return;
    const a = pick.assets[0];
    await uploadToPc(here, { uri: a.uri, name: a.name, mimeType: a.mimeType });
    showSnackbar(t('ফাইল পিসিতে পাঠানো হয়েছে', 'File sent to the PC'), 'success');
    await open(here);
  });
  const mkdir = () => run('mkdir', async () => {
    await pcPanel.makeFolder(joinPath(here, folderName.trim()));
    setFolderName('');
    await open(here);
  }, t('নতুন ফোল্ডার তৈরি হয়েছে', 'Folder created'));
  const download = (f: PcFile) => run(`d${f.path}`, async () => {
    if (!(await downloadToPhone(f.path, f.name))) throw new Error('download');
  });
  const openOnPc = (path: string) => run(`o${path}`, () => pcPanel.openFile(path), t('পিসিতে খোলা হয়েছে', 'Opened on the PC'));
  // The app never deletes or renames by itself: it asks the assistant, which makes an approval card.
  const askDelete = (f: PcFile) => run(`x${f.path}`, async () => {
    await pcPanel.ask(`এই ${f.is_dir ? 'ফোল্ডারটা' : 'ফাইলটা'} রিসাইকেল বিনে পাঠাও (delete_to_recycle), শুধু এটাই: "${f.path}"`);
    approvals.reload();
  }, t('মোছার অনুমতি-কার্ড তৈরি হয়েছে, উপরে অনুমতি দিন', 'Approval card created above'));
  const askRename = (f: PcFile) => run(`r${f.path}`, async () => {
    const to = newName.trim();
    await pcPanel.ask(`এই ${f.is_dir ? 'ফোল্ডারের' : 'ফাইলের'} নাম বদলে "${to}" করো (move_or_rename), একই জায়গায়: "${f.path}"`);
    setNewName(''); setPicked(null);
    approvals.reload();
  }, t('নাম বদলের অনুমতি-কার্ড তৈরি হয়েছে, উপরে অনুমতি দিন', 'Approval card created above'));

  const onRow = (f: PcFile) => (f.is_dir ? void open(f.path) : setPicked(picked?.path === f.path ? null : f));
  const items = dir?.items ?? [];

  return (
    <Page title={t('পিসির ফাইল', 'PC files')} subtitle={t('খুঁজুন, খুলুন, আনা-নেওয়া করুন', 'Find, open, send and get files')} scroll={false}>
      <FlatList
        style={{ flex: 1 }}
        data={dir && online && !error && !loading ? items : []}
        keyExtractor={(f) => f.path}
        contentContainerStyle={{ gap: 6, paddingBottom: 24 }}
        ListHeaderComponent={
          <View style={{ gap: 10 }}>
            <OfflineBanner pc={pc} />
            {approvals.items?.length ? (
              <Section tone="gold" icon="shield-check-outline" title={t('আপনার অনুমতির অপেক্ষায়', 'Waiting for you')}>
                {approvals.items.map((a) => (
                  <ApprovalCard key={a.id} item={a} disabled={!online} onChanged={(m, ok) => { showSnackbar(m, ok ? 'success' : 'danger'); approvals.reload(); void open(here); }} />
                ))}
              </Section>
            ) : null}
            <Section tone="ocean" icon="file-search-outline" title={t('ফাইল খুঁজুন', 'Find a file')}>
              <GlassInput value={q} onChangeText={setQ} placeholder={t('ফাইলের নাম লিখুন', 'File name')} accessibilityLabel={t('ফাইল খোঁজা', 'Search files')} />
              <Pill tone="primary" icon="magnify" label={here ? t('এই ফোল্ডারে খুঁজুন', 'Search this folder') : t('ডেস্কটপ, ডাউনলোড, ডকুমেন্টসে খুঁজুন', 'Search Desktop, Downloads, Documents')}
                loading={busy === 'search'} disabled={!online || !q.trim() || !!busy} onPress={() => void search()} />
              {found ? (found.length ? found.map((p) => (
                <View key={p} style={{ gap: 6, paddingVertical: 6 }}>
                  <Text style={{ color: pal.textPrimary }} numberOfLines={2} selectable>📄 {p}</Text>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <Pill flex tone="soft" icon="monitor" label={t('পিসিতে খুলুন', 'Open on PC')} loading={busy === `o${p}`} disabled={!online || !!busy} onPress={() => void openOnPc(p)} />
                    <Pill flex tone="soft" icon="download" label={t('ফোনে আনুন', 'To phone')} loading={busy === `d${p}`} disabled={!online || !!busy}
                      onPress={() => void download({ name: nameOf(p), path: p, is_dir: false, size: 0 })} />
                  </View>
                </View>
              )) : <Text style={{ color: pal.textSecondary }}>{t('কিছু পাওয়া যায়নি।', 'Nothing found.')}</Text>) : null}
            </Section>
            {!dir ? (
              <Pill tone="primary" icon="folder-open-outline" label={t('ফোল্ডার দেখুন', 'Browse folders')} loading={loading} disabled={!online} onPress={() => void open('')} />
            ) : (
              <View style={{ gap: 8 }}>
                <Text style={{ color: pal.textSecondary }} numberOfLines={2}>{dir.path === 'DRIVES' ? t('সব ড্রাইভ', 'All drives') : dir.path}</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Pill flex tone="neutral" icon="arrow-up" label={t('উপরে', 'Up')} disabled={dir.path === 'DRIVES' || loading} onPress={() => void open(dir.parent === 'DRIVES' ? '' : dir.parent)} />
                  <Pill flex tone="primary" icon="upload" label={t('এখানে পাঠান', 'Send here')} disabled={!here || !online || !!busy} loading={busy === 'up'} onPress={() => void upload()} />
                </View>
                {here ? (
                  <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                    <View style={{ flex: 1 }}>
                      <GlassInput value={folderName} onChangeText={setFolderName} placeholder={t('নতুন ফোল্ডারের নাম', 'New folder name')} accessibilityLabel={t('নতুন ফোল্ডার', 'New folder')} />
                    </View>
                    <Pill tone="soft" icon="folder-plus-outline" label={t('তৈরি', 'Create')} loading={busy === 'mkdir'} disabled={!online || !folderName.trim() || !!busy} onPress={() => void mkdir()} />
                  </View>
                ) : null}
              </View>
            )}
            {dir || loading || error ? (
              <StateBox loading={loading} error={error} onRetry={() => void open(here)} empty={!!dir && !items.length} emptyText={t('এই ফোল্ডার খালি।', 'This folder is empty.')} />
            ) : null}
          </View>
        }
        renderItem={({ item: f }) => (
          <View style={{ borderRadius: 12, borderWidth: 1, borderColor: picked?.path === f.path ? pal.textSecondary : pal.glassBorder, backgroundColor: pal.glassDeep }}>
            <Pressable accessibilityRole="button" accessibilityLabel={f.is_dir ? t(`${f.name} ফোল্ডার খুলুন`, `Open ${f.name}`) : t(`${f.name} — কাজ দেখুন`, `${f.name} — actions`)}
              onPress={() => onRow(f)} style={({ pressed }) => ({ minHeight: 48, paddingHorizontal: 12, paddingVertical: 10, flexDirection: 'row', gap: 10, alignItems: 'center', opacity: pressed ? 0.7 : 1 })}>
              <Text style={{ color: pal.textPrimary }}>{f.is_dir ? '📁' : '📄'}</Text>
              <Text style={{ flex: 1, color: pal.textPrimary }} numberOfLines={1}>{f.name}</Text>
              {!f.is_dir ? <Text style={{ color: pal.textSecondary }}>{n(Math.max(1, Math.round(f.size / 1024)))} KB</Text> : null}
            </Pressable>
            {picked?.path === f.path ? (
              <View style={{ gap: 8, padding: 10, paddingTop: 0 }}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  <Pill tone="soft" icon="download" label={t('ফোনে আনুন', 'To phone')} loading={busy === `d${f.path}`} disabled={!online || !!busy} onPress={() => void download(f)} />
                  <Pill tone="soft" icon="monitor" label={t('পিসিতে খুলুন', 'Open on PC')} loading={busy === `o${f.path}`} disabled={!online || !!busy} onPress={() => void openOnPc(f.path)} />
                  <Pill tone="danger" icon="delete-outline" label={t('মুছুন', 'Delete')} loading={busy === `x${f.path}`} disabled={!online || !!busy} onPress={() => setDel(f)} />
                </View>
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <View style={{ flex: 1 }}>
                    <GlassInput value={newName} onChangeText={setNewName} placeholder={t('নতুন নাম', 'New name')} accessibilityLabel={t('নতুন নাম', 'New name')} />
                  </View>
                  <Pill tone="soft" icon="rename-box" label={t('নাম বদল', 'Rename')} loading={busy === `r${f.path}`} disabled={!online || !newName.trim() || !!busy} onPress={() => void askRename(f)} />
                </View>
              </View>
            ) : null}
          </View>
        )}
      />
      <AppConfirmDialog visible={!!del} danger icon="delete-outline"
        title={t('রিসাইকেল বিনে পাঠাবেন?', 'Send to the Recycle Bin?')}
        description={del ? `${del.name}\n${t('সহকারী একটা অনুমতি-কার্ড বানাবে। "অনুমতি দিন" চাপলে তবেই মুছবে, আর পরে "ফেরত আনুন" দিয়ে ফেরানো যাবে।', 'An approval card is made first; it can be brought back later.')}` : ''}
        confirmLabel={t('হ্যাঁ, অনুমতি চাই', 'Yes, ask')} cancelLabel={t('না', 'No')}
        onCancel={() => setDel(null)} onConfirm={() => { const f = del; setDel(null); if (f) void askDelete(f); }} />
    </Page>
  );
}
