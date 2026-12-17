import { useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { AppText as Text, AppTextInput as TextInput } from '../src/ui/AppText';
import { AppBadge } from '../src/ui/AppSurface';
import { AppIcon } from '../src/ui/AppIcon';
import { useKit } from '../src/ui/AppKit';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { NocturneSwitch } from '../src/ui/nocturne/NocturnePrimitives';
import { Choices, GlassInput, Pill, RoundIcon, Section, useKitColors } from '../src/va/ui/Kit';
import { fonts } from '../src/theme';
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
  const { bn } = useKit();
  const k = useKitColors();
  const [removing, setRemoving] = useState<OwnerMemoryEntry | null>(null);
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
      <AppConfirmDialog
        visible={!!removing}
        danger
        icon="trash-can-outline"
        title={bn ? 'মুছে ফেলবেন?' : 'Delete this?'}
        description={removing ? (bn ? `“${removing.text}” — সহকারী আর এটি মনে রাখবে না।` : `"${removing.text}" will no longer be remembered.`) : ''}
        confirmLabel={bn ? 'মুছে ফেলুন' : 'Delete'}
        cancelLabel={bn ? 'থাক' : 'Keep'}
        onCancel={() => setRemoving(null)}
        onConfirm={() => { const e = removing; setRemoving(null); if (e) void act(async () => { await va.ownerMemoryRemove(e.id); if (editing?.id === e.id) resetForm(); }, bn ? 'মুছে ফেলা হয়েছে' : 'Deleted'); }}
      />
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
          <Section icon="calendar-check-outline" title={bn ? 'আজকের হিসাব' : "Today's account"}>
            <Text style={{ fontSize: 14.5, lineHeight: 22, fontFamily: fonts.medium, color: k.pal.textPrimary }}>{d.summary}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
              <AppIcon name={d.reminders_on ? 'bell-ring-outline' : 'bell-off-outline'} size={16} color={d.reminders_on ? k.accent : k.pal.textMuted} />
              <Text style={{ flex: 1, fontSize: 12.5, lineHeight: 19, fontFamily: fonts.medium, color: k.pal.textSecondary }}>
                {d.reminders_on
                  ? bn ? `সময়ের আগে মনে করিয়ে দেওয়া চালু (${num(d.reminders_lead_min, bn)} মিনিট আগে)` : 'Reminders are on.'
                  : bn ? 'মনে করিয়ে দেওয়া বন্ধ — সেটিংস থেকে চালু করুন' : 'Reminders are off.'}
              </Text>
            </View>
          </Section>
          {d.next.length ? (
            <Section fold icon="arrow-right-circle-outline" title={bn ? 'এরপর যা করতে হবে' : 'What comes next'}>
              {d.next.map((t) => (
                <Pressable key={t.id} accessibilityRole="button" onPress={() => router.push('/tasks' as never)} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 40 }, pressed && { opacity: 0.75 }]}>
                  <AppIcon name={t.late ? 'clock-alert-outline' : 'checkbox-blank-circle-outline'} size={18} color={t.late ? k.danger : k.accent} />
                  <Text style={{ flex: 1, fontSize: 14, lineHeight: 21, fontFamily: fonts.medium, color: k.pal.textPrimary }}>{t.title}{t.late ? (bn ? ' · দেরি হচ্ছে' : ' · late') : ''}</Text>
                </Pressable>
              ))}
            </Section>
          ) : null}
          <Pill tone="primary" icon="auto-fix" label={bn ? 'সহকারী নিজে যা পারে করে নিক' : 'Let the assistant do what it can'} onPress={() => void act(() => va.followUpAutoDo(), bn ? 'সহকারী নিজে যা পারত করে নিয়েছে' : 'Done')} disabled={busy} />
        </>
      ) : null}

      <Section fold icon="brain" title={bn ? 'আপনার মনে রাখা কথা' : 'Your remembered notes'} hint={bn ? 'আপনার সিদ্ধান্ত, পছন্দ, নিষেধ আর দরকারি তথ্য — সহকারী নতুন কাজ শুরুর আগে দেখে নেয়।' : 'Your decisions, preferences, things never to do, and useful facts — checked before new work.'}>
        {mem.data?.summary ? <Text style={{ fontSize: 13.5, lineHeight: 21, fontFamily: fonts.bold, color: k.pal.textPrimary }}>{mem.data.summary}</Text> : null}
        <Status loading={mem.loading && !mem.data} error={mem.error ?? null} onRetry={() => void mem.reload()} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
        {entries.length ? (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, minHeight: 46, borderWidth: 1, borderColor: k.pal.glassBorder, borderRadius: 14, backgroundColor: k.pal.glassDeep }}>
              <AppIcon name="magnify" size={18} color={k.pal.textMuted} />
              <TextInput value={query} onChangeText={setQuery} placeholder={bn ? 'মনে রাখা কথা খুঁজুন…' : 'Search remembered words…'} placeholderTextColor={k.pal.textMuted}
                accessibilityLabel={bn ? 'মনে রাখা কথা খুঁজুন' : 'Search remembered words'}
                style={{ flex: 1, minWidth: 0, fontSize: 14, fontFamily: fonts.medium, color: k.pal.textPrimary, paddingVertical: 8 }} />
              {query ? <RoundIcon icon="close" size={36} accessibilityLabel={bn ? 'খোঁজা মুছুন' : 'Clear search'} onPress={() => setQuery('')} /> : null}
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <Choices<OwnerMemoryFilter>
                scroll
                options={['all', 'pinned', ...OWNER_MEMORY_KINDS] as OwnerMemoryFilter[]}
                value={filter}
                labelOf={(f) => (f === 'all' ? (bn ? `সব (${num(entries.length, bn)})` : `All (${entries.length})`) : f === 'pinned' ? (bn ? '★ গুরুত্বপূর্ণ' : '★ Important') : kindLabel(f as OwnerMemoryKind))}
                onChange={setFilter}
              />
            </ScrollView>
          </>
        ) : null}

        <View style={{ gap: 8 }}>
          {shown.map((e) => (
            <View key={e.id} style={{ borderWidth: 1, borderColor: e.pinned ? k.ctx.gold.border : k.pal.glassBorder, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 11, backgroundColor: e.pinned ? k.ctx.gold.soft : k.soft, gap: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                <View style={{ flex: 1, gap: 6 }}>
                  <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                    {kindsOf(e).map((kd) => <AppBadge key={kd} label={kindLabel(kd)} tone={KIND_TONE[kd]} />)}
                  </View>
                  <Text style={{ fontSize: 15, lineHeight: 23, fontFamily: fonts.medium, color: k.pal.textPrimary }}>{e.text}</Text>
                  {dateOf(e.created_at) ? <Text style={{ fontSize: 11.5, lineHeight: 16, fontFamily: fonts.medium, color: k.pal.textMuted }}>{dateOf(e.created_at)}</Text> : null}
                </View>
                <View style={{ gap: 4 }}>
                  <RoundIcon icon={e.pinned ? 'star' : 'star-outline'} tone={e.pinned ? 'soft' : 'plain'} size={40} disabled={busy}
                    accessibilityLabel={e.pinned ? (bn ? 'গুরুত্বপূর্ণ চিহ্ন তুলুন' : 'Remove star') : (bn ? 'গুরুত্বপূর্ণ করুন' : 'Mark important')} onPress={() => togglePin(e)} />
                  <RoundIcon icon="pencil-outline" size={40} disabled={busy} accessibilityLabel={bn ? 'বদলান' : 'Edit'} onPress={() => startEdit(e)} />
                  <RoundIcon icon="trash-can-outline" tone="danger" size={40} disabled={busy} accessibilityLabel={bn ? 'মুছে ফেলুন' : 'Delete'} onPress={() => setRemoving(e)} />
                </View>
              </View>
            </View>
          ))}
          {entries.length && !shown.length ? (
            <View style={{ gap: 8, alignItems: 'flex-start' }}>
              <Text style={{ fontSize: 13, lineHeight: 19, fontFamily: fonts.medium, color: k.pal.textMuted }}>{bn ? 'এই খোঁজায় কিছু পাওয়া যায়নি।' : 'Nothing matches.'}</Text>
              <Pill tone="soft" icon="format-list-bulleted" label={bn ? 'সব দেখান' : 'Show all'} onPress={() => { setQuery(''); setFilter('all'); }} />
            </View>
          ) : null}
          {!entries.length && !mem.loading ? (
            <Text style={{ fontSize: 13, lineHeight: 19, fontFamily: fonts.medium, color: k.pal.textMuted }}>{bn ? 'এখনো কিছু মনে রাখা হয়নি। নিচে লিখে “মনে রাখো” চাপুন।' : 'Nothing remembered yet. Write below and tap Remember.'}</Text>
          ) : null}
        </View>
      </Section>

      <Section fold icon={editing ? 'pencil-outline' : 'plus-circle-outline'} title={editing ? (bn ? 'কথাটি বদলান' : 'Change this') : (bn ? 'নতুন কথা মনে রাখুন' : 'Remember something new')} hint={bn ? 'ধরন বাছুন — একাধিকও বাছা যায়।' : 'Pick one or more kinds.'}>
        <Choices<OwnerMemoryKind>
          multi
          options={OWNER_MEMORY_KINDS}
          value={kinds}
          labelOf={kindLabel}
          onChange={(kd) => { if (!busy) setKinds((cur) => toggleKind(cur, kd)); }}
        />
        <GlassInput value={text} onChangeText={setText} multiline
          placeholder={bn ? 'যেমন: WhatsApp-এর গ্রুপে নিজে থেকে উত্তর দেবে না' : 'e.g. Never auto-reply in WhatsApp groups'}
          accessibilityLabel={bn ? 'মনে রাখার কথা' : 'What to remember'} />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 46 }}>
          <AppIcon name={pinned ? 'star' : 'star-outline'} size={22} color={pinned ? k.gold : k.pal.textMuted} />
          <Text style={{ flex: 1, fontSize: 14, lineHeight: 20, fontFamily: fonts.semibold, color: k.pal.textPrimary }}>{bn ? 'গুরুত্বপূর্ণ — তালিকার সবার আগে' : 'Important — shown first'}</Text>
          <NocturneSwitch value={pinned} onChange={setPinned} disabled={busy} accessibilityLabel={bn ? 'গুরুত্বপূর্ণ হিসেবে রাখুন' : 'Keep as important'} />
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {editing ? <Pill flex label={bn ? 'বাতিল' : 'Cancel'} onPress={resetForm} disabled={busy} /> : null}
          <Pill flex tone="primary" icon={editing ? 'check' : 'brain'} label={editing ? (bn ? 'বদলে দিন' : 'Save changes') : (bn ? 'মনে রাখো' : 'Remember')}
            onPress={save} loading={busy} disabled={busy || text.trim().length < 3 || !kinds.length} />
        </View>
        {text.trim().length > 0 && text.trim().length < 3 ? (
          <Text style={{ fontSize: 12.5, lineHeight: 18, fontFamily: fonts.medium, color: k.gold }}>{bn ? 'আরেকটু বিস্তারিত লিখুন, যাতে সহকারী ঠিকমতো বোঝে।' : 'Please write a little more detail.'}</Text>
        ) : null}
      </Section>
    </Page>
  );
}
