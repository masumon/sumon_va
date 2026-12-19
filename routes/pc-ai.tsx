import { useCallback, useRef, useState } from 'react';
import { FlatList, TextInput as RNTextInput, View } from 'react-native';
import { AppText as Text, AppTextInput as TextInput } from '../src/ui/AppText';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { fonts } from '../src/theme';
import { Page } from '../src/va/Page';
import { Choices, GlassInput, Pill, Section, Tag, useKitColors } from '../src/va/ui/Kit';
import { errorText, pcPanel, type AiCatalog, type AiProvider } from '../src/va/pc';
import { OfflineBanner, StateBox, confirmWithFinger, useBn, useFocusPoll, usePcStatus } from '../src/va/pcKit';

/**
 * "🧠 AI ম্যানেজার": which AI the PC assistant uses, in what order. Everything lives on the PC: the list comes from the PC
 * with keys hidden, a new key goes straight to the PC and is wiped from this screen at once. The app never calls an AI itself.
 */
export default function PcAiScreen() {
  const { t } = useBn();
  const { pal } = useKitColors();
  const { showSnackbar } = useAppFeedback();
  const { pc, online } = usePcStatus();
  const [items, setItems] = useState<AiProvider[] | null>(null);
  const [catalog, setCatalog] = useState<AiCatalog>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [results, setResults] = useState<Record<string, string>>({});
  const [drop, setDrop] = useState<AiProvider | null>(null);
  const [adding, setAdding] = useState(false);
  const [prov, setProv] = useState('');
  const [label, setLabel] = useState('');
  const [model, setModel] = useState('');
  const keyRef = useRef('');                 // the key is never kept in screen state
  const keyBox = useRef<RNTextInput>(null);
  const [hasKey, setHasKey] = useState(false);

  const load = useCallback(() => {
    if (!online) return;
    pcPanel.ai().then((r) => { setItems(r.providers ?? []); setCatalog(r.catalog ?? {}); setError(''); }).catch((e) => setError(errorText(e)));
  }, [online]);
  useFocusPoll(load, 0);

  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    if (busy) return;
    setBusy(key);
    try { await fn(); if (ok) showSnackbar(ok, 'success'); load(); } catch (e) { showSnackbar(errorText(e), 'danger'); } finally { setBusy(''); }
  };
  const test = (p: AiProvider) => run(`test${p.id}`, async () => {
    const r = await pcPanel.aiAction('test', p.id);
    setResults((m) => ({ ...m, [p.id]: `${r.reply ?? ''}${r.ms ? ` (${Math.round(r.ms)} ms)` : ''}` }));
  });
  const primary = (p: AiProvider) => run(`pri${p.id}`, () => pcPanel.aiAction('make_primary', p.id), t(`${p.label} এখন প্রধান`, `${p.label} is now first`));
  const toggle = (p: AiProvider) => run(`tog${p.id}`, () => pcPanel.aiAction('toggle', p.id), p.enabled ? t('বন্ধ করা হলো', 'Turned off') : t('চালু করা হলো', 'Turned on'));
  const remove = async (p: AiProvider) => {
    if (!(await confirmWithFinger(t('AI মুছতে আঙুল দিন', 'Confirm to remove'), t('বাতিল', 'Cancel')))) return;
    await run(`del${p.id}`, () => pcPanel.aiAction('delete', p.id), t('মুছে ফেলা হয়েছে', 'Removed'));
  };
  const wipeKey = () => { keyRef.current = ''; keyBox.current?.clear(); setHasKey(false); };
  const add = () => run('add', async () => {
    const key = keyRef.current.trim();
    wipeKey();  // gone from the screen before the request even leaves
    await pcPanel.aiAdd({ provider: prov, key, ...(label.trim() ? { label: label.trim() } : {}), ...(model.trim() ? { model: model.trim() } : {}) });
    setAdding(false); setLabel(''); setModel('');
  }, t('নতুন AI যোগ হয়েছে। "পরীক্ষা" চেপে দেখে নিন।', 'Added. Tap "Test" to check it.'));

  const provs = Object.keys(catalog);

  return (
    <Page title={t('AI ম্যানেজার', 'AI manager')} subtitle={t('পিসির সহকারী কোন AI ব্যবহার করবে', 'Which AI the PC assistant uses')} scroll={false}>
      <FlatList
        style={{ flex: 1 }}
        data={online && !error ? items ?? [] : []}
        keyExtractor={(p) => p.id}
        contentContainerStyle={{ gap: 10, paddingBottom: 24 }}
        ListHeaderComponent={
          <View style={{ gap: 10 }}>
            <OfflineBanner pc={pc} />
            <Text style={{ color: pal.textSecondary, lineHeight: 20 }}>
              {t('উপরেরটা প্রধান। সেটা কাজ না করলে সহকারী নিজে পরেরটায় যায়। চাবি থাকে শুধু আপনার পিসিতে।', 'The first is used; if it fails the next one is tried. Keys stay on your PC only.')}
            </Text>
            <StateBox loading={online && items === null && !error} error={online ? error : ''} onRetry={load}
              empty={!online || !items?.length}
              emptyText={online ? t('কোনো AI যোগ করা নেই। নিচে থেকে যোগ করুন।', 'No AI added yet. Add one below.') : t('পিসি চালু হলে তালিকা দেখা যাবে।', 'Shows when the PC is on.')} />
          </View>
        }
        renderItem={({ item: p }) => (
          <View style={{ gap: 8, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: p.is_primary ? 'rgba(52,211,153,0.5)' : pal.glassBorder, backgroundColor: pal.glassDeep, opacity: p.enabled ? 1 : 0.65 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ color: pal.textPrimary }}>{p.label || p.provider}</Text>
                <Text style={{ color: pal.textSecondary }} numberOfLines={1}>{p.model} · {p.key_hint}</Text>
              </View>
              {p.is_primary ? <Tag tone="emerald" label={t('প্রধান', 'First')} /> : null}
              {!p.enabled ? <Tag tone="ocean" label={t('বন্ধ', 'Off')} /> : null}
            </View>
            {results[p.id] ? <Text style={{ color: pal.textPrimary }}>{results[p.id]}</Text> : null}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Pill tone="soft" icon="flask-outline" label={t('পরীক্ষা', 'Test')} loading={busy === `test${p.id}`} disabled={!!busy} onPress={() => void test(p)} />
              {!p.is_primary ? <Pill tone="soft" icon="arrow-up-bold-outline" label={t('প্রধান করুন', 'Make first')} loading={busy === `pri${p.id}`} disabled={!!busy} onPress={() => void primary(p)} /> : null}
              <Pill tone="neutral" icon={p.enabled ? 'pause' : 'play'} label={p.enabled ? t('বন্ধ', 'Turn off') : t('চালু', 'Turn on')} loading={busy === `tog${p.id}`} disabled={!!busy} onPress={() => void toggle(p)} />
              <Pill tone="danger" icon="delete-outline" label={t('মুছুন', 'Remove')} loading={busy === `del${p.id}`} disabled={!!busy} onPress={() => setDrop(p)} />
            </View>
          </View>
        )}
        ListFooterComponent={online ? (
          <Section tone="emerald" icon="plus-circle-outline" title={t('নতুন AI যোগ করুন', 'Add an AI')} fold={adding ? 'open' : true}>
            <Text style={{ color: pal.textSecondary }}>{t('কোন প্রতিষ্ঠানের AI?', 'Which provider?')}</Text>
            <Choices value={prov} onChange={(v) => { setProv(v); setAdding(true); }} options={provs} labelOf={(o) => catalog[o]?.label ?? o} scroll />
            <GlassInput value={label} onChangeText={setLabel} placeholder={t('নাম (না দিলেও চলবে)', 'Name (optional)')} accessibilityLabel={t('নাম', 'Name')} />
            <GlassInput value={model} onChangeText={setModel} placeholder={prov && catalog[prov] ? `${t('মডেল', 'Model')}: ${catalog[prov].model}` : t('মডেল (না দিলেও চলবে)', 'Model (optional)')} accessibilityLabel={t('মডেল', 'Model')} />
            <TextInput
              ref={keyBox}
              secureTextEntry
              autoCorrect={false}
              autoCapitalize="none"
              importantForAutofill="no"
              onChangeText={(v) => { keyRef.current = v; setHasKey(!!v.trim()); }}
              placeholder={t('API চাবি (শুধু পিসিতে যাবে)', 'API key (goes to the PC only)')}
              placeholderTextColor={pal.textMuted}
              accessibilityLabel={t('API চাবি', 'API key')}
              style={{ minHeight: 48, borderRadius: 12, borderWidth: 1, borderColor: pal.glassBorder, backgroundColor: pal.glassDeep, color: pal.textPrimary, paddingHorizontal: 12, fontFamily: fonts.medium }}
            />
            <Pill tone="primary" icon="plus" label={t('যোগ করুন', 'Add')} loading={busy === 'add'} disabled={!prov || (!hasKey && prov !== 'local') || !!busy} onPress={() => void add()} />
          </Section>
        ) : null}
      />
      <AppConfirmDialog visible={!!drop} danger icon="delete-outline"
        title={t('এই AI মুছবেন?', 'Remove this AI?')} description={drop ? `${drop.label || drop.provider} (${drop.model})` : ''}
        confirmLabel={t('হ্যাঁ, মুছুন', 'Yes, remove')} cancelLabel={t('না', 'No')}
        onCancel={() => setDrop(null)} onConfirm={() => { const p = drop; setDrop(null); if (p) void remove(p); }} />
    </Page>
  );
}
