import { leagueInviteQuery } from './league-invite.ts';

export function hasWhatsAppNumber(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const number = value.replace(/[\s().-]/g, '');
  return /^\+[1-9]\d{7,14}$/.test(number) || /^[6-9]\d{9}$/.test(number);
}

export function needsDateOfBirth(user: { dateOfBirth?: string | null }): boolean {
  return typeof user.dateOfBirth !== 'string' || user.dateOfBirth.length === 0;
}

export function needsRequiredProfile(user: {
  dateOfBirth?: string | null;
  phoneNumber?: string | null;
}) {
  return needsDateOfBirth(user) || !hasWhatsAppNumber(user.phoneNumber);
}

export function signedInDestination(
  user: { dateOfBirth?: string | null; phoneNumber?: string | null },
  search = '',
) {
  const invite = leagueInviteQuery(search);
  if (needsDateOfBirth(user)) return '/profile/date-of-birth' + invite;
  if (!hasWhatsAppNumber(user.phoneNumber)) return '/profile/complete' + invite;
  return invite ? '/leagues' + invite : '/dashboard';
}
