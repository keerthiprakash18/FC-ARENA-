'use client';

import { leagueInviteQuery } from '@/lib/league-invite';
import { captureGrowthAttributionFromSearch } from '@/lib/growth-attribution';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useState } from 'react';
import { AuthCard } from '@/components/auth/auth-card';
import { FcNotice } from '@/components/fc/fc-ui';
import { apiRequest, ApiError } from '@/lib/api';
import { todayForBirthDate } from '@/lib/date-of-birth';
import {SocialSignIn} from '@/components/auth/social-sign-in';

interface RegisterResponse {
  success: true;
  data: {
    message: string;
    player: {
      playerCode: string;
    };
  };
}

const EXISTING_ACCOUNT_CONFLICT_CODES = new Set([
  'EMAIL_TAKEN',
  'PHONE_NUMBER_TAKEN',
  'INGAME_NAME_TAKEN',
  'REGISTRATION_CONFLICT',
]);

export default function RegisterPage() {
  const router = useRouter();
  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [referralCode, setReferralCode] = useState('');
  const [utm, setUtm] = useState<{ utmSource?: string; utmMedium?: string; utmCampaign?: string }>({});

  const [inviteSuffix, setInviteSuffix] = useState('');

  useEffect(() => {
    const captured = captureGrowthAttributionFromSearch(window.location.search);
    if (captured.referralCode) setReferralCode(captured.referralCode);
    setInviteSuffix(leagueInviteQuery(window.location.search));
    setUtm({
      utmSource: captured.utmSource,
      utmMedium: captured.utmMedium,
      utmCampaign: captured.utmCampaign,
    });
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setErrorCode('');

    const form = new FormData(event.currentTarget);

    const payload = {
      fullName: String(form.get('fullName') ?? '').trim(),
      dateOfBirth: String(form.get('dateOfBirth') ?? '').trim(),
      email: String(form.get('email') ?? '')
        .trim()
        .toLowerCase(),
      phoneNumber: String(form.get('phoneNumber') ?? '').trim(),
      inGameName: String(form.get('inGameName') ?? '').trim(),
      gameUid: String(form.get('gameUid') ?? '').trim() || undefined,
      password: String(form.get('password') ?? ''),
      confirmPassword: String(form.get('confirmPassword') ?? ''),
      referralCode: referralCode.trim().toUpperCase() || undefined,
      ...utm,
    };

    if (payload.password !== payload.confirmPassword) {
      setError('Password and confirm password do not match.');
      return;
    }

    setLoading(true);

    try {
      const result = await apiRequest<RegisterResponse>('/auth/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      try {
        sessionStorage.setItem(
          'fc_auth_registration_notice',
          result.data.message,
        );
      } catch { /* Storage may be unavailable in restricted contexts. */ }

      router.push(`/login${leagueInviteQuery(window.location.search)}`);
    } catch (err) {
      setErrorCode(err instanceof ApiError ? err.code : '');
      setError(
        err instanceof Error
          ? err.message
          : 'Registration failed.',
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthCard
      wide
      eyebrow="PLAYER REGISTRATION"
      title="Join FC ARENA"
      description="Create your permanent FC ARENA player identity."
    >
      <form className="auth-form" method="post" onSubmit={submit}>
        <div className="form-grid">
        <div className="field">
          <label htmlFor="auth-fullName">Full Name</label>
          <input id="auth-fullName" name="fullName" autoComplete="name" required />
        </div>

        <div className="field">
          <label htmlFor="auth-email">Email</label>
          <input id="auth-email" name="email" type="email" autoComplete="email" required />
        </div>
        </div>

        <div className="form-grid">
        <div className="field">
          <label htmlFor="auth-dateOfBirth">Date of birth</label>
          <input id="auth-dateOfBirth" name="dateOfBirth" type="date" autoComplete="bday" min="1900-01-01" max={todayForBirthDate()} required />
          <p className="theme-muted text-sm">Used for birthday wishes. It stays private and is not shown on public profiles.</p>
        </div>
        <div className="field">
          <label htmlFor="auth-phoneNumber">WhatsApp number</label>
          <input id="auth-phoneNumber" name="phoneNumber" type="tel" autoComplete="tel" placeholder="+91 98765 43210" minLength={8} maxLength={30} required />
          <p className="theme-muted text-sm">Required private account contact. It is not automatically shared with other players.</p>
        </div>
        </div>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="auth-inGameName">In-Game Name</label>
            <input id="auth-inGameName" name="inGameName" required />
          </div>

          <div className="field">
            <label htmlFor="auth-gameUid">Game UID</label>
            <input id="auth-gameUid" name="gameUid" />
          </div>
        </div>

        <div className="field">
          <label htmlFor="auth-referralCode">Referral Code (optional)</label>
          <input
            id="auth-referralCode"
            name="referralCode"
            value={referralCode}
            onChange={(event) => setReferralCode(event.target.value.toUpperCase())}
            placeholder="e.g. FCA-0001"
            maxLength={32}
            autoCapitalize="characters"
          />
          {referralCode.trim() ? (
            <p className="text-xs font-semibold text-emerald-400">
              Referral code applied — you&apos;ll earn 25 welcome Arena Coins on signup!
            </p>
          ) : (
            <p className="theme-muted text-sm">
              Have a friend&apos;s player code? Enter it to claim welcome Arena Coins.
            </p>
          )}
        </div>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="auth-password">Password</label>
            <div className="relative">
              <input
                id="auth-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                required
                minLength={8}
                pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9]).{8,}"
                title="Use at least 8 characters with uppercase, lowercase and a number."
                style={{ paddingRight: '5rem' }}
              />
              <button
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                aria-pressed={showPassword}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-black text-sky-500 transition hover:text-sky-300"
              >
                {showPassword ? 'Hide' : 'Show'}
              </button>
            </div>
            <p className="mt-2 text-xs leading-5 text-[var(--theme-text-secondary)]">
              Must be at least 8 characters with one uppercase letter, one lowercase letter and one number. Maximum 72 UTF-8 bytes.
            </p>
          </div>

          <div className="field">
            <label htmlFor="auth-confirmPassword">Confirm Password</label>
            <div className="relative">
              <input
                id="auth-confirmPassword"
                name="confirmPassword"
                type={showConfirmPassword ? 'text' : 'password'}
                autoComplete="new-password"
                required
                style={{ paddingRight: '5rem' }}
              />
              <button
                type="button"
                onClick={() =>
                  setShowConfirmPassword((value) => !value)
                }
                aria-pressed={showConfirmPassword}
                aria-label={
                  showConfirmPassword
                    ? 'Hide confirm password'
                    : 'Show confirm password'
                }
                className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-black text-sky-500 transition hover:text-sky-300"
              >
                {showConfirmPassword ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>
        </div>

        <FcNotice tone="error">
          {error ? (
            <div className="space-y-2">
              <p>{error}</p>
              {EXISTING_ACCOUNT_CONFLICT_CODES.has(errorCode) ? (
                <div className="flex flex-wrap gap-3 text-xs font-semibold">
                  <Link className="underline underline-offset-2" href={`/login${inviteSuffix}`}>
                    Sign in to existing account
                  </Link>
                  <Link className="underline underline-offset-2" href="/forgot-password">
                    Forgot password?
                  </Link>
                </div>
              ) : null}
            </div>
          ) : null}
        </FcNotice>

        <button
          className="primary-button"
          type="submit"
          disabled={loading}
          aria-busy={loading}
        >
          {loading ? 'Creating player...' : 'Create Player Account'}
        </button>
      </form>

      <SocialSignIn/>

      <div className="link-row">
        Already registered?{' '}
        <Link className="text-link" href={`/login${inviteSuffix}`}>
          Sign in
        </Link>
      </div>
    </AuthCard>
  );
}
