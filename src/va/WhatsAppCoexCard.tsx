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
  const [showKeys, setShowKeys] = useState(false);
  const [appId, setAppId] = useState('');
  const [esConfigId, setEsConfigId] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [phoneId, setPhoneId] = useState('');
  const [wabaId, setWabaId] = useState('');
  const [accessToken, setAccessToken] = useState('');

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
              <Field label={bn ? 'অ্যাপ পরিচিতি কোড' : 'App ID'} value={appId} onChangeText={setAppId} placeholder={st.secrets?.app_id || 'Meta App ID'} />
              <Field label={bn ? 'সংযোগ কনফিগ নম্বর' : 'Embedded Config ID'} value={esConfigId} onChangeText={setEsConfigId} placeholder={st.secrets?.es_config_id || 'Config ID'} />
              <Field label={bn ? 'গোপন যাচাই চাবি' : 'App Secret'} value={appSecret} onChangeText={setAppSecret} secure placeholder={st.secrets?.app_secret || '••••••••'} />
              <Field label={bn ? 'ফোন নম্বর কোড (ঐচ্ছিক)' : 'Phone Number ID'} value={phoneId} onChangeText={setPhoneId} placeholder={st.secrets?.phone_number_id || 'Phone Number ID'} />
              <Field label={bn ? 'বিজনেস অ্যাকাউন্ট কোড (ঐচ্ছিক)' : 'WABA ID'} value={wabaId} onChangeText={setWabaId} placeholder={st.secrets?.waba_id || 'WABA ID'} />
              <Field label={bn ? 'অ্যাক্সেস চাবি (ঐচ্ছিক)' : 'Access Token'} value={accessToken} onChangeText={setAccessToken} secure placeholder={st.secrets?.token || '••••••••'} />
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
});
