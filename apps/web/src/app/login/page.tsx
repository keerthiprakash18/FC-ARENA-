'use client';

import { leagueInviteQuery } from '@/lib/league-invite';
import { captureGrowthAttributionFromSearch } from '@/lib/growth-attribution';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FormEvent, useEffect, useState } from 'react';
import { AuthCard } from '@/components/auth/auth-card';
import { FcNotice } from '@/components/fc/fc-ui';
import { FcIcon } from '@/components/fc/fc-icons';
import { apiRequest } from '@/lib/api';
import {SocialSignIn} from '@/components/auth/social-sign-in';
import {signedInDestination} from '@/lib/required-profile';
import {
  establishLoginSession,
} from '@/lib/auth-client';
import {
  applyThemePreference,
  type ThemePreference,
} from '@/lib/theme';

function initialRegistrationNotice(): string {
  if (typeof window === 'undefined') {
    return '';
  }

  try { return sessionStorage.getItem('fc_auth_registration_notice') ?? ''; }
  catch { return ''; }
}

export default function LoginPage() {
  const router = useRouter();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [ready, setReady] = useState(false);
  useEffect(() => {
    captureGrowthAttributionFromSearch(window.location.search);
    setNotice(initialRegistrationNotice());
    setReady(true);
  }, []);
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setLoading(true);

    const form = new FormData(event.currentTarget);

    const identifier =
      String(
        form.get(
          'identifier',
        ) ?? '',
      )
        .normalize(
          'NFKC',
        )
        .replace(
          /[\u200B-\u200D\uFEFF]/g,
          '',
        )
        .trim();

    try {
      const response =
        await apiRequest<{
          success: true;
          data: {
            accessToken: string;
            expiresIn: number;

            user: {
              dateOfBirth?: string | null;
              phoneNumber?: string | null;
              themePreference:
                ThemePreference;
            };
          };
          error: null;
        }>(
          '/auth/login',
          {
            method:
              'POST',
            body:
              JSON.stringify({
                identifier,
                password:
                  String(
                    form.get(
                      'password',
                    ) ?? '',
                  ),
              }),
          },
        );

      establishLoginSession(
        response.data.accessToken,
        response.data.expiresIn,
        response.data.user as unknown as Parameters<typeof establishLoginSession>[2],
      );

      applyThemePreference(
        response.data.user
          .themePreference,
      );

      router.replace(signedInDestination(response.data.user,window.location.search));
      try {
        sessionStorage.removeItem(
          'fc_auth_registration_notice',
        );
      } catch { /* Storage may be unavailable in restricted contexts. */ }

      setNotice('');

    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Login failed.',
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthCard
      eyebrow="PLAYER ACCESS"
      title="Enter the arena"
      description="Sign in to your FC ARENA account."
    >
      <form className="auth-form" method="post" onSubmit={submit}>
        <div className="field">
          <label htmlFor="auth-identifier">Email or Game Name</label>
          <div className="auth-input-wrap">
          <span className="auth-input-icon" aria-hidden="true"><FcIcon name="profile" size={18} /></span>
          <input
            id="auth-identifier"
            name="identifier"
            type="text"
            inputMode="text"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-describedby="auth-identifier-hint"
            placeholder="you@example.com or your IGN"
            required
          />
          </div>
          <p id="auth-identifier-hint" className="theme-secondary-text text-xs leading-5">Game Name must match your player profile.</p>
        </div>

        <div className="field auth-password-field">
          <div className="auth-password-label">
            <label htmlFor="auth-password">Password</label>
          </div>
          <div className="relative">
            <span className="auth-input-icon" aria-hidden="true"><FcIcon name="lock" size={18} /></span>
            <input
              id="auth-password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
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
          <Link className="text-link inline-flex min-h-11 items-center text-sm" href="/forgot-password">Forgot password?</Link>
        </div>

        <FcNotice>{notice}</FcNotice>
        <FcNotice tone="error">{error}</FcNotice>

        <button
          className="primary-button"
          type="submit"
          disabled={!ready || loading}
          aria-busy={loading}
        >
          <span className="login-button-content">
            {loading ? (
              <>
                <span
                  className="login-spinner"
                  aria-hidden="true"
                />
                Signing in...
              </>
            ) : (
              <>Sign In<span aria-hidden="true"><FcIcon name="chevronRight" size={18} /></span></>
            )}
          </span>
        </button>
      </form>
      <noscript><p className="mt-4 text-sm">Enable JavaScript to sign in securely to FC ARENA.</p></noscript>

      <SocialSignIn/>

      <div className="link-row">
        New player?{' '}
        <Link className="text-link" href="/register" onClick={event => {
          const invite = leagueInviteQuery(window.location.search);
          if (invite) {
            event.preventDefault();
            router.push(`/register${invite}`);
          }
        }}>
          Create account
        </Link>
      </div>
    </AuthCard>
  );
}
