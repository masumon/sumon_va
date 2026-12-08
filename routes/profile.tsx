import { useState } from 'react';
import { View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppButton } from '../src/ui/AppSurface';
import { Card, ChipGroup, EmptyNote, Field, ToggleRow, useKit } from '../src/ui/AppKit';
import { AppConfirmDialog, useAppFeedback } from '../src/ui/AppFeedback';
import { va, errTone, type Contact } from '../src/va/api';
import { useLoad } from '../src/va/hooks';
import { Page, Status } from '../src/va/Page';
import {
  LANG_BN, LENGTH_BN, PROFILE_LABELS, SENSITIVE_TOPIC_OPTIONS, TIMING_BN, TONE_BN,
  profileFromContact, profilePatchBody,
  type PersonProfile, type ProfileLang, type ProfileTone, type ReplyLength, type ReplyTiming,
} from '../src/va/profileCard';

/**
 * Phase 1/3 — "এই মানুষটি" প্রোফাইল কার্ড: ভাষা, সুর, উত্তরের দৈর্ঘ্য ও সময়,
 * সম্বোধন, সংবেদনশীল বিষয় — মালিক দেখতে ও বদলাতে পারেন।
 * সংরক্ষণ: PATCH /admin/wa/contacts/{id}/profile (সার্ভার এজেন্ট বানাচ্ছে);
 * সম্বোধন (calls_him) আগের PATCH-এই যায়। শেখা তথ্য (facts) এখান থেকে মুছে ফেলা যায় ("ভুলে যাও")।
 */
export default function ProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { bn } = useKit();
  const cid = typeof id === 'string' ? id : '';
  const detail = useLoad(() => (cid ? va.contact(cid) : Promise.reject(new Error('সঠিক কন্ট্যাক্ট পাওয়া যায়নি'))), `contact:${cid}`, 30000);
  const c = detail.data?.contact;

  return (
    <Page title={bn ? 'এই মানুষটি' : 'This person'} subtitle={c ? (c.name ?? c.phone) : undefined} back={bn ? 'চ্যাট' : 'Chat'} onRefresh={detail.reload} refreshing={detail.loading && !!detail.data}>
      <Status loading={detail.loading && !detail.data} error={detail.data ? null : detail.error} onRetry={detail.reload} retryLabel={bn ? 'আবার চেষ্টা' : 'Retry'} />
      {c ? <ProfileBody key={c.id} contact={c} onSaved={detail.reload} /> : null}
    </Page>
  );
}

/** লোড হওয়া কন্ট্যাক্ট থেকে ফর্মের শুরুর মান নেওয়া হয় — পরে মালিকের বদলই চলে। */
function ProfileBody({ contact: c, onSaved }: { contact: Contact; onSaved: () => Promise<unknown> }) {
  const { bn, colors } = useKit();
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
      // সম্বোধন (calls_him) আগের PATCH-এই সংরক্ষণ হয়; বাকিটা নতুন profile এন্ডপয়েন্টে।
      if ((c.calls_him ?? '') !== p.address) await va.patchContact(c.id, { calls_him: p.address });
      await va.patchContactProfile(c.id, body.body);
      showSnackbar(bn ? '✓ এই মানুষটির কার্ড সংরক্ষণ হয়েছে' : '✓ Profile saved', 'success');
      await onSaved();
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : '', errTone(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Card title={bn ? PROFILE_LABELS.lang : 'Language'}>
        <ChipGroup<ProfileLang> options={['bn', 'sylheti', 'en']} value={p.lang} labelOf={(v) => LANG_BN[v]} onChange={(v) => { if (v) set('lang', v); }} />
      </Card>
      <Card title={bn ? PROFILE_LABELS.tone : 'Tone'}>
        <ChipGroup<ProfileTone> options={['auto', 'short', 'warm', 'formal']} value={p.tone} labelOf={(v) => TONE_BN[v]} onChange={(v) => { if (v) set('tone', v); }} />
      </Card>
      <Card title={bn ? PROFILE_LABELS.replyLength : 'Reply length'}>
        <ChipGroup<ReplyLength> options={['short', 'medium', 'detailed']} value={p.replyLength} labelOf={(v) => LENGTH_BN[v]} onChange={(v) => { if (v) set('replyLength', v); }} />
      </Card>
      <Card title={bn ? PROFILE_LABELS.replyTiming : 'Reply timing'}>
        <ChipGroup<ReplyTiming> options={['now', 'normal', 'later']} value={p.replyTiming} labelOf={(v) => TIMING_BN[v]} onChange={(v) => { if (v) set('replyTiming', v); }} />
        <Text style={{ fontSize: 12.5, color: colors.textMuted, marginTop: 6 }}>
          {bn ? 'সালামে সাথে সাথে, গুরুত্বপূর্ণ কথায় একটু দেরি করে — আপনার গতিতেই উত্তর যাবে।' : 'Fast for greetings, slower for important matters — at your pace.'}
        </Text>
      </Card>
      <Card title={bn ? PROFILE_LABELS.address : 'How to address'}>
        <Field label="" value={p.address} onChangeText={(v) => set('address', v)} placeholder={bn ? 'যেমন: ভাই, স্যার, নাম' : 'e.g. Bhai, Sir, name'} />
      </Card>
      <Card title={bn ? PROFILE_LABELS.sensitiveTopics : 'Sensitive topics'}>
        <Text style={{ fontSize: 12.5, color: colors.textMuted, marginBottom: 8 }}>
          {bn ? 'এই বিষয়গুলোতে সহকারী সাবধানে লিখবে। রাজনীতি এখানে নেই — সহকারী রাজনীতি কখনো মনে রাখে না।' : 'The assistant is careful with these topics. Politics is never here.'}
        </Text>
        {SENSITIVE_TOPIC_OPTIONS.map((o) => {
          const on = p.sensitiveTopics.includes(o.key);
          return (
            <ToggleRow key={o.key} label={o.bn} value={on} onChange={(v) => set('sensitiveTopics', v ? [...p.sensitiveTopics, o.key] : p.sensitiveTopics.filter((t) => t !== o.key))} />
          );
        })}
      </Card>
      <AppButton label={bn ? 'সংরক্ষণ করুন' : 'Save'} icon="content-save-outline" loading={busy} onPress={() => void save()} />
      <Card title={bn ? 'সহকারী কী শিখেছে' : 'What the assistant learned'}>
        {(facts.data ?? []).length === 0 ? (
          <EmptyNote icon="lightbulb-outline" text={bn ? 'এই মানুষটি সম্পর্কে এখনো কিছু শেখা হয়নি।' : 'Nothing learned about this person yet.'} />
        ) : (
          (facts.data ?? []).map((f) => (
            <View key={f.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderTopWidth: 1, borderTopColor: colors.border }}>
              <Text style={{ flex: 1, fontSize: 13.5, lineHeight: 20, color: colors.textPrimary }}>{f.text}</Text>
              <AppButton variant="ghost" label={bn ? 'ভুলে যাও' : 'Forget'} onPress={() => setDropFact(f.id)} />
            </View>
          ))
        )}
      </Card>
      <AppButton variant="secondary" icon="message-text-outline" label={bn ? 'চ্যাটে ফিরুন' : 'Back to chat'} onPress={() => router.push({ pathname: '/contact', params: { id: c.id } } as never)} />
      <AppConfirmDialog
        visible={!!dropFact}
        danger
        icon="delete-outline"
        title={bn ? 'এই শেখা ভুলে যাবেন?' : 'Forget this?'}
        description={bn ? 'সহকারী এই তথ্যটা আর মনে রাখবে না।' : 'The assistant will no longer remember this.'}
        cancelLabel={bn ? 'না' : 'No'}
        confirmLabel={bn ? 'ভুলে যাও' : 'Forget'}
        onCancel={() => setDropFact(null)}
        onConfirm={() => {
          const fid = dropFact;
          setDropFact(null);
          if (fid) {
            setBusy(true);
            void va.removeFact(c.id, fid).then(async () => { await facts.reload(); showSnackbar(bn ? 'ভুলে যাওয়া হয়েছে' : 'Forgotten', 'success'); }).catch((e) => showSnackbar(e instanceof Error ? e.message : '', errTone(e))).finally(() => setBusy(false));
          }
        }}
      />
    </>
  );
}
