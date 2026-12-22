/**
 * SUMONIX AI — কন্টাক্ট ও সম্পর্ক (1:1 with renderContacts() in docs/new impliment/sumonix-ai-app-final.html).
 *  - No id: the HTML list — ocean "সম্বোধন ও সম্পর্ক যাচাই নীতি" card, then one glass card per real person
 *    (যাচাইকৃত = a relation the owner set / family; অযাচাইকৃত otherwise), relation, how the assistant talks,
 *    control mode and context badge. The owner's own details ("আমার তথ্য", menu) stay at the bottom.
 *  - With id: the same person page as before (identity, notes, learned facts, how to talk + save, forget),
 *    only the look is new. Nothing was dropped.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { fonts } from '../src/theme';
import {
  ChipScroll, ContextBadge, GlassCard, NocturneAvatar, NocturneButton, NocturneSwitch, useNocturnePalette,
} from '../src/ui/nocturne/NocturnePrimitives';
import { AppIcon } from '../src/ui/AppIcon';
import { NocturneIcon } from '../src/ui/nocturne/NocturneIcons';
import type { NocturneContext } from '../src/theme/nocturne';
import { va, errTone, type Contact, type View as ListView } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
import { CHANNEL, categoryMeta, displayName, initialOf } from '../src/va/labels';
import { bd } from '../src/va/bd';
import { callDirect } from '../modules/va-bridge';
import { HelperLinks } from '../src/va/ui/HelperLinks';
import {
  LANG_BN, LEARNED_BN, LENGTH_BN, PROFILE_LABELS, SENSITIVE_TOPIC_OPTIONS, TIMING_BN, TONE_BN,
  profileFromContact, profilePatchBody,
  type PersonProfile, type ProfileLang, type ProfileTone, type ReplyLength, type ReplyTiming,
} from '../src/va/profileCard';

/** Same context colours as the inbox card (HTML: abo=gold, family=ocean, risk=danger, else emerald). */
function ctxOf(c: Contact, bn: boolean): { tone: NocturneContext; label: string } {
  if (c.is_blocked || c.category === 'spam') return { tone: 'danger', label: bn ? 'ঝুঁকি' : 'RISK' };
  if (c.is_family || c.category === 'family' || c.category === 'relative') return { tone: 'ocean', label: bn ? 'পরিবার' : 'FAMILY' };
  if (c.category === 'business' || c.category === 'partner' || c.category === 'office') return { tone: 'gold', label: 'ABO' };
  return { tone: 'emerald', label: bn ? 'ব্যক্তিগত' : 'PERSONAL' };
}

function modeOf(c: Contact, bn: boolean): string {
  if (c.state === 'owner') return bn ? 'মালিক হাতে' : 'Owner';
  if (c.mode === 'auto') return bn ? 'স্বয়ংক্রিয়' : 'Auto';
  if (c.mode === 'draft') return bn ? 'খসড়া অনুমোদন' : 'Draft approval';
  if (c.mode === 'notify' || c.mode === 'telegram') return bn ? 'শুধু জানান' : 'Notify only';
  return bn ? 'নিয়ম অনুযায়ী' : 'By rules';
}

/** Verified only from facts the owner gave (a relation he set, or marked family) — never guessed from age or name. */
const isVerified = (c: Contact) => !!(c.relation || '').trim() || !!c.is_family;

export default function ProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { bn } = useNocturnePalette();
  const cid = typeof id === 'string' ? id : '';
  const detail = useLoad(() => (cid ? va.contact(cid) : Promise.reject(new Error(bn ? 'এই ব্যক্তিকে পাওয়া যায়নি। আবার চেষ্টা করুন।' : 'This person could not be found. Please try again.'))), `contact:${cid}`, 30000, { enabled: !!cid });
  const c = detail.data?.contact;

  if (!cid) {
    return (
      <Page title={bn ? 'কন্টাক্ট ও সম্পর্ক' : 'Contacts & relations'} subtitle={bn ? 'কে কে, কী সম্পর্ক, কীভাবে কথা হবে' : 'Who, what relation, how to talk'} back={bn ? 'হোম' : 'Home'}>
        <ContactsList />
        <OwnerProfile />
        <HelperLinks group="people" here="/profile" />
      </Page>
    );
  }

  return (
    <Page title={bn ? 'ব্যক্তির তথ্য' : 'Person details'} subtitle={bn ? 'পরিচয়, নোট ও কথা বলার ধরন' : 'About, notes and how to talk'} back={bn ? 'চ্যাট' : 'Chat'} onRefresh={detail.reload} refreshing={detail.loading && !!detail.data}>
      <Status loading={detail.loading && !detail.data} error={detail.data ? null : detail.error} onRetry={detail.reload} retryLabel={bn ? 'আবার চেষ্টা করুন' : 'Try again'} />
      {c ? <ProfileBody key={c.id} contact={c} onSaved={detail.reload} /> : null}
    </Page>
  );
}

const FILTERS: { key: ListView; bn: string; en: string }[] = [
  { key: 'all', bn: 'সব', en: 'All' },
  { key: 'family', bn: 'পরিবার', en: 'Family' },
  { key: 'business', bn: 'ABO ব্যবসা', en: 'ABO business' },
  { key: 'vip', bn: 'বিশেষ', en: 'VIP' },
  { key: 'personal', bn: 'ব্যক্তিগত', en: 'Personal' },
  { key: 'spam', bn: 'ঝুঁকি', en: 'Risk' },
];

/** HTML renderContacts(): policy card + one card per person (real contacts, paged). */
function ContactsList() {
  const { bn, pal, ctx } = useNocturnePalette();
  const [view, setView] = useState<ListView>('all');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const list = useLoad(() => va.contacts(view, query, page), `contacts-rel:${view}:${query}:${page}`, 60000);
  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;

  return (
    <View style={{ gap: 10 }}>
      <GlassCard tone="ocean">
        <Text style={[s.cardTitle, { color: '#7DD3FC' }]}>{bn ? 'কাকে কী বলে ডাকবে' : 'How each person is called'}</Text>
        <Text style={[s.body, { color: pal.textSecondary, marginTop: 2 }]}>
          {bn ? 'শুধু যাচাইকৃত তথ্য থেকে সম্পর্ক নির্ধারণ হবে; বয়স দেখে কখনোই আত্মীয়তা অনুমান করা হবে না।' : 'Relations come only from what you set; kinship is never guessed from age or name.'}
        </Text>
      </GlassCard>

      <TextInput
        value={q}
        onChangeText={setQ}
        onSubmitEditing={() => { setPage(1); setQuery(q.trim()); }}
        returnKeyType="search"
        placeholder={bn ? 'নাম বা নম্বর খুঁজুন' : 'Search name or number'}
        placeholderTextColor={pal.textMuted}
        style={[s.input, { color: pal.textPrimary, borderColor: pal.glassBorder, backgroundColor: pal.glassDeep }]}
      />
      <ChipScroll items={FILTERS.map((f) => ({ key: f.key, label: bn ? f.bn : f.en }))} value={view} onChange={(k) => { setPage(1); setView(k); }} />
      <Text style={[s.meta, { color: pal.textSecondary }]}>{bn ? `মোট ${bd(total)} জন` : `${total} people`}</Text>

      <Status loading={list.loading && !list.data} error={list.data ? null : list.error} onRetry={list.reload} retryLabel={bn ? 'আবার চেষ্টা করুন' : 'Try again'} />
      {list.data && items.length === 0 ? (
        <GlassCard><Text style={[s.body, { color: pal.textSecondary }]}>{bn ? 'এখানে কেউ নেই।' : 'Nobody here.'}</Text></GlassCard>
      ) : null}

      {items.map((c) => {
        const name = displayName(c);
        const ok = isVerified(c);
        const cx = ctxOf(c, bn);
        const prof = profileFromContact(c);
        const group = categoryMeta(c.category) ? (bn ? categoryMeta(c.category)!.bn : categoryMeta(c.category)!.en) : '';
        const lang = prof.lang !== 'auto' ? LANG_BN[prof.lang] : (c.lang_learned ? LEARNED_BN[c.lang_learned] : '');
        // #62: the owner's own shop number — the assistant never answers it
        const own = !!(c.profile as { own_number?: boolean } | null | undefined)?.own_number;
        const style = own
          ? (bn ? 'নিজের দোকানের নম্বর — সহকারী উত্তর দেয় না' : 'Your own shop number — the assistant never replies')
          : [TONE_BN[prof.tone], lang, prof.address && prof.address.trim() !== 'তুই' ? `“${prof.address}” বলে ডাকবে` : ''].filter(Boolean).join(' • ');
        return (
          <GlassCard key={c.id} onPress={() => router.push({ pathname: '/profile', params: { id: c.id } } as never)} accessibilityLabel={name}>
            <View style={[s.row, { marginBottom: 4 }]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
                <NocturneAvatar initials={initialOf(name)} size={32} />
                <Text style={[s.name, { color: pal.textPrimary }]} numberOfLines={1}>{name}</Text>
              </View>
              <ContextBadge tone={ok ? 'emerald' : 'danger'} label={ok ? (bn ? 'যাচাইকৃত' : 'Verified') : (bn ? 'অযাচাইকৃত' : 'Unverified')} />
            </View>
            <Text style={[s.body, { color: pal.textSecondary }]}>
              {bn ? 'সম্পর্ক: ' : 'Relation: '}
              <Text style={{ fontFamily: fonts.bold, color: pal.textPrimary }}>{c.relation || (bn ? 'ঠিক করা হয়নি' : 'Not set')}</Text>
              {group ? ` • ${group}` : ''}{c.ago ? ` • ${c.ago}` : ''}
            </Text>
            <Text style={[s.body, { color: ctx.emerald.hi, marginTop: 4, marginBottom: 6 }]}>{bn ? 'আচরণ: ' : 'Style: '}{style}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              <ContextBadge tone="muted" label={`${bn ? 'ধরন' : 'Mode'}: ${modeOf(c, bn)}`} />
              <ContextBadge tone={cx.tone} label={cx.label} />
              {c.is_vip ? <ContextBadge tone="gold" label={bn ? 'বিশেষ' : 'VIP'} /> : null}
            </View>
          </GlassCard>
        );
      })}

      {items.length > 0 ? (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {page > 1 ? <NocturneButton variant="secondary" size="sm" label={bn ? 'আগের পাতা' : 'Previous'} onPress={() => setPage(page - 1)} style={{ flex: 1 }} /> : null}
          {page * Math.max(items.length, 1) < total ? <NocturneButton variant="secondary" size="sm" label={bn ? 'পরের পাতা' : 'Next'} onPress={() => setPage(page + 1)} style={{ flex: 1 }} /> : null}
        </View>
      ) : null}
    </View>
  );
}

/** The owner's own saved names (assistant name, owner name, reply wording) — read-only here; edited in Rules. */
function OwnerProfile() {
  const { bn } = useNocturnePalette();
  const cfg = useLoad(() => va.assistantConfig(), 'assistant-config-owner');
  const c = cfg.data?.config;
  const notSet = bn ? 'ঠিক করা হয়নি' : 'Not set';
  return (
    <View style={{ marginTop: 14 }}>
      <Status loading={cfg.loading && !cfg.data} error={cfg.data ? null : cfg.error} onRetry={cfg.reload} retryLabel={bn ? 'আবার চেষ্টা করুন' : 'Try again'} />
      {c ? (
        <Section fold tone="emerald" title={bn ? 'আমার তথ্য' : 'My details'}>
          <Rows rows={[
            [bn ? 'আপনার নাম' : 'Your name', c.owner_name || notSet],
            [bn ? 'সহকারীর নাম' : 'Assistant name', c.assistant_name || notSet],
            [bn ? '“কখন উত্তর পাবেন” বলার ধরন' : 'Reply-time wording', c.reply_by || notSet],
          ]} />
          <NocturneButton variant="secondary" size="sm" label={bn ? 'নাম ও কথা বদলান' : 'Change names and wording'} onPress={() => router.push('/rules' as never)} style={{ marginTop: 10 }} />
        </Section>
      ) : null}
    </View>
  );
}

function Rows({ rows }: { rows: [string, string][] }) {
  const { pal } = useNocturnePalette();
  return (
    <>
      {rows.map(([k, v], i) => (
        <View key={k} style={[s.kv, { borderBottomWidth: i < rows.length - 1 ? 1 : 0, borderBottomColor: pal.glassBorder }]}>
          <Text style={[s.body, { color: pal.textSecondary }]}>{k}</Text>
          <Text selectable style={[s.kvVal, { color: pal.textPrimary }]}>{v}</Text>
        </View>
      ))}
    </>
  );
}

function Section({ title, hint, children, tone, fold }: { title: string; hint?: string; children: React.ReactNode; tone?: NocturneContext; fold?: boolean | 'open' }) {
  const { pal } = useNocturnePalette();
  const [open, setOpen] = useState(fold !== true);
  const folds = !!fold;
  const head = (
    <View style={s.row}>
      <Text style={[s.cardTitle, { color: pal.textPrimary, flex: 1 }]}>{title}</Text>
      {folds ? <AppIcon name={open ? 'chevron-up' : 'chevron-down'} size={22} color={pal.textMuted} /> : null}
    </View>
  );
  return (
    <GlassCard tone={tone} style={{ gap: 8 }}>
      {folds ? (
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((v) => !v)}>
          {head}
        </Pressable>
      ) : head}
      {!folds || open ? (
        <>
          {hint ? <Text style={[s.body, { color: pal.textSecondary }]}>{hint}</Text> : null}
          {children}
        </>
      ) : null}
    </GlassCard>
  );
}

/** মালিকের নোট (পুনরুদ্ধার ২০২৬-১২-১৫, সিদ্ধান্ত ৫-ক): এই মানুষটি জানতে চাইলে সহকারী ঠিক এই কথাটাই জানাবে। */
function NotesCard({ contactId }: { contactId: string }) {
  const { bn, pal, ctx } = useNocturnePalette();
  const { showSnackbar } = useAppFeedback();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const notes = useLoad(() => va.contact(contactId).then((d) => d.notes ?? []), `notes:${contactId}`, 60000);
  const run = async (job: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await job();
      await notes.reload();
      showSnackbar(ok, 'success');
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : (bn ? 'হয়নি। আবার চেষ্টা করুন।' : 'Did not work. Please try again.'), errTone(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section fold title={bn ? 'নোট (সহকারী এটাই জানাবে)' : 'Notes (the assistant will say this)'}
      hint={bn ? 'যেমন: “সোমবার মাল আসবে”। এই মানুষটি জানতে চাইলে সহকারী ঠিক এই কথাটা জানাবে।' : 'e.g. "Goods arrive Monday". When this person asks, the assistant tells exactly this.'}>
      {(notes.data ?? []).length === 0 ? (
        <Text style={[s.body, { color: pal.textMuted }]}>{bn ? 'এখনো কোনো নোট নেই।' : 'No notes yet.'}</Text>
      ) : (
        (notes.data ?? []).map((n) => (
          <View key={n.id} style={[s.itemRow, { borderTopColor: pal.glassBorder }]}>
            <Text style={[s.item, { color: pal.textPrimary }]}>{n.text}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'মুছুন' : 'Delete'} disabled={busy} hitSlop={4}
              onPress={() => void run(() => va.removeNote(n.id), bn ? 'নোট মুছে ফেলা হয়েছে' : 'Note deleted')}
              style={[s.del, { backgroundColor: ctx.danger.soft }]}>
              <NocturneIcon name="close" size={16} color={ctx.danger.hi} />
            </Pressable>
          </View>
        ))
      )}
      <TextInput value={draft} onChangeText={setDraft} placeholder={bn ? 'নতুন নোট লিখুন' : 'Write a new note'} placeholderTextColor={pal.textMuted}
        style={[s.input, { color: pal.textPrimary, borderColor: pal.glassBorder, backgroundColor: pal.glassDeep }]} />
      <NocturneButton variant="secondary" size="sm" icon="plus" disabled={busy} label={bn ? 'নোট যোগ করুন' : 'Add note'}
        onPress={() => {
          const text = draft.trim();
          if (text.length < 2) { showSnackbar(bn ? 'নোটটা একটু লিখুন' : 'Please write the note', 'danger'); return; }
          void run(() => va.addNote(contactId, text), bn ? 'নোট রাখা হয়েছে' : 'Note saved').then(() => setDraft(''));
        }} />
    </Section>
  );
}

/** লোড হওয়া কন্ট্যাক্ট থেকে ফর্মের শুরুর মান নেওয়া হয় — পরে মালিকের বদলই চলে। */
function ProfileBody({ contact: c, onSaved }: { contact: Contact; onSaved: () => Promise<unknown> }) {
  const { bn, pal, ctx } = useNocturnePalette();
  const { showSnackbar } = useAppFeedback();
  const [p, setProfile] = useState<PersonProfile>(() => profileFromContact(c));
  const [busy, setBusy] = useState(false);
  const [dropFact, setDropFact] = useState<string | null>(null);
  const facts = useLoad(() => va.facts(c.id), `facts:${c.id}`, 60000);

  const set = <K extends keyof PersonProfile>(k: K, v: PersonProfile[K]) => setProfile((prev) => ({ ...prev, [k]: v }));

  const save = async () => {
    const body = profilePatchBody(p);
    if (!body.ok) { showSnackbar(body.reasonBn, 'danger'); return; }
    setBusy(true);
    try {
      if ((c.calls_him ?? '') !== p.address) await va.patchContact(c.id, { calls_him: p.address });
      await va.patchContactProfile(c.id, body.body);
      showSnackbar(bn ? 'সংরক্ষণ হয়েছে' : 'Saved', 'success');
      await onSaved();
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : (bn ? 'সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।' : 'Could not save. Please try again.'), errTone(e));
    } finally {
      setBusy(false);
    }
  };

  const name = displayName(c);
  const group = categoryMeta(c.category) ? (bn ? categoryMeta(c.category)!.bn : categoryMeta(c.category)!.en) : '';
  const relLine = [c.relation, group].filter(Boolean).join(' · ');
  const channelName = c.source_label || (bn ? CHANNEL[c.channel]?.bn : CHANNEL[c.channel]?.en) || c.channel;
  const number = c.phone.split(':').slice(-1)[0] || '';
  const hasNumber = /\d{6,}/.test(number.replace(/[\s-]/g, ''));  // Gmail/Messenger names have no number to call
  const showIdent = hasNumber || number.includes('@');
  const learned = c.lang_learned ? LEARNED_BN[c.lang_learned] : '';
  const langNow = p.lang !== 'auto' ? LANG_BN[p.lang] : learned ? `${learned} (চ্যাট দেখে বোঝা)` : 'এখনো বোঝা যায়নি';
  const notSet = bn ? 'ঠিক করা হয়নি' : 'Not set';
  const ok = isVerified(c);
  const cx = ctxOf(c, bn);

  // মালিক ২০২৬-১২-১৬: ক্রমে — পরিচয় → নোট → সহকারী কী শিখেছে → সহকারী কীভাবে কথা বলবে (+ সংরক্ষণ)।
  return (
    <View style={{ gap: 10 }}>
      <GlassCard tone={cx.tone} style={{ alignItems: 'center', gap: 6 }}>
        <NocturneAvatar initials={initialOf(name)} size={72} />
        <Text style={[s.bigName, { color: pal.textPrimary }]}>{name}</Text>
        {relLine ? <Text style={[s.body, { color: pal.textSecondary, textAlign: 'center' }]}>{relLine}</Text> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, justifyContent: 'center' }}>
          <ContextBadge tone={ok ? 'emerald' : 'danger'} label={ok ? (bn ? 'যাচাইকৃত' : 'Verified') : (bn ? 'অযাচাইকৃত' : 'Unverified')} />
          <ContextBadge tone={cx.tone} label={cx.label} />
          <ContextBadge tone="muted" label={`${bn ? 'ধরন' : 'Mode'}: ${modeOf(c, bn)}`} />
        </View>
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 6, width: '100%', maxWidth: 320 }}>
          <NocturneButton icon="send" label={bn ? 'বার্তা' : 'Message'} style={{ flex: 1.2 }}
            onPress={() => { if (router.canGoBack()) router.back(); else router.replace({ pathname: '/contact', params: { id: c.id } } as never); }} />
          {hasNumber ? (
            <NocturneButton variant="secondary" label={bn ? 'কল' : 'Call'} style={{ flex: 1 }} onPress={() => {
              const r = callDirect(number);
              if (!r.ok) showSnackbar(bn ? 'কল করা যায়নি। নম্বরটি ঠিক আছে কি না দেখুন।' : 'Could not place the call. Please check the number.', 'danger');
            }} />
          ) : null}
        </View>
      </GlassCard>

      <Section fold="open" title={bn ? 'পরিচয়' : 'About'}>
        <Rows rows={[
          // a Gmail/Messenger "number" is only the name again — shown only when it is a real number or address
          ...(showIdent ? [[bn ? 'নম্বর / ঠিকানা' : 'Number / address', number] as [string, string]] : []),
          [bn ? 'কোন অ্যাপে' : 'App', channelName],
          [bn ? 'সম্পর্ক' : 'Relationship', c.relation || notSet],
          [bn ? 'ভাগ' : 'Group', group || notSet],
          [bn ? 'ভাষা' : 'Language', bn ? langNow : (p.lang !== 'auto' ? p.lang : c.lang_learned || '—')],
          [bn ? 'শেষ কথা' : 'Last contact', c.ago || '—'],
        ]} />
      </Section>

      <NotesCard contactId={c.id} />

      <Section fold title={bn ? 'সহকারী কী শিখেছে' : 'What the assistant learned'}>
        {facts.loading && !facts.data ? (
          <Text style={[s.body, { color: pal.textMuted }]}>{bn ? 'দেখছি…' : 'Checking…'}</Text>
        ) : facts.error && !facts.data ? (
          <View style={{ gap: 8 }}>
            <Text style={[s.body, { color: pal.textMuted }]}>{bn ? 'শেখা তথ্য আনা যায়নি।' : 'Could not load what was learned.'}</Text>
            <NocturneButton variant="secondary" size="sm" label={bn ? 'আবার চেষ্টা করুন' : 'Try again'} onPress={() => void facts.reload()} />
          </View>
        ) : (facts.data ?? []).length === 0 ? (
          <Text style={[s.body, { color: pal.textMuted }]}>{bn ? 'এই ব্যক্তি সম্পর্কে এখনো কিছু শেখা হয়নি।' : 'Nothing learned about this person yet.'}</Text>
        ) : (
          (facts.data ?? []).map((f) => (
            <View key={f.id} style={[s.itemRow, { borderTopColor: pal.glassBorder }]}>
              <Text style={[s.item, { color: pal.textPrimary }]}>{f.text}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'ভুলে যান' : 'Forget'} onPress={() => setDropFact(f.id)} hitSlop={4}
                style={[s.del, { backgroundColor: ctx.danger.soft }]}>
                <NocturneIcon name="close" size={16} color={ctx.danger.hi} />
              </Pressable>
            </View>
          ))
        )}
      </Section>

      <Text style={[s.section, { color: pal.textPrimary }]}>{bn ? 'সহকারী কীভাবে কথা বলবে' : 'How the assistant talks'}</Text>
      <Section fold title={bn ? PROFILE_LABELS.lang : 'Preferred language'}
        hint={bn ? (learned ? `চ্যাট দেখে মনে হচ্ছে: ${learned}। চাইলে নিজে বেছে দিন।` : 'চ্যাট দেখে সহকারী নিজে বুঝে নেবে। চাইলে নিজে বেছে দিন।') : 'Learned from the chats unless you choose.'}>
        <ChipScroll<ProfileLang> items={(['auto', 'bn', 'sylheti', 'en'] as ProfileLang[]).map((v) => ({ key: v, label: LANG_BN[v] }))} value={p.lang} onChange={(v) => set('lang', v)} />
      </Section>
      <Section fold title={bn ? PROFILE_LABELS.tone : 'Tone'}>
        <ChipScroll<ProfileTone> items={(['auto', 'short', 'warm', 'formal'] as ProfileTone[]).map((v) => ({ key: v, label: TONE_BN[v] }))} value={p.tone} onChange={(v) => set('tone', v)} />
      </Section>
      <Section fold title={bn ? PROFILE_LABELS.replyLength : 'Reply length'}>
        <ChipScroll<ReplyLength> items={(['short', 'medium', 'detailed'] as ReplyLength[]).map((v) => ({ key: v, label: LENGTH_BN[v] }))} value={p.replyLength} onChange={(v) => set('replyLength', v)} />
      </Section>
      <Section fold title={bn ? PROFILE_LABELS.replyTiming : 'Reply timing'}>
        <ChipScroll<ReplyTiming> items={(['now', 'normal', 'later'] as ReplyTiming[]).map((v) => ({ key: v, label: TIMING_BN[v] }))} value={p.replyTiming} onChange={(v) => set('replyTiming', v)} />
      </Section>
      <Section fold title={bn ? PROFILE_LABELS.address : 'How to address'}>
        <TextInput value={p.address} onChangeText={(v) => set('address', v)} placeholder={bn ? 'যেমন: ভাই, স্যার, নাম' : 'e.g. Bhai, Sir, name'} placeholderTextColor={pal.textMuted}
          style={[s.input, { color: pal.textPrimary, borderColor: pal.glassBorder, backgroundColor: pal.glassDeep }]} />
      </Section>
      <Section fold title={bn ? PROFILE_LABELS.sensitiveTopics : 'Sensitive topics'} hint={bn ? 'যে বিষয়ে সহকারী সাবধানে লিখবে।' : 'Topics the assistant handles carefully.'} tone="ocean">
        {SENSITIVE_TOPIC_OPTIONS.map((o) => {
          const on = p.sensitiveTopics.includes(o.key);
          return (
            <View key={o.key} style={s.row}>
              <Text style={[s.item, { color: pal.textPrimary }]}>{o.bn}</Text>
              <NocturneSwitch value={on} accessibilityLabel={o.bn}
                onChange={(v) => set('sensitiveTopics', v ? [...p.sensitiveTopics, o.key] : p.sensitiveTopics.filter((t) => t !== o.key))} />
            </View>
          );
        })}
      </Section>
      <NocturneButton size="lg" icon="check" disabled={busy} label={busy ? (bn ? 'রাখছি…' : 'Saving…') : (bn ? 'সংরক্ষণ করুন' : 'Save')} onPress={() => void save()} />
      <AppConfirmDialog
        visible={!!dropFact}
        danger
        icon="delete-outline"
        title={bn ? 'এই তথ্যটি ভুলে যাবেন?' : 'Forget this?'}
        description={bn ? 'সহকারী এই তথ্যটি আর মনে রাখবে না।' : 'The assistant will no longer remember this.'}
        cancelLabel={bn ? 'না' : 'No'}
        confirmLabel={bn ? 'ভুলে যান' : 'Forget'}
        onCancel={() => setDropFact(null)}
        onConfirm={() => {
          const fid = dropFact;
          setDropFact(null);
          if (fid) {
            setBusy(true);
            void va.removeFact(c.id, fid).then(async () => { await facts.reload(); showSnackbar(bn ? 'ভুলে যাওয়া হয়েছে' : 'Forgotten', 'success'); }).catch((e) => showSnackbar(e instanceof Error ? e.message : (bn ? 'ভুলে যাওয়া যায়নি। আবার চেষ্টা করুন।' : 'Could not forget it. Please try again.'), errTone(e))).finally(() => setBusy(false));
          }
        }}
      />
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  cardTitle: { fontSize: 13.5, lineHeight: 19, fontFamily: fonts.displayBold },
  name: { fontSize: 14, lineHeight: 20, fontFamily: fonts.displayBold, flexShrink: 1 },
  bigName: { fontSize: 20, lineHeight: 28, fontFamily: fonts.displayExtraBold, textAlign: 'center' },
  section: { fontSize: 16, lineHeight: 22, fontFamily: fonts.displayBold, marginTop: 6 },
  body: { fontSize: 11.5, lineHeight: 17, fontFamily: fonts.medium },
  meta: { fontSize: 11, lineHeight: 16, fontFamily: fonts.semibold },
  item: { flex: 1, fontSize: 13, lineHeight: 19, fontFamily: fonts.medium },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 8, borderTopWidth: 1 },
  del: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  kv: { flexDirection: 'row', justifyContent: 'space-between', gap: 14, paddingVertical: 9 },
  kvVal: { flex: 1, textAlign: 'right', fontSize: 12.5, lineHeight: 18, fontFamily: fonts.bold },
  input: { minHeight: 44, borderRadius: 14, borderWidth: 1, paddingHorizontal: 12, fontSize: 13, fontFamily: fonts.medium },
});
