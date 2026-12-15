import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppButton } from '../src/ui/AppSurface';
import { Card, ChipGroup, EmptyNote, Field, MoreBox, ToggleRow, useKit } from '../src/ui/AppKit';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { va, errTone, type Contact } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
import { CHANNEL, categoryMeta, displayName, initialOf } from '../src/va/labels';
import { callDirect } from '../modules/va-bridge';
import {
  LANG_BN, LENGTH_BN, PROFILE_LABELS, SENSITIVE_TOPIC_OPTIONS, TIMING_BN, TONE_BN,
  profileFromContact, profilePatchBody,
  type PersonProfile, type ProfileLang, type ProfileTone, type ReplyLength, type ReplyTiming,
} from '../src/va/profileCard';

/**
 * ব্যক্তির প্রোফাইল — ভাষা, সুর, উত্তরের দৈর্ঘ্য ও সময়, সম্বোধন, সংবেদনশীল বিষয়।
 * সংরক্ষণ: PATCH /admin/wa/contacts/{id}/profile; সম্বোধন (calls_him) আগের PATCH-এই যায়।
 * শেখা তথ্য এখান থেকে মুছে ফেলা যায় ("ভুলে যান")।
 */
export default function ProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { bn } = useKit();
  const cid = typeof id === 'string' ? id : '';
  const detail = useLoad(() => (cid ? va.contact(cid) : Promise.reject(new Error(bn ? 'এই ব্যক্তিকে পাওয়া যায়নি। আবার চেষ্টা করুন।' : 'This person could not be found. Please try again.'))), `contact:${cid}`, 30000);
  const c = detail.data?.contact;

  // "আমার তথ্য" (More menu) opens /profile with no contact id — show the owner's
  // own saved names instead of an error page.
  if (!cid) {
    return (
      <Page title={bn ? 'আমার তথ্য' : 'My details'} subtitle={bn ? 'আপনার নাম ও পরিচিতি' : 'Your name and details'} back={bn ? 'আরও' : 'More'}>
        <OwnerProfile />
      </Page>
    );
  }

  return (
    <Page title={bn ? 'ব্যক্তির তথ্য' : 'Person details'} subtitle={bn ? 'সম্পর্ক ও নিয়ম' : 'Relationship and rules'} back={bn ? 'চ্যাট' : 'Chat'} onRefresh={detail.reload} refreshing={detail.loading && !!detail.data}>
      <Status loading={detail.loading && !detail.data} error={detail.data ? null : detail.error} onRetry={detail.reload} retryLabel={bn ? 'আবার চেষ্টা করুন' : 'Try again'} />
      {c ? <ProfileBody key={c.id} contact={c} onSaved={detail.reload} /> : null}
    </Page>
  );
}

/** The owner's own saved names (assistant name, owner name, reply wording) — read-only here; edited in Rules. */
function OwnerProfile() {
  const { bn, colors } = useKit();
  const cfg = useLoad(() => va.assistantConfig(), 'assistant-config-owner');
  const c = cfg.data?.config;
  const notSet = bn ? 'ঠিক করা হয়নি' : 'Not set';
  return (
    <>
      <Status loading={cfg.loading && !cfg.data} error={cfg.data ? null : cfg.error} onRetry={cfg.reload} retryLabel={bn ? 'আবার চেষ্টা করুন' : 'Try again'} />
      {c ? (
        <Card icon="account-circle-outline" title={bn ? 'আমার তথ্য' : 'My details'}>
          {([
            [bn ? 'আপনার নাম' : 'Your name', c.owner_name || notSet],
            [bn ? 'সহকারীর নাম' : 'Assistant name', c.assistant_name || notSet],
            [bn ? '“কখন উত্তর পাবেন” বলার ধরন' : 'Reply-time wording', c.reply_by || notSet],
          ] as [string, string][]).map(([k, v], i, arr) => (
            <View key={k} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 14, paddingVertical: 11, borderBottomWidth: i < arr.length - 1 ? 1 : 0, borderBottomColor: colors.border }}>
              <Text style={{ fontSize: 13.5, color: colors.textMuted }}>{k}</Text>
              <Text style={{ flex: 1, textAlign: 'right', fontSize: 13.5, fontWeight: '700', color: colors.textPrimary }}>{v}</Text>
            </View>
          ))}
          <View style={{ marginTop: 10 }}>
            <AppButton variant="secondary" icon="account-edit-outline" label={bn ? 'নাম ও কথা বদলান' : 'Change names and wording'} onPress={() => router.push('/rules' as never)} />
          </View>
        </Card>
      ) : null}
    </>
  );
}

/** মালিকের নোট (পুনরুদ্ধার ২০২৬-১২-১৫, সিদ্ধান্ত ৫-ক): এই মানুষটি জানতে চাইলে সহকারী ঠিক এই কথাটাই জানাবে। */
function NotesCard({ contactId }: { contactId: string }) {
  const { bn, colors } = useKit();
  const { showSnackbar } = useAppFeedback();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const notes = useLoad(() => va.contact(contactId).then((d) => d.notes ?? []), `notes:${contactId}`, 60000);
  const hint = { fontSize: 13.5, lineHeight: 20, color: colors.textMuted } as const;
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
    <Card icon="note-text-outline" title={bn ? 'নোট (সহকারী এটাই জানাবে)' : 'Notes (the assistant will say this)'}>
      <Text style={hint}>{bn ? 'যেমন: “সোমবার মাল আসবে”। এই মানুষটি জানতে চাইলে সহকারী ঠিক এই কথাটা জানাবে।' : 'e.g. "Goods arrive Monday". When this person asks, the assistant tells exactly this.'}</Text>
      {(notes.data ?? []).length === 0 ? (
        <EmptyNote icon="note-outline" text={bn ? 'এখনো কোনো নোট নেই।' : 'No notes yet.'} />
      ) : (
        (notes.data ?? []).map((n) => (
          <View key={n.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border }}>
            <Text style={{ flex: 1, fontSize: 14.5, lineHeight: 21, color: colors.textPrimary }}>{n.text}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'মুছুন' : 'Delete'} disabled={busy}
              onPress={() => void run(() => va.removeNote(n.id), bn ? 'নোট মুছে ফেলা হয়েছে' : 'Note deleted')}
              style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 999, backgroundColor: colors.surfaceMuted }}>
              <Text style={{ fontSize: 13, fontWeight: '700', color: colors.danger }}>{bn ? 'মুছুন' : 'Delete'}</Text>
            </Pressable>
          </View>
        ))
      )}
      <Field label="" value={draft} onChangeText={setDraft} placeholder={bn ? 'নতুন নোট লিখুন' : 'Write a new note'} />
      <AppButton variant="secondary" icon="note-plus-outline" label={bn ? 'নোট যোগ করুন' : 'Add note'} loading={busy}
        onPress={() => {
          const text = draft.trim();
          if (text.length < 2) { showSnackbar(bn ? 'নোটটা একটু লিখুন' : 'Please write the note', 'danger'); return; }
          void run(() => va.addNote(contactId, text), bn ? 'নোট রাখা হয়েছে' : 'Note saved').then(() => setDraft(''));
        }} />
    </Card>
  );
}

/** লোড হওয়া কন্ট্যাক্ট থেকে ফর্মের শুরুর মান নেওয়া হয় — পরে মালিকের বদলই চলে। */
function ProfileBody({ contact: c, onSaved }: { contact: Contact; onSaved: () => Promise<unknown> }) {
  const { bn, colors, accents } = useKit();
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
  const initial = initialOf(name);
  const relLine = [c.relation, categoryMeta(c.category) ? (bn ? categoryMeta(c.category)!.bn : categoryMeta(c.category)!.en) : null]
    .filter(Boolean).join(' · ');
  const channelName = c.source_label || (bn ? CHANNEL[c.channel]?.bn : CHANNEL[c.channel]?.en) || c.channel;
  const hint = { fontSize: 13.5, lineHeight: 20, color: colors.textMuted } as const;

  return (
    <>
      <View style={{ alignItems: 'center', paddingTop: 6, paddingBottom: 2, gap: 4 }}>
        <View style={{ width: 84, height: 84, borderRadius: 28, backgroundColor: accents.green.soft, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontSize: 32, fontWeight: '800', color: accents.green.on }}>{initial}</Text>
        </View>
        <Text style={{ fontSize: 21, lineHeight: 30, fontWeight: '800', color: colors.textPrimary, textAlign: 'center' }}>{name}</Text>
        {relLine ? <Text style={{ fontSize: 14, lineHeight: 20, color: colors.textMuted, textAlign: 'center' }}>{relLine}</Text> : null}
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 12, width: '100%', maxWidth: 320 }}>
          <View style={{ flex: 1.2 }}>
            <AppButton icon="message-text-outline" label={bn ? 'বার্তা' : 'Message'} onPress={() => { if (router.canGoBack()) router.back(); else router.replace({ pathname: '/contact', params: { id: c.id } } as never); }} />
          </View>
          <View style={{ flex: 1 }}>
            <AppButton variant="secondary" icon="phone-outline" label={bn ? 'কল' : 'Call'} onPress={() => {
              const num = c.phone.split(':').slice(-1)[0] || c.phone;
              const r = callDirect(num);
              if (!r.ok) showSnackbar(bn ? 'কল করা যায়নি। নম্বরটি ঠিক আছে কি না দেখুন।' : 'Could not place the call. Please check the number.', 'danger');
            }} />
          </View>
        </View>
      </View>

      <Text style={{ fontSize: 17, fontWeight: '800', color: colors.textPrimary, marginTop: 10 }}>{bn ? 'সম্পর্ক ও নিয়ম' : 'Relationship and rules'}</Text>
      <Card>
        {([
          [bn ? 'সম্পর্ক' : 'Relationship', c.relation || (bn ? 'ঠিক করা হয়নি' : 'Not set')],
          [bn ? 'ভাগ' : 'Group', categoryMeta(c.category) ? (bn ? categoryMeta(c.category)!.bn : categoryMeta(c.category)!.en) : (bn ? 'ঠিক করা হয়নি' : 'Not set')],
          [bn ? 'মাধ্যম' : 'Channel', channelName],
          [bn ? 'কথা বলার ঢঙ' : 'Speaking style', bn ? `${TONE_BN[p.tone]} · ${LENGTH_BN[p.replyLength]}` : `${p.tone} · ${p.replyLength}`],
        ] as [string, string][]).map(([k, v], i, arr) => (
          <View key={k} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 14, paddingVertical: 11, borderBottomWidth: i < arr.length - 1 ? 1 : 0, borderBottomColor: colors.border }}>
            <Text style={{ fontSize: 13.5, color: colors.textMuted }}>{k}</Text>
            <Text style={{ flex: 1, textAlign: 'right', fontSize: 13.5, fontWeight: '700', color: colors.textPrimary }}>{v}</Text>
          </View>
        ))}
      </Card>

      <Text style={{ ...hint, marginTop: 2 }}>
        {bn ? 'কী করবেন: নিচে পছন্দগুলো বেছে শেষে “সংরক্ষণ করুন” চাপুন। সহকারী এই ব্যক্তির সঙ্গে সেভাবেই কথা বলবে।' : 'Choose below, then tap Save. The assistant will talk to this person that way.'}
      </Text>

      <Card icon="translate" title={bn ? PROFILE_LABELS.lang : 'Preferred language'}>
        <Text style={hint}>{bn ? 'এই ব্যক্তিকে কোন ভাষায় উত্তর যাবে।' : 'The language replies to this person will use.'}</Text>
        <ChipGroup<ProfileLang> options={['bn', 'sylheti', 'en']} value={p.lang} labelOf={(v) => LANG_BN[v]} onChange={(v) => { if (v) set('lang', v); }} />
      </Card>
      <Card icon="account-voice" title={bn ? PROFILE_LABELS.tone : 'Tone'}>
        <Text style={hint}>{bn ? 'উত্তরের সুর কেমন হবে।' : 'How the replies should sound.'}</Text>
        <ChipGroup<ProfileTone> options={['auto', 'short', 'warm', 'formal']} value={p.tone} labelOf={(v) => TONE_BN[v]} onChange={(v) => { if (v) set('tone', v); }} />
      </Card>
      <MoreBox title={bn ? 'আরও বিস্তারিত দেখুন (উত্তরের মাপ, সময়, সম্বোধন ও শেখা তথ্য)' : 'Show more details (length, timing, address & memory)'}>
        <Card icon="text-box-outline" title={bn ? PROFILE_LABELS.replyLength : 'Reply length'}>
          <Text style={hint}>{bn ? 'উত্তর কতটা লম্বা হবে।' : 'How long the replies should be.'}</Text>
          <ChipGroup<ReplyLength> options={['short', 'medium', 'detailed']} value={p.replyLength} labelOf={(v) => LENGTH_BN[v]} onChange={(v) => { if (v) set('replyLength', v); }} />
        </Card>
        <Card icon="clock-outline" title={bn ? PROFILE_LABELS.replyTiming : 'Reply timing'}>
          <ChipGroup<ReplyTiming> options={['now', 'normal', 'later']} value={p.replyTiming} labelOf={(v) => TIMING_BN[v]} onChange={(v) => { if (v) set('replyTiming', v); }} />
          <Text style={hint}>
            {bn ? 'সালামের উত্তরে তাড়াতাড়ি, গুরুত্বপূর্ণ কথায় একটু ভেবে — আপনার গতিতেই উত্তর যাবে।' : 'Fast for greetings, slower for important matters — at your pace.'}
          </Text>
        </Card>
        <Card icon="account-outline" title={bn ? PROFILE_LABELS.address : 'How to address'}>
          <Text style={hint}>{bn ? 'সহকারী এই ব্যক্তিকে কী বলে ডাকবে।' : 'What the assistant should call this person.'}</Text>
          <Field label="" value={p.address} onChangeText={(v) => set('address', v)} placeholder={bn ? 'যেমন: ভাই, স্যার, নাম' : 'e.g. Bhai, Sir, name'} />
        </Card>
        <Card icon="shield-outline" title={bn ? PROFILE_LABELS.sensitiveTopics : 'Sensitive topics'}>
          <Text style={hint}>
            {bn ? 'যে বিষয়ে সহকারী সাবধানে লিখবে, সেগুলো চালু করুন।' : 'Turn on the topics the assistant should handle carefully.'}
          </Text>
          {SENSITIVE_TOPIC_OPTIONS.map((o) => {
            const on = p.sensitiveTopics.includes(o.key);
            return (
              <ToggleRow key={o.key} label={o.bn} value={on} onChange={(v) => set('sensitiveTopics', v ? [...p.sensitiveTopics, o.key] : p.sensitiveTopics.filter((t) => t !== o.key))} />
            );
          })}
        </Card>
        <NotesCard contactId={c.id} />
        <Card icon="lightbulb-outline" title={bn ? 'সহকারী কী শিখেছে' : 'What the assistant learned'}>
          {facts.loading && !facts.data ? (
            <Text style={hint}>{bn ? 'দেখছি…' : 'Checking…'}</Text>
          ) : facts.error && !facts.data ? (
            <View style={{ gap: 8 }}>
              <Text style={hint}>{bn ? 'শেখা তথ্য আনা যায়নি।' : 'Could not load what was learned.'}</Text>
              <AppButton variant="secondary" label={bn ? 'আবার চেষ্টা করুন' : 'Try again'} onPress={() => void facts.reload()} />
            </View>
          ) : (facts.data ?? []).length === 0 ? (
            <EmptyNote icon="lightbulb-outline" text={bn ? 'এই ব্যক্তি সম্পর্কে এখনো কিছু শেখা হয়নি।' : 'Nothing learned about this person yet.'} />
          ) : (
            (facts.data ?? []).map((f) => (
              <View key={f.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border }}>
                <Text style={{ flex: 1, fontSize: 14.5, lineHeight: 21, color: colors.textPrimary }}>{f.text}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel={bn ? 'ভুলে যান' : 'Forget'} onPress={() => setDropFact(f.id)} style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 999, backgroundColor: colors.surfaceMuted }}>
                  <Text style={{ fontSize: 13, fontWeight: '700', color: colors.danger }}>{bn ? 'ভুলে যান' : 'Forget'}</Text>
                </Pressable>
              </View>
            ))
          )}
        </Card>
      </MoreBox>
      <AppButton label={bn ? 'সংরক্ষণ করুন' : 'Save'} icon="content-save-outline" loading={busy} onPress={() => void save()} />
      <AppButton variant="secondary" icon="message-text-outline" label={bn ? 'চ্যাটে ফিরুন' : 'Back to chat'} onPress={() => router.push({ pathname: '/contact', params: { id: c.id } } as never)} />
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
    </>
  );
}
