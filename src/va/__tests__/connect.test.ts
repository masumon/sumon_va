import { describe, expect, test } from '@jest/globals';
import type { BridgeStatus } from '../../../modules/va-bridge';
import type { ChannelsInfo } from '../api';
import { computeChecks, guideFor } from '../connect';
import { moduleByKey } from '../modules';

const bridge = { packages: [] } as unknown as BridgeStatus;

function channels(tg: Partial<ChannelsInfo['telegram']>, enabled = true): ChannelsInfo {
  return {
    kill_switch_on: false,
    limits: { urgent_per_day: 0, quiet_from: '', quiet_to: '', quiet_urgent_only: false },
    channels: [],
    settings: { telegram: { enabled, auto: false }, device: { enabled: false, auto_sms: false } },
    telegram: { configured: false, owner_set: false, secret_set: false, ...tg },
    devices: [],
  } as ChannelsInfo;
}

describe('telegram connect guide', () => {
  const mod = moduleByKey('telegram')!;

  test('steps tell the owner to paste the key and id in the app, not a setup guide', () => {
    const guide = guideFor(mod);
    const bn = guide.stepsBn.join(' ');
    expect(bn).toContain('@BotFather');
    expect(bn).toContain('ঘরে বসান');
    expect(bn).toContain('/id');
    expect(bn).not.toContain('সেটআপের নির্দেশ');
    expect(bn).not.toContain('Render');
  });

  test('checks point at the paste boxes when token/owner are missing', () => {
    const checks = computeChecks(mod, { bridge, channels: channels({}), received: 0, installed: () => true });
    const token = checks.find((c) => c.key === 'token')!;
    const owner = checks.find((c) => c.key === 'owner')!;
    expect(token.ok).toBe(false);
    expect(token.hintBn).toContain('সংযোগ করুন');
    expect(owner.ok).toBe(false);
    expect(owner.hintBn).toContain('/id');
  });

  test('checks go green with bot, webhook, owner and switch on', () => {
    const checks = computeChecks(mod, {
      bridge,
      channels: channels({ configured: true, owner_set: true, secret_set: true, bot: 'SumonVA_bot', url: 'https://x/telegram/webhook' }),
      received: 1,
      installed: () => true,
    });
    expect(checks.every((c) => c.ok)).toBe(true);
    expect(checks.find((c) => c.key === 'token')!.hintBn).toContain('@SumonVA_bot');
  });
});
