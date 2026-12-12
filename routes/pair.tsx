import { useState } from 'react';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppButton } from '../src/ui/AppSurface';
import { Card, Field, useKit } from '../src/ui/AppKit';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { Page } from '../src/va/Page';
import { Hero } from '../src/va/Hero';
import { getStatus, pair } from '../modules/va-bridge';
import { va } from '../src/va/api';
import { SERVER } from '../src/va/config';

export default function PairScreen() {
  const { bn } = useKit();
  const { showSnackbar } = useAppFeedback();
  const [code, setCode] = useState('');
  const [name, setName] = useState(bn ? 'আমার ফোন' : 'My phone');
  const [busy, setBusy] = useState(false);
  // M021: this phone is already paired — the screen now makes a code for a NEW phone instead of asking for one.
  const paired = getStatus().paired;
  const [newCode, setNewCode] = useState('');
  const [genBusy, setGenBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      const r = await pair(SERVER, code, name);
      if (r.ok) { showSnackbar(bn ? 'ফোন যুক্ত হয়েছে' : 'Phone connected', 'success'); router.replace('/lock-setup' as never); }
      else showSnackbar(r.error ?? (bn ? 'যুক্ত হয়নি, কোডটা দেখে আবার চেষ্টা করুন' : 'Could not connect — check the code and try again'), 'danger');
    } catch {
      showSnackbar(bn ? 'যুক্ত করা গেল না। অ্যাপ বন্ধ করে আবার খুলে চেষ্টা করুন।' : 'Connecting failed. Close and reopen the app and try again; if it still fails, clear the app data in phone settings', 'danger');
    } finally { setBusy(false); }
  };

  const makeCode = async () => {
    setGenBusy(true);
    try {
      const r = await va.createPairCode();
      setNewCode(r.code);
    } catch {
      showSnackbar(bn ? 'কোড বানানো গেল না — পরে আবার চেষ্টা করুন' : 'Could not make a code — try again later', 'danger');
    } finally { setGenBusy(false); }
  };

  if (paired) {
    return (
      <Page title={bn ? 'কোড দিয়ে যুক্ত করুন' : 'Pair with a code'} subtitle={bn ? 'নতুন ফোন যুক্ত করুন' : 'Connect a new phone'} back={bn ? 'লগইন' : 'Sign in'} bottomPadding={48}>
        <Hero icon="link-variant" eyebrow={bn ? 'এই ফোন যুক্ত আছে' : 'This phone is connected'} title={bn ? 'নতুন ফোনের জন্য কোড বানান' : 'Make a code for a new phone'} subtitle={bn ? 'নতুন ফোনে এই একই পাতা খুলে নিচের কোডটি লিখুন।' : 'On the new phone, open this same page and type the code below.'} />
        <Card icon="key-outline" title={bn ? 'নতুন ফোনের কোড' : 'Code for the new phone'}>
          <Text style={{ lineHeight: 24 }}>
            {bn
              ? '“কোড বানান” চাপলে ৮ অক্ষরের একটি কোড আসবে। কোডটি ১০ মিনিট চলবে এবং একবারই ব্যবহার করা যাবে — নতুন ফোনে লিখেই “যুক্ত করুন” চাপুন।'
              : 'Press “Make a code” to get an 8-character code. It works for 10 minutes, once — type it on the new phone and press Connect.'}
          </Text>
          {newCode ? <Text style={{ fontSize: 28, fontWeight: '800', letterSpacing: 4, marginTop: 12 }}>{newCode}</Text> : null}
        </Card>
        <AppButton label={bn ? 'কোড বানান' : 'Make a code'} icon="key-outline" loading={genBusy} onPress={() => void makeCode()} />
      </Page>
    );
  }

  return (
    <Page title={bn ? 'কোড দিয়ে যুক্ত করুন' : 'Pair with a code'} subtitle={bn ? 'নতুন ফোন যুক্ত করুন' : 'Connect a new phone'} back={bn ? 'লগইন' : 'Sign in'} bottomPadding={48}>
      <Hero icon="link-variant" eyebrow={bn ? 'নতুন ফোন' : 'New phone'} title={bn ? 'কোড দিয়ে এই ফোন যুক্ত করুন' : 'Connect this phone with a code'} subtitle={bn ? 'কী করবেন: নিচের ধাপে কোড এনে এখানে লিখুন, তারপর “যুক্ত করুন” চাপুন।' : 'Get the code as below, type it here, then press Connect.'} />
      <Card icon="key-outline" title={bn ? 'কীভাবে কোড পাবেন' : 'How to get the code'}>
        <Text style={{ lineHeight: 24 }}>
          {bn
            ? '১. আপনার আগের জোড়া ফোনে এই একই পাতা (“কোড দিয়ে যুক্ত করুন”) খুলুন।\n২. “কোড বানান” চাপুন — ৮ অক্ষরের কোড দেখাবে।\n৩. সেই কোড নিচে লিখুন। কোডটি ১০ মিনিট চলবে এবং একবারই ব্যবহার করা যাবে।'
            : '1. On your already-paired phone, open this same page (“Pair with a code”).\n2. Press “Make a code” — it shows an 8-character code.\n3. Type that code below. It works for 10 minutes, once.'}
        </Text>
      </Card>
      <Card>
        <Field label={bn ? 'যুক্ত করার কোড' : 'Connecting code'} value={code} onChangeText={(v) => setCode(v.toUpperCase())} placeholder="ABCD2345" autoFocus />
        <Field label={bn ? 'এই ফোনের নাম' : 'Name for this phone'} value={name} onChangeText={setName} />
      </Card>
      <AppButton label={bn ? 'যুক্ত করুন' : 'Connect'} icon="link-variant" loading={busy} disabled={code.trim().length < 6} onPress={() => void submit()} />
    </Page>
  );
}
