import { useMemo, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text, AppTextInput as TextInput } from '../src/ui/AppText';
import { AppBadge, AppButton, AppIconButton } from '../src/ui/AppSurface';
import { AppIcon } from '../src/ui/AppIcon';
import { Card, Chip, EmptyNote, useKit } from '../src/ui/AppKit';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { va, errTone, type OwnerMemoryEntry, type OwnerMemoryKind } from '../src/va/api';
import { OWNER_MEMORY_KINDS, OWNER_MEMORY_KIND_BN, OWNER_MEMORY_KIND_EN, filterOwnerMemory, kindsOf, toggleKind, type OwnerMemoryFilter } from '../src/va/ownerMemory';
import { useLoad } from '../src/va/hooks';
import { Hero, HeroStat } from '../src/va/Hero';
import { Page, Status } from '../src/va/Page';
import { num } from '../src/va/bd';

const KIND_TONE: Record<OwnerMemoryKind, 'primary' | 'success' | 'danger' | 'neutral'> = {
  decision: 'primary', preference: 'success', prohibition: 'danger', fact: 'neutral',
};

/**
 * Muse-মতো Memory / Tracking / Follow-up (2026-12-11): কী শেষ, কী বাকি,
 * কী আটকে আছে — এক নজরে; মালিকের সিদ্ধান্ত/নিষেধ মনে রাখা; সহকারী নিজে
 * যা পারে তা করে নেওয়ার বোতাম। কোনো কাজ নিজে "শেষ" বলে চালানো হয় না।
 */
export default function FollowUpScreen() {
  const { bn, colors } = useKit();
  const { showSnackbar } = useAppFeedback();
  const fu = useLoad(() => va.followUp(), 'follow-up', 20000);
  const mem = useLoad(() => va.ownerMemory(), 'owner-memory', 30000);
  const [kinds, setKinds] = useState<OwnerMemoryKind[]>(['decision']);
  const [text, setText] = useState('');
  const [pinned, setPinned] = useState(false);
  const [editing, setEditing] = useState<OwnerMemoryEntry | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<OwnerMemoryFilter>('all');
  const [busy, setBusy] = useState(false);
  const d = fu.data;

  const reload = () => { void fu.reload(); void mem.reload(); };
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try { await fn(); showSnackbar(ok, 'info'); reload(); }
    catch (e) { showSnackbar(e instanceof Error ? e.message : '', errTone(e)); }
    finally { setBusy(false); }
  };

  const entries = useMemo(() => mem.data?.entries ?? [], [mem.data]);
  const shown = useMemo(() => filterOwnerMemory(entries, query, filter), [entries, query, filter]);
  const kindLabel = (k: OwnerMemoryKind) => (bn ? OWNER_MEMORY_KIND_BN[k] : OWNER_MEMORY_KIND_EN[k]);

  const resetForm = () => { setEditing(null); setText(''); setKinds(['decision']); setPinned(false); };
  const startEdit = (e: OwnerMemoryEntry) => { setEditing(e); setText(e.text); setKinds(kindsOf(e)); setPinned(!!e.pinned); };
  const save = () => void act(async () => {
    await va.ownerMemoryAdd(kinds, text.trim(), editing?.id, pinned);
    resetForm();
  }, editing ? (bn ? 'বদলে দেওয়া হয়েছে' : 'Updated') : (bn ? 'মনে রাখা হয়েছে' : 'Remembered'));
  const confirmRemove = (e: OwnerMemoryEntry) => {
    Alert.alert(
      bn ? 'মুছে ফেলবেন?' : 'Delete this?',
      bn ? `“${e.text}” — সহকারী আর এটি মনে রাখবে না।` : `"${e.text}" will no longer be remembered.`,
      [
        { text: bn ? 'থাক' : 'Keep', style: 'cancel' },
        { text: bn ? 'মুছে ফেলুন' : 'Delete', style: 'destructive',
          onPress: () => void act(async () => { await va.ownerMemoryRemove(e.id); if (editing?.id === e.id) resetForm(); }, bn ? 'মুছে ফেলা হয়েছে' : 'Deleted') },
      ],
    );
  };
  const togglePin = (e: OwnerMemoryEntry) => void act(
    () => va.ownerMemoryPin(e.id, !e.pinned),
    e.pinned ? (bn ? 'গুরুত্বপূর্ণ চিহ্ন তোলা হয়েছে' : 'Star removed') : (bn ? 'গুরুত্বপূর্ণ করা হয়েছে' : 'Marked important'),
  );
  const dateOf = (iso: string) => {
    const dt = new Date(iso);
    return Number.isNaN(dt.getTime()) ? '' : dt.toLocaleDateString(bn ? 'bn-BD' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  };

  return (
    <Page title={bn ? 'মনে রাখা ও বাকি কাজ' : 'Memory & follow-up'} subtitle={bn ? 'কী শেষ, কী বাকি, কী আটকে আছে' : 'Done, pending and blocked'} back={bn ? 'হোম' : 'Home'} onRefresh={reload} refreshing={fu.loading && !!d}>
      <Hero icon="brain" title={bn ? 'সহকারী মনে রাখে' : 'The assistant remembers'} subtitle={bn ? 'আপনি ভুলে গেলেও সহকারী ভুলবে না — বাকি কাজ সময়মতো মনে করিয়ে দেবে।' : 'Even if you forget, the assistant will not.'}>
        {d ? (
          <View style={{ flexDirection: 'row', gap: 12 }}>
            <HeroStat value={`${num(d.percent, bn)}%`} label={bn ? 'কাজ শেষ' : 'Work done'} onPress={() => router.push('/tracking' as never)} />
            <HeroStat value={num(d.pending, bn)} label={bn ? 'বাকি' : 'Pending'} onPress={() => router.push('/tracking' as never)} />
            <HeroStat value={num(d.blocked, bn)} label={bn ? 'আটকে আছে' : 'Blocked'} onPress={() => router.push('/tracking' as never)} />
          </View>
        ) : null}
      </Hero>
      <Status loading={fu.loading && !d} error={fu.error ?? null} onRetry={reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      {d ? (
        <>
          <Card title={bn ? 'আজকের হিসাব' : "Today's account"} onPress={() => router.push('/tracking' as never)}>
            <Text style={{ fontSize: 15, lineHeight: 23, color: colors.textPrimary }}>{d.summary}</Text>
            <Text style={{ fontSize: 14, lineHeight: 22, color: colors.textSecondary, marginTop: 6 }}>
              {d.reminders_on
                ? bn ? `সময়ের মনে করিয়ে দেওয়া চালু আছে (${num(d.reminders_lead_min, bn)} মিনিট আগে)।` : 'Reminders are on.'
                : bn ? 'সময়ের মনে করিয়ে দেওয়া এখন বন্ধ আছে — সেটিংস থেকে চালু করলে নির্ধারিত সময়ে জানাবে।' : 'Reminders are off.'}
            </Text>
          </Card>
          {d.next.length ? (
            <Card title={bn ? 'এরপর যা করতে হবে' : 'What comes next'} onPress={() => router.push('/tasks' as never)}>
              {d.next.map((t) => (
                <Text key={t.id} style={{ fontSize: 15, lineHeight: 23, color: colors.textPrimary, marginBottom: 4 }}>
                  • {t.title}{t.late ? (bn ? ' (দেরি হচ্ছে)' : ' (late)') : ''}
                </Text>
              ))}
            </Card>
          ) : null}
          <AppButton label={bn ? 'সহকারী নিজে যা পারে করে নিক' : 'Let the assistant do what it can'} onPress={() => void act(() => va.followUpAutoDo(), bn ? 'সহকারী নিজে যা পারত করে নিয়েছে' : 'Done')} disabled={busy} />
        </>
      ) : null}
      <Card title={bn ? 'আপনার মনে রাখা কথা' : 'Your remembered notes'} icon="brain">
        <Text style={{ fontSize: 14, lineHeight: 22, color: colors.textSecondary }}>
          {bn ? 'আপনার সিদ্ধান্ত, পছন্দ, নিষেধ আর দরকারি তথ্য — সহকারী নতুন কাজ শুরুর আগে এগুলো দেখে নেবে।' : 'Your decisions, preferences, things never to do, and useful facts — checked before new work.'}
        </Text>
        {mem.data?.summary ? <Text style={{ fontSize: 14, lineHeight: 22, fontWeight: '700', color: colors.textPrimary, marginTop: 6 }}>{mem.data.summary}</Text> : null}
        <Status loading={mem.loading && !mem.data} error={mem.error ?? null} onRetry={() => void mem.reload()} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />

        {entries.length ? (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14, paddingHorizontal: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 14, backgroundColor: colors.surfaceMuted }}>
              <AppIcon name="magnify" size={20} color={colors.textMuted} />
              <TextInput value={query} onChangeText={setQuery} placeholder={bn ? 'মনে রাখা কথা খুঁজুন…' : 'Search remembered words…'}
                accessibilityLabel={bn ? 'মনে রাখা কথা খুঁজুন' : 'Search remembered words'}
                style={{ flex: 1, minHeight: 48, fontSize: 15, color: colors.textPrimary }} />
              {query ? <AppIconButton icon="close" label={bn ? 'খোঁজা মুছুন' : 'Clear search'} onPress={() => setQuery('')} /> : null}
            </View>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
              <Chip label={bn ? `সব (${num(entries.length, bn)})` : `All (${entries.length})`} active={filter === 'all'} onPress={() => setFilter('all')} />
              <Chip icon="star" label={bn ? 'গুরুত্বপূর্ণ' : 'Important'} active={filter === 'pinned'} onPress={() => setFilter('pinned')} />
              {OWNER_MEMORY_KINDS.map((k) => (
                <Chip key={k} label={kindLabel(k)} active={filter === k} onPress={() => setFilter(k)} />
              ))}
            </View>
          </>
        ) : null}

        <View style={{ marginTop: 12, gap: 10 }}>
          {shown.map((e) => (
            <View key={e.id} style={{ borderWidth: 1, borderColor: e.pinned ? colors.warning : colors.border, borderRadius: 16, padding: 14, backgroundColor: colors.surfaceMuted }}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                <View style={{ flex: 1, gap: 8 }}>
                  <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                    {kindsOf(e).map((k) => <AppBadge key={k} label={kindLabel(k)} tone={KIND_TONE[k]} />)}
                    {e.pinned ? <AppBadge label={bn ? 'গুরুত্বপূর্ণ' : 'Important'} tone="warning" /> : null}
                  </View>
                  <Text style={{ fontSize: 16, lineHeight: 24, color: colors.textPrimary }}>{e.text}</Text>
                  {dateOf(e.created_at) ? <Text style={{ fontSize: 12.5, color: colors.textMuted }}>{bn ? 'মনে রাখা হয়েছে' : 'Remembered'} · {dateOf(e.created_at)}</Text> : null}
                </View>
                <Pressable accessibilityRole="button" disabled={busy}
                  accessibilityLabel={e.pinned ? (bn ? 'গুরুত্বপূর্ণ চিহ্ন তুলুন' : 'Remove star') : (bn ? 'গুরুত্বপূর্ণ করুন' : 'Mark important')}
                  accessibilityState={{ selected: !!e.pinned, disabled: busy }}
                  onPress={() => togglePin(e)} hitSlop={8}
                  style={{ width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: e.pinned ? colors.warning : colors.border, backgroundColor: colors.surface, opacity: busy ? 0.5 : 1 }}>
                  <AppIcon name={e.pinned ? 'star' : 'star-outline'} size={24} color={e.pinned ? colors.warning : colors.textMuted} />
                </Pressable>
              </View>
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                <AppButton icon="pencil-outline" variant="secondary" label={bn ? 'সম্পাদনা' : 'Edit'} onPress={() => startEdit(e)} disabled={busy} style={{ flex: 1 }} />
                <AppButton icon="trash-can-outline" variant="danger" label={bn ? 'মুছে ফেলুন' : 'Delete'} onPress={() => confirmRemove(e)} disabled={busy} style={{ flex: 1 }} />
              </View>
            </View>
          ))}
          {entries.length && !shown.length ? (
            <EmptyNote icon="magnify" text={bn ? 'এই খোঁজায় কিছু পাওয়া যায়নি। অন্য কথা লিখে দেখুন, বা “সব” চাপুন।' : 'Nothing matches. Try other words, or tap All.'}
              action={bn ? 'সব দেখান' : 'Show all'} onAction={() => { setQuery(''); setFilter('all'); }} />
          ) : null}
          {!entries.length && !mem.loading ? (
            <EmptyNote icon="brain" text={bn ? 'এখনো কিছু মনে রাখা হয়নি। নিচে লিখে “মনে রাখো” চাপলেই সহকারী মনে রাখবে।' : 'Nothing remembered yet. Write below and tap Remember.'} />
          ) : null}
        </View>

        <View style={{ marginTop: 18, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 16 }}>
          <Text style={{ fontSize: 16, fontWeight: '800', color: colors.textPrimary }}>
            {editing ? (bn ? 'কথাটি বদলান' : 'Change this') : (bn ? 'নতুন কথা মনে রাখুন' : 'Remember something new')}
          </Text>
          <Text style={{ fontSize: 14, fontWeight: '700', color: colors.textPrimary, marginTop: 14, marginBottom: 2 }}>{bn ? 'ধরন বাছুন' : 'Choose the kind'}</Text>
          <Text style={{ fontSize: 13, lineHeight: 19, color: colors.textSecondary, marginBottom: 8 }}>
            {bn ? 'একটি বা একাধিক ধরন বাছতে পারেন — যেগুলো মেলে সবগুলোতে চাপুন।' : 'Pick one or more — tap every kind that fits.'}
          </Text>
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            {OWNER_MEMORY_KINDS.map((k) => (
              <Chip key={k} icon={kinds.includes(k) ? 'check' : undefined} label={kindLabel(k)}
                active={kinds.includes(k)} disabled={busy}
                onPress={() => setKinds((cur) => toggleKind(cur, k))} />
            ))}
          </View>
          <Text style={{ fontSize: 14, fontWeight: '700', color: colors.textPrimary, marginTop: 14, marginBottom: 6 }}>{bn ? 'মনে রাখার কথা' : 'What to remember'}</Text>
          <TextInput value={text} onChangeText={setText} multiline
            placeholder={bn ? 'যেমন: WhatsApp-এর গ্রুপে নিজে থেকে উত্তর দেবে না' : 'e.g. Never auto-reply in WhatsApp groups'}
            accessibilityLabel={bn ? 'মনে রাখার কথা' : 'What to remember'}
            style={{ minHeight: 64, borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: 12, fontSize: 15, lineHeight: 22, color: colors.textPrimary, backgroundColor: colors.surfaceMuted, textAlignVertical: 'top' }} />
          <Pressable accessibilityRole="switch" accessibilityState={{ checked: pinned, disabled: busy }} disabled={busy}
            accessibilityLabel={bn ? 'গুরুত্বপূর্ণ হিসেবে রাখুন' : 'Keep as important'}
            onPress={() => setPinned((v) => !v)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, marginTop: 8, opacity: busy ? 0.5 : 1 }}>
            <AppIcon name={pinned ? 'star' : 'star-outline'} size={26} color={pinned ? colors.warning : colors.textMuted} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: '700', color: colors.textPrimary }}>{bn ? 'গুরুত্বপূর্ণ হিসেবে রাখুন' : 'Keep as important'}</Text>
              <Text style={{ fontSize: 13, color: colors.textSecondary }}>{bn ? 'তালিকার সবার আগে দেখাবে।' : 'Shown first in the list.'}</Text>
            </View>
            <AppIcon name={pinned ? 'toggle-switch' : 'toggle-switch-off-outline'} size={36} color={pinned ? colors.primary : colors.textMuted} />
          </Pressable>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
            {editing ? <AppButton variant="secondary" label={bn ? 'বাতিল' : 'Cancel'} onPress={resetForm} disabled={busy} style={{ flex: 1 }} /> : null}
            <AppButton icon={editing ? 'check' : 'brain'} label={editing ? (bn ? 'বদলে দিন' : 'Save changes') : (bn ? 'মনে রাখো' : 'Remember')}
              onPress={save} loading={busy} disabled={busy || text.trim().length < 3 || !kinds.length} style={{ flex: 2 }} />
          </View>
          {text.trim().length > 0 && text.trim().length < 3 ? (
            <Text style={{ fontSize: 13, color: colors.warning, marginTop: 8 }}>{bn ? 'আরেকটু বিস্তারিত লিখুন, যাতে সহকারী ঠিকমতো বোঝে।' : 'Please write a little more detail.'}</Text>
          ) : null}
        </View>
      </Card>
    </Page>
  );
}
