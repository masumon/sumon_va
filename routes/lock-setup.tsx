import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import * as LocalAuthentication from 'expo-local-authentication';
import { AppText as Text } from '../src/ui/AppText';
import { AppIcon } from '../src/ui/AppIcon';
import { useKit } from '../src/ui/AppKit';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { NocturneSwitch } from '../src/ui/nocturne/NocturnePrimitives';
import { useAppPreferences } from '../src/app/AppPreferences';
import { fonts } from '../src/theme';
import { Page } from '../src/va/Page';
import { SERVER } from '../src/va/config';
import { openBiometricEnroll, passkeyRegister } from '../modules/va-bridge';
import { useAppActive } from '../src/va/hooks';
import { GlassInput, Pill, Section, useKitColors } from '../src/va/ui/Kit';

/** Once, right after sign-in: lock the app with a PIN (+ the phone's fingerprint/face). Skippable. Later changes live in Settings. */
export default function LockSetupScreen() {
  const { bn } = useKit();
  const { pal, ctx } = useKitColors();
  const p = useAppPreferences();
  const { showSnackbar } = useAppFeedback();
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [bio, setBio] = useState<boolean | null>(null);
  const appActive = useAppActive();
  // Asked again when the owner comes back from the phone's settings, so the switch wakes up once a fingerprint is added.
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const v = (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
        if (alive) setBio(v);
      } catch { if (alive) setBio(false); }
    })();
    return () => { alive = false; };
  }, [appActive]);

  const [pkBusy, setPkBusy] = useState(false);
  const [passkeyDone, setPasskeyDone] = useState(false);
  const makePasskey = async () => {
    setPkBusy(true);
    try {
      const r = await passkeyRegister(SERVER);
      if (r.ok) { setPasskeyDone(true); showSnackbar(bn ? 'হয়ে গেছে' : 'Done', 'success'); }
      else if (!r.cancelled) showSnackbar(r.error || (bn ? 'হয়নি, আবার চেষ্টা করুন' : 'It did not work, please try again'), 'danger');
    } catch { showSnackbar(bn ? 'হয়নি, আবার চেষ্টা করুন' : 'It did not work, please try again', 'danger'); } finally { setPkBusy(false); }
  };

  const ok = pin.length >= 4 && pin === again;
  const save = async () => {
    await p.setAppLockPin(pin);
    showSnackbar(bn ? 'তালা চালু হয়েছে' : 'Lock is on', 'success');
    router.replace('/tour' as never);
  };

  return (
    <Page title={bn ? 'অ্যাপে তালা দিন' : 'Lock the app'} subtitle={bn ? 'আপনার বার্তা শুধু আপনিই দেখবেন' : 'Only you will see your messages'} bottomPadding={48}>
      <View style={{ gap: 12 }}>
        <View style={[st.hero, { backgroundColor: ctx.emerald.soft, borderColor: ctx.emerald.border }]}>
          <AppIcon name="shield-lock-outline" size={40} color={ctx.emerald.base} />
          <Text style={[st.heroText, { color: pal.textSecondary }]}>{bn ? 'প্রতিবার অ্যাপ খুলতে PIN বা আঙুল লাগবে। পরে সেটিংস থেকে বদলাতে পারবেন।' : 'The app will ask for a PIN or fingerprint each time. You can change it later in Settings.'}</Text>
        </View>

        <Section icon="dialpad" title={bn ? '৪–৮ সংখ্যার PIN' : 'A 4–8 digit PIN'}>
          <GlassInput value={pin} onChangeText={(v) => setPin(v.replace(/\D/g, '').slice(0, 8))} keyboardType="number-pad" secure autoFocus placeholder="PIN" />
          <GlassInput value={again} onChangeText={(v) => setAgain(v.replace(/\D/g, '').slice(0, 8))} keyboardType="number-pad" secure placeholder={bn ? 'একই PIN আবার' : 'Same PIN again'} />
          {again.length > 0 && pin !== again ? <Text style={[st.hint, { color: ctx.danger.base }]}>{bn ? 'দুটো PIN মিলছে না' : 'The two PINs do not match'}</Text> : null}
        </Section>

        <Section icon="fingerprint">
          <View style={st.row}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[st.title, { color: pal.textPrimary }]}>{bn ? 'আঙুল বা মুখ দিয়ে খোলা' : 'Open with fingerprint or face'}</Text>
              <Text style={[st.hint, { color: pal.textMuted }]}>{bio === false ? (bn ? 'এই ফোনে এখনো আঙুলের ছাপ দেওয়া নেই।' : 'No fingerprint set up on this phone yet.') : (bn ? 'PIN-এর বদলে আঙুল বা মুখ চলবে।' : 'Use it instead of the PIN.')}</Text>
            </View>
            <NocturneSwitch value={bio === true && p.appLockBiometric} disabled={bio !== true} onChange={(v) => void p.setAppLockBiometric(v)} accessibilityLabel={bn ? 'আঙুল বা মুখ দিয়ে খোলা' : 'Open with fingerprint or face'} />
          </View>
          {bio === false ? (
            <Pill tone="neutral" icon="cog-outline" label={bn ? 'ফোনে আঙুলের ছাপ দিন' : 'Add a fingerprint on the phone'} onPress={() => {
              if (!openBiometricEnroll()) showSnackbar(bn ? 'খোলা যায়নি — ফোনের সেটিংস → নিরাপত্তা থেকে দিন' : 'Could not open — use phone Settings → Security', 'info');
            }} />
          ) : null}
        </Section>

        <Section icon="account-key-outline" title={bn ? 'আঙুল দিয়ে ঢোকা (না করলেও চলবে)' : 'Sign in with fingerprint (optional)'} hint={bn ? 'পরের বার পাসওয়ার্ড ছাড়াই আঙুল দিয়ে ঢুকতে পারবেন।' : 'Next time you can sign in with your fingerprint, no password.'}>
          <Pill tone="neutral" icon={passkeyDone ? 'check' : 'fingerprint'} loading={pkBusy} disabled={passkeyDone || pkBusy} label={passkeyDone ? (bn ? 'চালু আছে' : 'On') : (bn ? 'এই ফোনে চালু করুন' : 'Turn on for this phone')} onPress={() => void makePasskey()} />
        </Section>

        <Pill tone="primary" icon="shield-lock-outline" label={bn ? 'তালা দিন' : 'Lock the app'} disabled={!ok} onPress={() => void save()} />
        <Pill tone="soft" icon="arrow-right" label={bn ? 'এখন নয়' : 'Not now'} onPress={() => router.replace('/tour' as never)} />
      </View>
    </Page>
  );
}

const st = StyleSheet.create({
  hero: { alignItems: 'center', gap: 10, padding: 18, borderRadius: 20, borderWidth: 1 },
  heroText: { fontSize: 13.5, lineHeight: 21, fontFamily: fonts.medium, textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontSize: 14, lineHeight: 20, fontFamily: fonts.bold },
  hint: { fontSize: 12.5, lineHeight: 18, fontFamily: fonts.medium },
});
