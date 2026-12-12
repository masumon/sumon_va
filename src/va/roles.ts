import type { AssistantConfig, CustomRole } from './api';

/**
 * সহকারীর ভূমিকা — একসঙ্গে একাধিক চালু রাখা যায় (দুটি, তিনটি বা সবগুলোই)।
 * নতুন সংরক্ষণ: active_roles = চালু ভূমিকার তালিকা; active_role = প্রথমটি
 * (পুরনো সংস্করণের জন্য)। পুরনো তথ্যে active_roles নেই — তখন active_role-ই
 * একমাত্র চালু ভূমিকা, আগের মতোই। অন্তত একটি ভূমিকা সবসময় চালু থাকবে।
 */

type RoleConfig = Pick<AssistantConfig, 'active_role' | 'active_roles' | 'custom_roles'>;

export function activeRoleIds(c: RoleConfig | null | undefined): string[] {
  const roles = c?.custom_roles ?? [];
  const known = new Set(roles.map((r) => r.id));
  const picked = (c?.active_roles ?? []).filter((id, i, all) => known.has(id) && all.indexOf(id) === i);
  if (picked.length) return picked;
  if (c?.active_role && known.has(c.active_role)) return [c.active_role];
  return roles[0] ? [roles[0].id] : [];
}

export function activeRoles(c: RoleConfig | null | undefined): CustomRole[] {
  const byId = new Map((c?.custom_roles ?? []).map((r) => [r.id, r]));
  return activeRoleIds(c).flatMap((id) => {
    const r = byId.get(id);
    return r ? [r] : [];
  });
}

/** চালু ভূমিকার নাম এক লাইনে: "ব্যক্তিগত সচিব + দোকান ও ব্যবসা ম্যানেজার" */
export function activeRoleNames(c: RoleConfig | null | undefined): string {
  return activeRoles(c).map((r) => r.name).join(' + ');
}

/**
 * একটি ভূমিকা চালু/বন্ধ করা — বাকিগুলো যেমন আছে তেমনই থাকে।
 * শেষ চালু ভূমিকাটি বন্ধ করা যায় না (blockedLast = true, তালিকা বদলায় না)।
 */
export function toggleRole(ids: string[], id: string): { ids: string[]; blockedLast: boolean } {
  if (!ids.includes(id)) return { ids: [...ids, id], blockedLast: false };
  if (ids.length <= 1) return { ids, blockedLast: true };
  return { ids: ids.filter((x) => x !== id), blockedLast: false };
}

/** সার্ভারে পাঠানোর মতো করে: নতুন তালিকা + পুরনো সংস্করণের জন্য প্রথমটি। */
export function rolePatch(ids: string[]): { active_roles: string[]; active_role: string } {
  return { active_roles: ids, active_role: ids[0] ?? 'personal_secretary' };
}
