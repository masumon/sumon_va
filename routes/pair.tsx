import { useState } from 'react';
import { router } from 'expo-router';
import { AppText as Text } from '../src/ui/AppText';
import { AppButton } from '../src/ui/AppSurface';
import { Card, Field, useKit } from '../src/ui/AppKit';
import { useAppFeedback } from '../src/ui/AppFeedback';
import { Page } from '../src/va/Page';
import { Hero } from '../src/va/Hero';
import { pair } from '../modules/va-bridge';
import { SERVER } from '../src/va/config';

export default function PairScreen() {
  const { bn } = useKit();
  const { showSnackbar } = useAppFeedback();
  const [code, setCode] = useState('');
  const [name, setName] = useState(bn ? 'আমার ফোন' : 'My phone');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      const r = await pair(SERVER, code, name);
      if (r.ok) { showSnackbar(bn ? 'ফোন যুক্ত হয়েছে' : 'Phone connected', 'success'); router.replace('/lock-setup' as never); }
      else showSnackbar(r.error ?? (bn ? 'যুক্ত হয়নি, কোডটা দেখে আবার চেষ্টা করুন' : 'Could not connect — check the code and try again'), 'danger');
    } catch {
      showSnackbar(bn ? 'যুক্ত করা গেল না। অ্যাপ বন্ধ করে আবার খুলে চেষ্টা করুন।' : 'Pairing failed. Close and reopen the app and try again; if it still fails, clear the app data in phone settings', 'danger');
    } finally { setBusy(false); }
  };

  return (
    <Page title={bn ? 'কোড দিয়ে যুক্ত করুন' : 'Pair with a code'} subtitle={bn ? 'নতুন ফোন যুক্ত করুন' : 'Connect a new phone'} back={bn ? 'লগইন' : 'Sign in'} bottomPadding={48}>
      <Hero icon="link-variant" eyebrow={bn ? 'নতুন ফোন' : 'New phone'} title={bn ? 'কোড দিয়ে এই ফোন যুক্ত করুন' : 'Connect this phone with a code'} subtitle={bn ? 'কী করবেন: নিচের ধাপে কোড এনে এখানে লিখুন, তারপর “যুক্ত করুন” চাপুন।' : 'Get the code as below, type it here, then press Connect.'} />
      <Card icon="key-outline" title={bn ? 'কীভাবে কোড পাবেন' : 'How to get the code'}>
        <Text style={{ lineHeight: 24 }}>
          {bn
            ? '১. কম্পিউটার বা অন্য ফোনে আপনার ওয়েবসাইটে লগইন করুন।\n২. “সুমনের ভার্চুয়াল সহকারী” পেজে গিয়ে “ফোন জোড়া লাগান” বোতাম চাপুন।\n৩. ৮ অক্ষরের যে কোড দেখাবে, নিচে লিখুন। কোডটি ১০ মিনিট চলবে এবং একবারই ব্যবহার করা যাবে।'
            : '1. Sign in to your admin on a computer or another phone.\n2. Open the “Sumon’s Virtual Assistant” page → press “Pair a phone”.\n3. Type the 8-character code below. It works for 10 minutes, once.'}
        </Text>
      </Card>
      <Card>
        <Field label={bn ? 'যুক্ত করার কোড' : 'Pairing code'} value={code} onChangeText={(v) => setCode(v.toUpperCase())} placeholder="ABCD2345" autoFocus />
        <Field label={bn ? 'এই ফোনের নাম' : 'Name for this phone'} value={name} onChangeText={setName} />
      </Card>
      <AppButton label={bn ? 'যুক্ত করুন' : 'Connect'} icon="link-variant" loading={busy} disabled={code.trim().length < 6} onPress={() => void submit()} />
    </Page>
  );
}
