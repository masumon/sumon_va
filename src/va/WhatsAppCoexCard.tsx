import { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { AppText as Text } from '../ui/AppText';
import { AppBadge, AppButton } from '../ui/AppSurface';
import { AppIcon } from '../ui/AppIcon';
import { Card, Field, Stat, useKit } from '../ui/AppKit';
import { useAppFeedback } from '../ui/AppFeedback';
import { formatBangladeshNumber } from '../i18n/date-time';
import { border, icon, spacing, typography } from '../theme';
import { errTone, va } from './api';
import { useLoad } from './hooks';
import { InfoHint } from './InfoHint';

const secretPreview = (v: unknown, fallback: string): string => {
  if (typeof v === 'string' && v.trim()) return v;
  if (v && typeof v === 'object') {
    const o = v as { preview?: unknown; set?: unknown };
    if (typeof o.preview === 'string' && o.preview.trim()) return o.preview;
    if (o.set) return '••••••••';
  }
  return fallback;
};

/**
 * 24/7 WhatsApp Cloud (Coexistence) connection card inside the WhatsApp module (`/m/whatsapp`).
 * Keeps QR pairing, history sync, and connection keys in one place without duplicating screens.
 */
export function WhatsAppCoexCard({ onSynced }: { onSynced?: () => void }) {
  const { bn, colors, language, design } = useKit();
  const { showSnackbar } = useAppFeedback();
  const status = useLoad(() => va.coexStatus(), 'coex-status', 15000);
  const st = status.data;
  const n = (v: number) => formatBangladeshNumber(v, language);

  const [busy, setBusy] = useState(false);
  const [showHealth, setShowHealth] = useState(false);
  const [showEvents, setShowEvents] = useState(false);
  const [showSim, setShowSim] = useState(false);
  const [showKeys, setShowKeys] = useState(false);
  const [simText, setSimText] = useState('');
  const [simBusy, setSimBusy] = useState(false);
  const [simRes, setSimRes] = useState<{ reply: string | null; action: string; priority: number; reason: string; ai_used: boolean } | null>(null);
  const [appId, setAppId] = useState('');
  const [esConfigId, setEsConfigId] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [phoneId, setPhoneId] = useState('');
  const [wabaId, setWabaId] = useState('');
  const [accessToken, setAccessToken] = useState('');

  const runSim = async (sample?: string) => {
    const q = (sample ?? simText).trim();
    if (!q) return;
    if (sample !== undefined) setSimText(sample);
    setSimBusy(true);
    try {
      const r = await va.simulate(q, '', true);
      setSimRes({ reply: r.reply, action: r.action, priority: r.priority, reason: r.reason, ai_used: r.ai_used });
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : (bn ? 'পরীক্ষা করা যায়নি' : 'Simulation failed'), errTone(e));
    } finally {
      setSimBusy(false);
    }
  };

  const run = async (fn: () => Promise<unknown>, okMsg: string) => {
    setBusy(true);
    try {
      await fn();
      await status.reload();
      onSynced?.();
      showSnackbar(okMsg, 'success');
    } catch (e) {
      showSnackbar(e instanceof Error ? e.message : (bn ? 'কাজটি হয়নি' : 'Action failed'), errTone(e));
    } finally {
      setBusy(false);
    }
  };

  const copyText = async (val: string, label: string) => {
    await Clipboard.setStringAsync(val);
    showSnackbar(bn ? `✓ কপি হয়েছে: ${label}` : `✓ Copied: ${label}`, 'success');
  };

  const openQrPair = () => {
    void run(async () => {
      const { pair_url } = await va.createCoexPairLink();
      await Linking.openURL(pair_url);
    }, bn ? 'নিরাপদ QR সংযোগ পাতা খোলা হচ্ছে…' : 'Opening WhatsApp QR pairing…');
  };

  return (
    <Card icon="cloud-sync-outline" title={bn ? '২৪ ঘণ্টা WhatsApp Coexistence (ফোন বন্ধ থাকলেও সচল)' : '24/7 WhatsApp Coexistence'}>
      {st ? (
        <View style={styles.body}>
          <View style={styles.badgeRow}>
            <AppBadge
              tone={st.connected ? 'success' : 'warning'}
              label={st.connected ? (bn ? 'যুক্ত ও সচল ✓' : 'Connected ✓') : (bn ? 'যুক্ত করা বাকি' : 'Not linked yet')}
            />
            {st.health ? (
              <AppBadge
                tone={st.health.ok_count >= st.health.total - 1 ? 'success' : st.health.ok_count >= 5 ? 'primary' : 'warning'}
                label={bn ? `${n(st.health.ok_count)}/${n(st.health.total)} ঠিক আছে` : `${st.health.ok_count}/${st.health.total} OK`}
              />
            ) : null}
            {st.history_state?.messages ? (
              <AppBadge
                tone="primary"
                label={bn ? `পুরোনো বার্তা: ${n(st.history_state.messages)}টি` : `Synced: ${st.history_state.messages}`}
              />
            ) : null}
          </View>

          <InfoHint
            text={
              bn
                ? 'এটি সাধারণ ক্লাউড API নয় — এটি WhatsApp Coexistence। আপনার ফোনের WhatsApp Business অ্যাপ আগের মতোই চলবে, পাশাপাশি ফোন বন্ধ বা নেট না থাকলেও সহকারী ২৪ ঘণ্টা উত্তর ও সিঙ্ক চালু রাখবে।'
                : 'This is WhatsApp Coexistence (not standalone Cloud API). Your phone WhatsApp Business keeps working normally while 24/7 replies run in parallel.'
            }
          />

          {st.lost_reason ? (
            <AppBadge tone="danger" label={bn ? `সংযোগ বিচ্ছিন্ন: ${st.lost_reason}` : `Disconnected: ${st.lost_reason}`} />
          ) : null}

          <View style={styles.actions}>
            <AppButton
              icon="qrcode-scan"
              label={bn ? 'QR দিয়ে ফোনের WhatsApp যুক্ত করুন' : 'Link Phone WhatsApp via QR'}
              loading={busy}
              onPress={openQrPair}
            />
            <AppButton
              variant="secondary"
              icon="sync"
              label={bn ? 'সংযোগ পরীক্ষা ও পুরোনো চ্যাট আনুন' : 'Test & Sync History'}
              loading={busy}
              onPress={() => void run(() => va.testCoex(true), bn ? '✓ সংযোগ পরীক্ষা সম্পন্ন হয়েছে' : '✓ Connection tested')}
            />
          </View>

          {st.health && st.health.checks.length > 0 ? (
            <>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: showHealth }}
                onPress={() => setShowHealth((v) => !v)}
                style={({ pressed }) => [
                  styles.disclosure,
                  {
                    borderColor: colors.border,
                    backgroundColor: colors.surfaceMuted,
                    borderRadius: design.radiusCard - 4,
                    opacity: pressed ? 0.88 : 1,
                  },
                ]}
              >
                <AppIcon name="heart-pulse" size={icon.sm} color={colors.success} />
                <Text style={[typography.callout, { flex: 1, color: colors.textPrimary }]}>
                  {bn ? `সংযোগের স্বাস্থ্য পরীক্ষা (${n(st.health.ok_count)}/${n(st.health.total)})` : `Health check (${st.health.ok_count}/${st.health.total})`}
                </Text>
                <AppIcon name={showHealth ? 'chevron-up' : 'chevron-down'} size={icon.sm} color={colors.textSecondary} />
              </Pressable>
              {showHealth ? (
                <View style={[styles.keysBox, { borderColor: colors.border }]}>
                  {st.health.checks.map((c) => (
                    <View key={c.key} style={styles.healthRow}>
                      <AppIcon
                        name={c.ok ? 'check-circle' : 'alert-circle-outline'}
                        size={icon.sm}
                        color={c.ok ? colors.success : colors.warning}
                      />
                      <View style={{ flex: 1 }}>
                        <Text style={[typography.bodySmall, { color: colors.textPrimary, fontWeight: '600' }]}>{c.label}</Text>
                        <Text style={[typography.caption, { color: colors.textSecondary }]}>{c.detail}</Text>
                      </View>
                    </View>
                  ))}
                </View>
              ) : null}
            </>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showEvents }}
            onPress={() => setShowEvents((v) => !v)}
            style={({ pressed }) => [
              styles.disclosure,
              {
                borderColor: colors.border,
                backgroundColor: colors.surfaceMuted,
                borderRadius: design.radiusCard - 4,
                opacity: pressed ? 0.88 : 1,
              },
            ]}
          >
            <AppIcon name="radar" size={icon.sm} color={colors.primary} />
            <Text style={[typography.callout, { flex: 1, color: colors.textPrimary }]}>
              {bn ? `সর্বশেষ Webhook সিগন্যাল (${n(st.recent_events?.length ?? 0)})` : `Recent webhook signals (${st.recent_events?.length ?? 0})`}
            </Text>
            <AppIcon name={showEvents ? 'chevron-up' : 'chevron-down'} size={icon.sm} color={colors.textSecondary} />
          </Pressable>
          {showEvents ? (
            <View style={[styles.keysBox, { borderColor: colors.border }]}>
              {st.recent_events && st.recent_events.length > 0 ? (
                st.recent_events.slice(0, 12).map((ev, idx) => (
                  <View key={`${ev.ts || idx}-${idx}`} style={styles.healthRow}>
                    <AppIcon name="circle-small" size={icon.sm} color={colors.primary} />
                    <View style={{ flex: 1 }}>
                      <Text style={[typography.caption, { color: colors.textPrimary, fontWeight: '600' }]}>
                        {ev.field || 'event'}{ev.detail ? ` · ${ev.detail}` : ''}{ev.pid_tail ? ` · …${ev.pid_tail}` : ''}
                      </Text>
                      {ev.ts ? <Text style={[typography.caption, { color: colors.textSecondary }]}>{ev.ts}</Text> : null}
                    </View>
                  </View>
                ))
              ) : (
                <Text style={[typography.caption, { color: colors.textSecondary }]}>
                  {bn ? 'এখনও Meta থেকে নতুন সিগন্যাল আসেনি। Meta-তে Webhook URL বসালেই এখানে লাইভ দেখাবে।' : 'No live signals yet. Point Meta Webhook here to see events.'}
                </Text>
              )}
            </View>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showSim }}
            onPress={() => setShowSim((v) => !v)}
            style={({ pressed }) => [
              styles.disclosure,
              {
                borderColor: colors.border,
                backgroundColor: colors.surfaceMuted,
                borderRadius: design.radiusCard - 4,
                opacity: pressed ? 0.88 : 1,
              },
            ]}
          >
            <AppIcon name="flask-outline" size={icon.sm} color={colors.primary} />
            <Text style={[typography.callout, { flex: 1, color: colors.textPrimary }]}>
              {bn ? 'আগে পরীক্ষা করুন (রিপ্লাই সিমুলেটর)' : 'Test reply simulator'}
            </Text>
            <AppIcon name={showSim ? 'chevron-up' : 'chevron-down'} size={icon.sm} color={colors.textSecondary} />
          </Pressable>
          {showSim ? (
            <View style={[styles.keysBox, { borderColor: colors.border }]}>
              <View style={styles.chipRow}>
                {(bn
                  ? ['আসসালামু আলাইকুম', 'ব্যানার প্রিন্ট কত?', 'জরুরি বাসার খবর', 'তুমি কি বট?']
                  : ['Assalamu Alaikum', 'Banner print price?', 'Urgent family news', 'Are you a bot?']
                ).map((sample) => (
                  <Pressable
                    key={sample}
                    onPress={() => void runSim(sample)}
                    style={({ pressed }) => [
                      styles.chip,
                      { borderColor: colors.border, backgroundColor: colors.surfaceMuted, opacity: pressed ? 0.75 : 1 },
                    ]}
                  >
                    <Text style={[typography.caption, { color: colors.textPrimary }]}>{sample}</Text>
                  </Pressable>
                ))}
              </View>
              <Field
                label={bn ? 'একটা নমুনা বার্তা লিখুন' : 'Sample message'}
                value={simText}
                onChangeText={setSimText}
                placeholder={bn ? 'যেমন: ভাই, ৫০০ ভিজিটিং কার্ড কত টাকা?' : 'e.g. How much for 500 cards?'}
              />
              <AppButton
                variant="secondary"
                icon="play-outline"
                label={bn ? 'সহকারী কী উত্তর দিত দেখুন' : 'Simulate reply'}
                loading={simBusy}
                onPress={() => void runSim()}
              />
              {simRes ? (
                <View style={[styles.simBox, { borderColor: colors.border, backgroundColor: colors.surfaceMuted, borderRadius: design.radiusCard - 6 }]}>
                  <View style={styles.badgeRow}>
                    <AppBadge
                      tone={simRes.action === 'send' ? 'success' : simRes.action === 'draft' ? 'primary' : 'warning'}
                      label={simRes.action === 'send' ? (bn ? 'নিজে পাঠাবে' : 'Auto send') : simRes.action === 'draft' ? (bn ? 'খসড়া রাখবে' : 'Draft') : (bn ? 'নীরব থাকবে' : 'Silent')}
                    />
                    <AppBadge tone="neutral" label={simRes.ai_used ? 'AI' : (bn ? 'নিয়ম' : 'Rule')} />
                  </View>
                  <Text style={[typography.bodySmall, { color: colors.textPrimary }]}>
                    {simRes.reply || (bn ? '(কোনো উত্তর পাঠাবে না — সরাসরি আপনাকে জানাবে)' : '(No auto-reply — alerts owner)')}
                  </Text>
                </View>
              ) : null}
            </View>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showKeys }}
            onPress={() => setShowKeys((v) => !v)}
            style={({ pressed }) => [
              styles.disclosure,
              {
                borderColor: colors.border,
                backgroundColor: colors.surfaceMuted,
                borderRadius: design.radiusCard - 4,
                opacity: pressed ? 0.88 : 1,
              },
            ]}
          >
            <AppIcon name="key-outline" size={icon.sm} color={colors.primary} />
            <Text style={[typography.callout, { flex: 1, color: colors.textPrimary }]}>
              {bn ? 'সংযোগ চাবি ও ঠিকানা (প্রয়োজনে)' : 'Connection keys & link (optional)'}
            </Text>
            <AppIcon name={showKeys ? 'chevron-up' : 'chevron-down'} size={icon.sm} color={colors.textSecondary} />
          </Pressable>

          {showKeys ? (
            <View style={[styles.keysBox, { borderColor: colors.border }]}>
              <Stat
                label={bn ? 'স্বয়ংক্রিয় সংযোগ ঠিকানা' : 'Webhook URL'}
                value={bn ? 'কপি করতে নিচে চাপুন' : 'Tap copy below'}
                hint={st.webhook_url}
              />
              <AppButton
                variant="secondary"
                icon="content-copy"
                label={bn ? 'সংযোগ ঠিকানা কপি করুন' : 'Copy Link'}
                onPress={() => void copyText(st.webhook_url, bn ? 'সংযোগ ঠিকানা' : 'Link')}
              />
              {st.verify_token ? (
                <AppButton
                  variant="secondary"
                  icon="shield-key-outline"
                  label={bn ? 'Verify Token কপি করুন' : 'Copy Verify Token'}
                  onPress={() => void copyText(st.verify_token, 'Verify Token')}
                />
              ) : null}
              <Field label={bn ? 'অ্যাপ পরিচিতি কোড' : 'App ID'} value={appId} onChangeText={setAppId} placeholder={secretPreview(st.secrets?.app_id, 'Meta App ID')} />
              <Field label={bn ? 'সংযোগ কনফিগ নম্বর' : 'Embedded Config ID'} value={esConfigId} onChangeText={setEsConfigId} placeholder={secretPreview(st.secrets?.es_config_id, 'Config ID')} />
              <Field label={bn ? 'গোপন যাচাই চাবি' : 'App Secret'} value={appSecret} onChangeText={setAppSecret} secure placeholder={secretPreview(st.secrets?.app_secret, '••••••••')} />
              <Field label={bn ? 'ফোন নম্বর কোড (ঐচ্ছিক)' : 'Phone Number ID'} value={phoneId} onChangeText={setPhoneId} placeholder={secretPreview(st.secrets?.phone_number_id, 'Phone Number ID')} />
              <Field label={bn ? 'বিজনেস অ্যাকাউন্ট কোড (ঐচ্ছিক)' : 'WABA ID'} value={wabaId} onChangeText={setWabaId} placeholder={secretPreview(st.secrets?.waba_id, 'WABA ID')} />
              <Field label={bn ? 'অ্যাক্সেস চাবি (ঐচ্ছিক)' : 'Access Token'} value={accessToken} onChangeText={setAccessToken} secure placeholder={secretPreview(st.secrets?.token, '••••••••')} />
              <AppButton
                icon="content-save-outline"
                label={bn ? 'সংযোগ চাবি সংরক্ষণ করুন' : 'Save Connection Keys'}
                loading={busy}
                onPress={() =>
                  void run(async () => {
                    await va.saveCoexSecrets({
                      app_id: appId,
                      es_config_id: esConfigId,
                      app_secret: appSecret,
                      phone_number_id: phoneId,
                      waba_id: wabaId,
                      token: accessToken,
                    });
                    setAppSecret('');
                    setAccessToken('');
                    setShowKeys(false);
                  }, bn ? '✓ সংযোগ চাবি সংরক্ষিত হয়েছে' : '✓ Saved')
                }
              />
            </View>
          ) : null}
        </View>
      ) : (
        <Text style={[typography.bodySmall, { color: colors.textSecondary }]}>
          {status.error ? status.error : (bn ? 'সংযোগের তথ্য লোড হচ্ছে…' : 'Loading connection status…')}
        </Text>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  body: { gap: spacing.smd },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' },
  actions: { gap: spacing.sm },
  disclosure: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.smd,
    paddingVertical: spacing.smd,
    borderWidth: border.thin,
    minHeight: 48,
  },
  keysBox: {
    paddingTop: spacing.smd,
    borderTopWidth: border.thin,
    gap: spacing.sm,
  },
  healthRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
  },
  chip: {
    borderWidth: border.thin,
    borderRadius: 999,
    paddingHorizontal: spacing.smd,
    paddingVertical: spacing.xs,
  },
  simBox: {
    borderWidth: border.thin,
    padding: spacing.smd,
    gap: spacing.xs,
  },
});
