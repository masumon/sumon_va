import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppText as Text } from '../ui/AppText';
import { AppButton, AppIconButton } from '../ui/AppSurface';
import { Card, ChipGroup, EmptyNote, Field, ToggleRow, useKit } from '../ui/AppKit';
import { useAppFeedback } from '../ui/AppFeedback';
import { border, spacing, typography } from '../theme';
import { errTone, va, type AssistantConfig, type TeachRule } from './api';
import { playAudioBase64, stopAudio } from '../../modules/va-bridge';
import { useLoad } from './hooks';
import { InfoHint } from './InfoHint';

type VoiceMode = 'TEXT_AND_VOICE' | 'VOICE_ONLY' | 'TEXT_ONLY';
type VoiceGender = 'male' | 'female';
type ScopeKey = 'BOTH' | 'BUSINESS' | 'PERSONAL';

const VOICE_MODES: readonly VoiceMode[] = ['TEXT_AND_VOICE', 'VOICE_ONLY', 'TEXT_ONLY'];
const VOICE_GENDERS: readonly VoiceGender[] = ['male', 'female'];
const SCOPES: readonly ScopeKey[] = ['BOTH', 'BUSINESS', 'PERSONAL'];

/** Unified Bangladeshi Bangla Voice settings (Pradeep & Nabanita) inside Rules -> Voice & Timing. */
export function VoiceSettingsCard({
  voice,
  onSave,
}: {
  voice: AssistantConfig['voice'];
  onSave: (patch: Record<string, unknown>) => Promise<boolean>;
}) {
  const { bn, colors } = useKit();
  const { showSnackbar } = useAppFeedback();
  const [testing, setTesting] = useState(false);

  useEffect(() => () => { stopAudio(); }, []);

  const cur = voice ?? { mode: 'TEXT_AND_VOICE', gender: 'male', on_text_inbound: false };

  const testVoice = async () => {
    setTesting(true);
    try {
      stopAudio();
      const sample = bn ? 'আসসালামু আলাইকুম, আমি সুমন ভাইয়ের সহকারী বলছি।' : 'Assalamu Alaikum, this is Sumon Vai assistant.';
      const res = await va.voicePreview(sample, cur.gender ?? 'male');
      const kb = Math.max(1, Math.round((res.audio_b64?.length ?? 0) * 0.75 / 1024));
      const played = res.audio_b64 ? await playAudioBase64(res.audio_b64, res.mime || 'audio/mpeg') : { ok: false, error: '' };
      if (played.ok) {
        showSnackbar(
          bn ? `${cur.gender === 'female' ? 'নবনীতা' : 'প্রদীপ'} কণ্ঠ বাজছে (${kb} KB)` : `Voice playing (${kb} KB)`,
          'success',
        );
      } else {
        showSnackbar(
          played.error || (bn ? 'ভয়েস অডিও ফোনে চালানো যায়নি' : 'Could not play voice audio'),
          'danger',
        );
      }
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : (bn ? 'কণ্ঠ পরীক্ষা হয়নি' : 'Voice test failed'), errTone(e));
    } finally {
      setTesting(false);
    }
  };

  return (
    <Card icon="account-voice" title={bn ? 'বাংলা কণ্ঠে উত্তর' : 'Bangla voice reply'}>
      <InfoHint
        text={
          bn
            ? 'সহকারী বাংলাদেশি বাংলা উচ্চারণে কণ্ঠে উত্তর দেবে।'
            : 'Natural Bangladeshi Bangla voice notes. Automatically off in family chats.'
        }
      />
      <View style={styles.stack}>
        <ChipGroup<VoiceMode>
          label={bn ? 'উত্তরের ধরন' : 'Reply format'}
          options={VOICE_MODES}
          value={(cur.mode as VoiceMode) ?? 'TEXT_AND_VOICE'}
          labelOf={(m) =>
            m === 'TEXT_AND_VOICE'
              ? (bn ? 'লেখা + বাংলা কণ্ঠ' : 'Text + Voice')
              : m === 'VOICE_ONLY'
                ? (bn ? 'শুধু বাংলা কণ্ঠ' : 'Voice only')
                : (bn ? 'শুধু লেখা' : 'Text only')
          }
          onChange={(m) => { if (m) void onSave({ voice: { ...cur, mode: m } }); }}
        />
        {/* #85: say what "voice only" really means — short fixed notices ("বার্তা পেয়েছি") always go as text */}
        {(cur.mode as VoiceMode) === 'VOICE_ONLY' ? (
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.textSecondary }}>
            {bn ? '“শুধু বাংলা কণ্ঠ” মানে আসল উত্তর শুধু ভয়েস নোটে যাবে, সাথে লেখা যাবে না। ছোট বাঁধা খবর (যেমন “বার্তা পেয়েছি”) সবসময় লেখায় যায়।'
              : 'Voice only: the real answer goes as a voice note without text. Short fixed notices always go as text.'}
          </Text>
        ) : null}

        <ChipGroup<VoiceGender>
          label={bn ? 'কণ্ঠশিল্পী বেছে নিন' : 'Choose voice'}
          options={VOICE_GENDERS}
          value={(cur.gender as VoiceGender) ?? 'male'}
          labelOf={(g) => (g === 'male' ? (bn ? 'প্রদীপ (পুরুষ কণ্ঠ)' : 'Pradeep (male voice)') : (bn ? 'নবনীতা (নারী কণ্ঠ)' : 'Nabanita (female voice)'))}
          onChange={(g) => { if (g) void onSave({ voice: { ...cur, gender: g } }); }}
        />

        <ToggleRow
          icon="message-reply-text-outline"
          label={bn ? 'লিখিত বার্তাতেও কণ্ঠ পাঠান' : 'Send voice on text messages too'}
          hint={bn ? 'বন্ধ থাকলে কেউ ভয়েস পাঠালে তবেই কণ্ঠে উত্তর যাবে।' : 'When off, replies with voice only to voice notes.'}
          value={Boolean(cur.on_text_inbound)}
          onChange={(v) => void onSave({ voice: { ...cur, on_text_inbound: v } })}
        />

        <AppButton
          variant="secondary"
          icon="play-circle-outline"
          label={bn ? 'কণ্ঠ শুনে দেখুন' : 'Listen to the voice'}
          loading={testing}
          onPress={() => void testVoice()}
        />
      </View>
    </Card>
  );
}

/** Unified Teach Rules & Sylheti Dialect Glossary inside Rules -> Categories & Teach. */
export function TeachAndSylhetiCards() {
  const { bn, colors, pal } = useKit();
  const { showSnackbar } = useAppFeedback();
  const teach = useLoad(() => va.teachList(), 'coex-teach', 30000);
  const sylheti = useLoad(() => va.sylhetiList(), 'coex-sylheti', 60000);

  const [busy, setBusy] = useState(false);
  const [ruleTitle, setRuleTitle] = useState('');
  const [ruleText, setRuleText] = useState('');
  const [ruleScope, setRuleScope] = useState<ScopeKey>('BOTH');
  const [sylTerm, setSylTerm] = useState('');
  const [sylMean, setSylMean] = useState('');

  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    setBusy(true);
    try {
      await fn();
      await Promise.all([teach.reload(), sylheti.reload()]);
      showSnackbar(okMsg, 'success');
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : (bn ? 'সংরক্ষণ হয়নি' : 'Failed'), errTone(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Card icon="school-outline" title={bn ? 'সহকারীকে নতুন নিয়ম শেখান' : 'Teach the assistant a rule'}>
        <View style={styles.stack}>
          <Field
            label={bn ? 'নিয়মের ছোট নাম' : 'Short title'}
            value={ruleTitle}
            onChangeText={setRuleTitle}
            placeholder={bn ? 'যেমন: ডেলিভারি সময় বলা' : 'e.g. Delivery timing'}
          />
          <Field
            label={bn ? 'সহকারী কী মেনে চলবে?' : 'What it should follow'}
            value={ruleText}
            onChangeText={setRuleText}
            multiline
            placeholder={bn ? 'যেমন: সিলেটের ভেতরে ২৪ ঘণ্টায় এবং বাইরে ২-৩ দিনে ডেলিভারি হয় বলবে।' : 'Write clear instructions…'}
          />
          <ChipGroup<ScopeKey>
            label={bn ? 'কোন চ্যাটে প্রযোজ্য' : 'Applies to'}
            options={SCOPES}
            value={ruleScope}
            labelOf={(k) => (k === 'BUSINESS' ? (bn ? 'শুধু ব্যবসায়িক' : 'Business') : k === 'PERSONAL' ? (bn ? 'ব্যক্তিগত' : 'Personal') : (bn ? 'সব চ্যাট' : 'All chats'))}
            onChange={(k) => { if (k) setRuleScope(k); }}
          />
          <AppButton
            icon="plus-circle-outline"
            label={bn ? 'নিয়মটি সংরক্ষণ করুন' : 'Save the rule'}
            loading={busy}
            disabled={ruleTitle.trim().length < 2 || ruleText.trim().length < 3}
            onPress={() =>
              void run(async () => {
                await va.teachAdd({ title: ruleTitle.trim(), rule_text: ruleText.trim(), context_scope: ruleScope });
                setRuleTitle('');
                setRuleText('');
              }, bn ? 'নতুন নিয়ম শেখানো হয়েছে' : 'Rule saved')
            }
          />

          {(teach.data?.items ?? []).length === 0 ? (
            <EmptyNote icon="lightbulb-outline" text={bn ? 'এখনো কোনো বাড়তি নিয়ম শেখানো হয়নি।' : 'No custom rules added yet.'} />
          ) : (
            <View style={styles.list}>
              {(teach.data?.items ?? []).map((r: TeachRule) => (
                <View
                  key={r.id}
                  style={[
                    styles.itemRow,
                    {
                      borderColor: pal.glassBorder,
                      backgroundColor: pal.glass,
                      borderRadius: 20,
                    },
                  ]}
                >
                  <View style={styles.grow}>
                    <Text style={[typography.callout, { color: colors.textPrimary }]}>{r.title}</Text>
                    <Text style={[typography.bodySmall, { color: colors.textSecondary }]}>{r.rule_text}</Text>
                  </View>
                  <AppIconButton
                    icon="delete-outline"
                    variant="danger"
                    label={bn ? `${r.title} মুছুন` : `Delete ${r.title}`}
                    onPress={() => void run(() => va.teachRemove(r.id), bn ? 'নিয়ম মুছে ফেলা হয়েছে' : 'Removed')}
                  />
                </View>
              ))}
            </View>
          )}
        </View>
      </Card>

      <Card icon="translate" title={bn ? 'সিলেটি শব্দের অর্থ' : 'Sylheti word meanings'}>
        <View style={styles.stack}>
          <InfoHint
            text={
              bn
                ? 'কেউ সিলেটিতে লিখলে সহকারী এখানকার অর্থ দেখে বুঝে উত্তর দেবে।'
                : 'Helps the assistant understand Sylheti customer messages accurately.'
            }
          />
          <Field label={bn ? 'সিলেটি শব্দ বা বাক্য' : 'Sylheti phrase'} value={sylTerm} onChangeText={setSylTerm} placeholder={bn ? 'যেমন: দাম কতো অইবো' : 'e.g. kita khobor'} />
          <Field label={bn ? 'সহজ বাংলা অর্থ' : 'Standard Bangla meaning'} value={sylMean} onChangeText={setSylMean} placeholder={bn ? 'যেমন: দাম কত হবে' : 'Meaning in Bangla'} />
          <AppButton
            variant="secondary"
            icon="plus"
            label={bn ? 'শব্দটি যোগ করুন' : 'Add the word'}
            loading={busy}
            disabled={!sylTerm.trim() || !sylMean.trim()}
            onPress={() =>
              void run(async () => {
                await va.sylhetiSave(sylTerm.trim(), sylMean.trim());
                setSylTerm('');
                setSylMean('');
              }, bn ? 'সিলেটি শব্দ সংরক্ষিত হয়েছে' : 'Saved')
            }
          />

          <View style={styles.chipWrap}>
            {(sylheti.data?.items ?? []).slice(0, 24).map((s) => (
              <View
                key={s.term}
                style={[
                  styles.glossChip,
                  {
                    backgroundColor: pal.glass,
                    borderColor: pal.glassBorder,
                    borderRadius: 999,
                  },
                ]}
              >
                <Text style={[typography.caption, { color: colors.textPrimary }]}>{`${s.term} → ${s.meaning_bn}`}</Text>
              </View>
            ))}
          </View>
        </View>
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  stack: { gap: spacing.smd },
  list: { gap: spacing.sm, marginTop: spacing.xs },
  grow: { flex: 1, gap: 2 },
  itemRow: {
    padding: spacing.md,
    minHeight: 56,
    borderWidth: border.thin,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs + 2, marginTop: spacing.xs },
  glossChip: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderWidth: border.thin },
});
