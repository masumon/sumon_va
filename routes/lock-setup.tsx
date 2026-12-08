import { useEffect, useState } from 'react';
import { router } from 'expo-router';
import * as LocalAuthentication from 'expo-local-authentication';
import { AppText as Text } from '../src/ui/AppText';
import { AppButton } from '../src/ui/AppSurface';
import { Card, Field, ToggleRow, useKit } from '../src/ui/AppKit';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { useAppPreferences } from '../src/app/AppPreferences';
import { Page } from '../src/va/Page';
import { Hero } from '../src/va/Hero';
import { SERVER } from '../src/va/config';
import { passkeyRegister } from '../modules/va-bridge';

/** Right after sign-in: lock the app with a PIN (and the fingerprint/face the phone already has). Skippable, but recommended. */
export default function LockSetupScreen() {
  const { bn, colors } = useKit();
  const p = useAppPreferences();
  const { showSnackbar } = useAppFeedback();
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [bio, setBio] = useState<boolean | null>(null);
  useEffect(() => {
    void (async () => setBio((await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync())))();
  }, []);

  const [pkBusy, setPkBusy] = useState(false);
  const makePasskey = async () => {
    setPkBusy(true);
    try {
      const r = await passkeyRegister(SERVER);
      if (r.ok) showSnackbar(bn ? 'হয়ে গেছে ✓' : 'Done ✓', 'success');
      else if (!r.cancelled) showSnackbar(r.error || (bn ? 'বানানো যায়নি, আবার চেষ্টা করুন' : 'Could not create it, please try again'), 'danger');
    } catch { showSnackbar(bn ? 'বানানো যায়নি, আবার চেষ্টা করুন' : 'Could not create it, please try again', 'danger'); } finally { setPkBusy(false); }
  };

  const ok = pin.length >= 4 && pin === again;
  const save = async () => {
    await p.setAppLockPin(pin);
    showSnackbar(bn ? 'অ্যাপের তালা চালু হয়েছে' : 'App lock is on', 'success');
    router.replace('/tour' as never);
  };

  return (
    <Page title={bn ? 'অ্যাপের তালা' : 'App lock'} subtitle={bn ? 'PIN দিয়ে সুরক্ষা' : 'Protected with a PIN'} bottomPadding={48}>
      <Hero icon="cellphone-lock" eyebrow={bn ? 'সুরক্ষা' : 'Safety'} title={bn ? 'আপনার বার্তা শুধু আপনিই দেখবেন' : 'Only you can see your messages'} subtitle={bn ? 'কী করবেন: একটি PIN ঠিক করুন। অ্যাপ খুলতে প্রতিবার এই PIN বা আঙুলের ছাপ লাগবে।' : 'Set a PIN. Opening the app will need this PIN or your fingerprint.'} />
      <Card icon="lock-outline" title={bn ? 'PIN ঠিক করুন' : 'Set a PIN'}>
        <Text style={{ opacity: 0.75, marginBottom: 6 }}>{bn ? '৪ থেকে ৮ সংখ্যার একটি PIN দিন। PIN লেখার সময় দেখা যাবে না।' : 'A 4–8 digit PIN, needed each time the app opens.'}</Text>
        <Field label="PIN" value={pin} onChangeText={(v) => setPin(v.replace(/\D/g, '').slice(0, 8))} keyboardType="numeric" secure autoFocus />
        <Field label={bn ? 'একই PIN আবার লিখুন' : 'Repeat the PIN'} value={again} onChangeText={(v) => setAgain(v.replace(/\D/g, '').slice(0, 8))} keyboardType="numeric" secure />
        {again.length > 0 && pin !== again ? <Text style={{ color: colors.danger, marginTop: 6, fontWeight: '700' }}>{bn ? 'দুটো PIN মিলছে না, আবার লিখুন' : 'The two PINs do not match'}</Text> : null}
      </Card>
      <Card>
        <ToggleRow icon="fingerprint" label={bn ? 'আঙুলের ছাপ বা মুখ দিয়ে খোলা' : 'Open with fingerprint / face'}
          hint={bio === false ? (bn ? 'এই ফোনে আঙুলের ছাপ বা ফেস আনলক সেট করা নেই। আগে ফোনের সেটিংসে গিয়ে সেট করুন।' : 'No fingerprint or face is set up on this phone yet.') : (bn ? 'PIN চালু থাকলে ফোনের আঙুলের ছাপ বা ফেস আনলকও কাজ করবে।' : 'With a PIN on, the phone’s own fingerprint/face works too.')}
          value={bio === true && p.appLockEnabled} onChange={() => { /* biometrics follow the PIN lock automatically */ }} />
      </Card>
      <Card icon="fingerprint" title={bn ? 'আঙুলের ছাপ দিয়ে ঢোকা (না করলেও চলবে)' : 'Fingerprint sign-in (optional)'}>
        <Text style={{ opacity: 0.75, marginBottom: 8 }}>{bn ? 'একবার চালু করে নিলে পরের বার আঙুলের ছাপ বা মুখ দিয়েই ঢুকতে পারবেন।' : 'Create a passkey on this phone (next time you sign in with fingerprint/face)'}</Text>
        <AppButton variant="secondary" icon="fingerprint" loading={pkBusy} label={bn ? 'এই ফোনে চালু করুন' : 'Turn it on for this phone'} accessibilityLabel={bn ? 'আঙুলের ছাপ দিয়ে ঢোকা এই ফোনে চালু করুন' : 'Turn on fingerprint sign-in for this phone'} onPress={() => void makePasskey()} />
      </Card>
      <AppButton label={bn ? 'তালা চালু করুন' : 'Turn on the lock'} icon="shield-lock-outline" disabled={!ok} onPress={() => void save()} />
      <AppButton variant="ghost" label={bn ? 'এখন নয়' : 'Not now'} onPress={() => router.replace('/tour' as never)} />
    </Page>
  );
}
