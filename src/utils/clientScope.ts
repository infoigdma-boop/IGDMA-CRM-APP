import type { CrmUser } from '../types/crm';

/**
 * Resolves all client workspace IDs accessible by a Client user, always
 * falling back cleanly to their personal `cli_<uid>` workspace when
 * organization client IDs are not yet assigned.
 */
export function getEffectiveClientIds(
  profile: Pick<CrmUser, 'uid' | 'role' | 'clientIds'> | null | undefined,
): string[] {
  if (!profile) return [];
  const raw = Array.isArray(profile.clientIds)
    ? profile.clientIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    : [];
  if (profile.role !== 'Client') {
    return Array.from(new Set(raw)).slice(0, 10);
  }
  const merged = new Set<string>(raw);
  if (profile.uid) {
    merged.add(`cli_${profile.uid}`);
  }
  return Array.from(merged).slice(0, 10);
}
