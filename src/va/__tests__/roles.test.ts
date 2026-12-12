import { describe, expect, it } from '@jest/globals';
import { activeRoleIds, activeRoleNames, rolePatch, toggleRole } from '../roles';
import type { CustomRole } from '../api';

const ROLES: CustomRole[] = [
  { id: 'personal_secretary', name: 'ব্যক্তিগত সচিব', tone: 'warm', auto_level: 'balanced', instruction: 'ক', builtin: true },
  { id: 'shop_manager', name: 'দোকান ও ব্যবসা ম্যানেজার', tone: 'formal', auto_level: 'high', instruction: 'খ', builtin: true },
  { id: 'urgent_only', name: 'শুধু জরুরি ফিল্টার', tone: 'short', auto_level: 'low', instruction: 'গ', builtin: true },
];

describe('সহকারীর ভূমিকা — একসঙ্গে একাধিক চালু', () => {
  it('পুরনো তথ্য (শুধু active_role) আগের মতোই একটা চালু দেখায়', () => {
    expect(activeRoleIds({ active_role: 'shop_manager', custom_roles: ROLES })).toEqual(['shop_manager']);
    expect(activeRoleIds({ custom_roles: ROLES })).toEqual(['personal_secretary']);
  });

  it('দুটি/তিনটি/সবগুলো একসঙ্গে চালু থাকে', () => {
    const c = { active_role: 'personal_secretary', active_roles: ['personal_secretary', 'shop_manager', 'urgent_only'], custom_roles: ROLES };
    expect(activeRoleIds(c)).toEqual(['personal_secretary', 'shop_manager', 'urgent_only']);
    expect(activeRoleNames(c)).toBe('ব্যক্তিগত সচিব + দোকান ও ব্যবসা ম্যানেজার + শুধু জরুরি ফিল্টার');
  });

  it('মুছে যাওয়া/অজানা ভূমিকা বাদ যায়, তালিকা খালি হয় না', () => {
    expect(activeRoleIds({ active_roles: ['gone', 'shop_manager', 'shop_manager'], custom_roles: ROLES })).toEqual(['shop_manager']);
    expect(activeRoleIds({ active_role: 'shop_manager', active_roles: ['gone'], custom_roles: ROLES })).toEqual(['shop_manager']);
  });

  it('একটা চালু করলে বাকিগুলো বন্ধ হয় না; একটা বন্ধ করলেও বাকিগুলো থাকে', () => {
    expect(toggleRole(['personal_secretary'], 'shop_manager')).toEqual({ ids: ['personal_secretary', 'shop_manager'], blockedLast: false });
    expect(toggleRole(['personal_secretary', 'shop_manager', 'urgent_only'], 'shop_manager').ids)
      .toEqual(['personal_secretary', 'urgent_only']);
  });

  it('শেষ চালু ভূমিকাটি বন্ধ করা যায় না', () => {
    expect(toggleRole(['shop_manager'], 'shop_manager')).toEqual({ ids: ['shop_manager'], blockedLast: true });
  });

  it('সার্ভারে নতুন তালিকার সঙ্গে প্রথমটি পুরনো নামেও যায়', () => {
    expect(rolePatch(['shop_manager', 'urgent_only'])).toEqual({ active_roles: ['shop_manager', 'urgent_only'], active_role: 'shop_manager' });
  });
});
