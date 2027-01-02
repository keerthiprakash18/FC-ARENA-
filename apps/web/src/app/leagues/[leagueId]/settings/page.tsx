'use client';

import { useRecoverableLoad } from '@/lib/use-recoverable-load';

import { confirmAction, confirmNamedDeletion } from '@/components/fc/confirmation-provider';
import {
  useParams,
  useRouter,
} from 'next/navigation';
import {
  type FormEvent,
  useEffect,
  useRef,
  useState,
} from 'react';

import {
  AppShell,
} from '@/components/app/app-shell';

import {
  BackHeader,
} from '@/components/app/back-header';

import {
  FcCrest,
  FcLoadingScreen,
  FcErrorState,
  FcNotice,
  FcPanel,
  FcStatusBadge,
} from '@/components/fc/fc-ui';

import {
  LeagueNavigation,
} from '@/components/leagues/league-navigation';

import {
  authenticatedRequest,
  authenticatedUpload,
  type CurrentUser,
  getCurrentUser,
  invalidateMyLeaguesCache,
} from '@/lib/auth-client';
import { prepareLogoUpload } from '@/lib/logo-upload';
import { copyToClipboard } from '@/lib/clipboard';


interface LeagueHome {
  id: string;
  name: string;
  code: string;
  logoUrl: string | null;
  description: string | null;
  region: string | null;
  rules: string | null;
  membershipType:
    | 'PRIMARY'
    | 'SECONDARY'
    | null;
  adminRole:
    | 'OWNER'
    | 'ADMIN'
    | null;
  isSuperAdmin?: boolean;
  canManageMembers?: boolean;
  canManageSettings?: boolean;
  pendingApplications: number;
}


interface Application {
  id: string;

  user: {
    id: string;
    fullName: string;

    player: {
      playerCode: string;
      identity: {
        inGameName: string;
      } | null;
    } | null;
  };
}


export default function LeagueSettingsPage() {
  const {
    leagueId,
  } =
    useParams<{
      leagueId:
        string;
    }>();

  const router =
    useRouter();

  const [
    user,
    setUser,
  ] =
    useState<CurrentUser | null>(
      null,
    );

  const [
    league,
    setLeague,
  ] =
    useState<LeagueHome | null>(
      null,
    );

  const [
    applications,
    setApplications,
  ] =
    useState<Application[]>(
      [],
    );
  const [loadedLeagueId, setLoadedLeagueId] = useState<string | null>(null);

  const logoInputRef =
    useRef<HTMLInputElement | null>(
      null,
    );

  const [
    logoBusy,
    setLogoBusy,
  ] = useState(false);

  const [
    logoProgress,
    setLogoProgress,
  ] = useState(0);

  const [leagueNameDraft, setLeagueNameDraft] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);

  const [
    busy,
    setBusy,
  ] =
    useState(false);

  const [
    message,
    setMessage,
  ] =
    useState('');

  const [
    error,
    setError,
  ] =
    useState('');


  async function load(signal?: AbortSignal) {
    const leagueResponse =
      await authenticatedRequest<any>(
        `/leagues/${leagueId}`, { signal },
      );

    const currentLeague:
      LeagueHome =
      leagueResponse
        .data
        .league;

    if (signal?.aborted) return;
    setLeague(currentLeague);
    setLeagueNameDraft(currentLeague.name);

    if (
      currentLeague.canManageMembers ?? Boolean(currentLeague.adminRole)
    ) {
      const response =
        await authenticatedRequest<any>(
          `/leagues/${leagueId}/applications`, { signal },
        );

      if (signal?.aborted) return;
      setApplications(
        response
          .data
          .applications,
      );
    } else setApplications([]);
    if (!signal?.aborted) setLoadedLeagueId(leagueId);
  }


  const initialLoad = useRecoverableLoad(async signal => {
    const current = await getCurrentUser({ signal });
    if (signal.aborted) return;
    setUser(current); await load(signal);
  }, leagueId);
  useEffect(() => {
    if (league?.id !== leagueId || loadedLeagueId !== leagueId || initialLoad.error || window.location.hash !== '#join-requests') return;
    const frame = requestAnimationFrame(() => document.getElementById('join-requests')?.scrollIntoView({ block: 'start' }));
    return () => cancelAnimationFrame(frame);
  }, [league?.id, leagueId, loadedLeagueId, initialLoad.error]);

  useEffect(() => {
    const canManageMembers =
      league?.canManageMembers ?? Boolean(league?.adminRole);
    if (league?.id !== leagueId || loadedLeagueId !== leagueId || !canManageMembers) return;

    let active = true;
    let pending = false;
    let controller: AbortController | null = null;
    const refreshApplications = async () => {
      if (pending || busy || document.visibilityState === 'hidden') return;
      pending = true;
      controller = new AbortController();
      try {
        const response = await authenticatedRequest<{
          data: { applications: Application[] };
        }>(`/leagues/${leagueId}/applications`, { signal: controller.signal });
        if (!active || controller.signal.aborted) return;
        setApplications(response.data.applications);
        setLeague((current) =>
          current?.id === leagueId
            ? { ...current, pendingApplications: response.data.applications.length }
            : current,
        );
      } catch {
        // Keep the last successful list; focus and the next interval retry it.
      } finally {
        pending = false;
      }
    };

    const timer = window.setInterval(() => void refreshApplications(), 20_000);
    window.addEventListener('focus', refreshApplications);
    document.addEventListener('visibilitychange', refreshApplications);
    return () => {
      active = false;
      controller?.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshApplications);
      document.removeEventListener('visibilitychange', refreshApplications);
    };
  }, [busy, league?.adminRole, league?.canManageMembers, league?.id, leagueId, loadedLeagueId]);

  async function uploadLeagueLogo(
    file: File,
  ) {
    const canManage =
      league?.canManageSettings ??
      Boolean(league?.adminRole);
    if (
      !canManage ||
      logoBusy
    ) {
      return;
    }

    setLogoBusy(true);
    setLogoProgress(0);
    setError('');
    setMessage('');

    try {
      const preparedFile =
        await prepareLogoUpload(
          file,
          {
            maxOutputBytes:
              4 * 1024 * 1024,
            maxDimension: 512,
            square: true,
            label: 'League logo',
          },
        );

      const body =
        new FormData();

      body.append(
        'image',
        preparedFile,
      );

      const response =
        await authenticatedUpload<{
          success: true;
          data: {
            message: string;
            logoUrl: string;
          };
          error: null;
        }>(
          `/leagues/${leagueId}/logo`,
          body,
          progress =>
            setLogoProgress(
              progress,
            ),
        );

      setLeague(
        current =>
          current
            ? {
                ...current,
                logoUrl:
                  response.data.logoUrl,
              }
            : current,
      );

      setLogoProgress(100);
      setMessage(
        response.data.message,
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to upload League logo.',
      );
    } finally {
      setLogoBusy(false);
    }
  }


  async function removeLeagueLogo() {
    if (
      !(league?.canManageSettings ?? Boolean(league?.adminRole)) ||
      !league?.logoUrl ||
      logoBusy
    ) {
      return;
    }

    if (
      !(await confirmAction({
        title:
          'Remove League logo?',
        description:
          'Remove the current League logo? You can upload a new one later.',
        confirmLabel:
          'Remove logo',
        destructive:
          true,
      }))
    ) {
      return;
    }

    setLogoBusy(true);
    setError('');
    setMessage('');

    try {
      const response =
        await authenticatedRequest<{
          success: true;
          data: {
            message: string;
            logoUrl: null;
          };
          error: null;
        }>(
          `/leagues/${leagueId}/logo`,
          {
            method:
              'DELETE',
          },
        );

      setLeague(
        current =>
          current
            ? {
                ...current,
                logoUrl: null,
              }
            : current,
      );

      setLogoProgress(0);
      setMessage(
        response.data.message,
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to remove League logo.',
      );
    } finally {
      setLogoBusy(false);
    }
  }


  async function renameLeague(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!league || !league.canManageSettings || renameBusy || busy) {
      return;
    }

    const trimmed = leagueNameDraft.trim();
    if (trimmed.length < 3 || trimmed.length > 120) {
      setError('League name must be between 3 and 120 characters.');
      setMessage('');
      return;
    }

    if (trimmed === league.name.trim()) {
      setLeagueNameDraft(league.name);
      return;
    }

    setRenameBusy(true);
    setError('');
    setMessage('');

    try {
      const response = await authenticatedRequest<{
        success: true;
        data: {
          message: string;
          league: {
            id: string;
            name: string;
            code: string;
            updatedAt: string;
          };
        };
        error: null;
      }>(`/leagues/${leagueId}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: trimmed }),
      });

      const updatedName = response.data.league.name;
      setLeague((current) =>
        current ? { ...current, name: updatedName } : current,
      );
      setLeagueNameDraft(updatedName);
      invalidateMyLeaguesCache();
      setMessage(response.data.message);
      router.refresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to rename League.',
      );
    } finally {
      setRenameBusy(false);
    }
  }


  async function copyCode() {
    if (!league) {
      return;
    }

    const copied = await copyToClipboard(league.code);
    if (copied) {
      setMessage('League Code copied.');
    } else {
      setError('Unable to copy League Code.');
    }
  }


  async function setPrimary() {
    setBusy(
      true,
    );

    setError(
      '',
    );

    try {
      const response =
        await authenticatedRequest<any>(
          `/leagues/${leagueId}/set-primary`,
          {
            method:
              'POST',
          },
        );

      setMessage(
        response.data.message,
      );
      await load();
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to update Primary League.',
      );
    } finally {
      setBusy(
        false,
      );
    }
  }


  async function leaveLeague() {
    if (
      !league ||
      !(await confirmAction(
        { title: 'Leave league?', description: `Leave “${league.name}”? Your league membership will be removed. You will need to request membership again to rejoin.`, confirmLabel: 'Leave league', destructive: true },
      ))
    ) {
      return;
    }

    setBusy(
      true,
    );

    try {
      await authenticatedRequest(
        `/leagues/${leagueId}/leave`,
        {
          method:
            'DELETE',
        },
      );

      router.push(
        '/leagues',
      );
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to leave League.',
      );
    } finally {
      setBusy(
        false,
      );
    }
  }


  async function deleteLeague() {
    if (
      !league ||
      league.adminRole !==
        'OWNER'
    ) {
      return;
    }

    const confirmation = await confirmNamedDeletion('League', league.name);

    if (
      confirmation ===
      null
    ) {
      return;
    }

    if (
      confirmation.trim() !==
      league.name.trim()
    ) {
      setError(
        'League name confirmation does not match.',
      );

      return;
    }

    setBusy(
      true,
    );

    setError(
      '',
    );

    setMessage(
      '',
    );

    try {
      await authenticatedRequest(
        `/leagues/${leagueId}`,
        {
          method:
            'DELETE',

          body:
            JSON.stringify({
              confirmName:
                confirmation,
            }),
        },
      );

      router.replace(
        '/leagues',
      );

      router.refresh();
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to delete League.',
      );
    } finally {
      setBusy(
        false,
      );
    }
  }


  async function reviewApplication(
    applicationId:
      string,

    action:
      'approve'
      | 'reject',
  ) {
    setBusy(
      true,
    );

    setError(
      '',
    );

    try {
      const response =
        await authenticatedRequest<any>(
          `/leagues/${leagueId}/applications/${applicationId}/${action}`,
          {
            method:
              'POST',
          },
        );

      setMessage(
        response.data.message,
      );
      setApplications(current => current.filter(application => application.id !== applicationId));
      try { await load(); }
      catch { setMessage('Decision saved. Refreshing the remaining join requests…'); initialLoad.retry(); }
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to review application.',
      );
    } finally {
      setBusy(
        false,
      );
    }
  }


  if (initialLoad.error) return <AppShell currentUser={user ?? undefined}><FcErrorState message={initialLoad.error} onRetry={initialLoad.retry} /></AppShell>;
  if (!user || !league || league.id !== leagueId || loadedLeagueId !== leagueId) {
    return (
      <FcLoadingScreen
        label="Loading League Settings..."
      />
    );
  }


  return (
    <AppShell
      playerName={
        user.player
          ?.identity
          ?.inGameName
      }
    >
      <div className="space-y-6">
        <BackHeader
          backHref={
            `/leagues/${leagueId}`
          }
          backLabel="League Overview"
          eyebrow={
            league.name
          }
          title="Settings"
          subtitle={
            league.adminRole
              ? 'League access, join requests and membership controls.'
              : 'Your membership and League information.'
          }
        />

        <LeagueNavigation
          leagueId={
            leagueId
          }
          canManageMembers={league.canManageMembers ?? Boolean(league.adminRole)}
        />


        <FcNotice>{message}</FcNotice>
        <FcNotice tone="error">{error}</FcNotice>


        {(league.canManageSettings ?? Boolean(league.adminRole)) ? (
          <FcPanel className="p-5 sm:p-6">
            <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-center gap-4">
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/*,.png,.jpg,.jpeg,.webp"
                  className="sr-only"
                  onChange={event => {
                    const file =
                      event.target.files?.[0];

                    event.target.value = '';

                    if (file) {
                      void uploadLeagueLogo(
                        file,
                      );
                    }
                  }}
                />

               <button
                  type="button"
                  disabled={logoBusy}
                  onClick={() =>
                    logoInputRef.current?.click()
                  }
                  className="group relative shrink-0 rounded-2xl disabled:opacity-60"
                  aria-label="Choose League logo"
                >
                  <FcCrest
                    name={league.name}
                    imageUrl={league.logoUrl}
                    size="lg"
                  />

                  <span className="absolute inset-x-0 -bottom-2 mx-auto w-max rounded-full bg-black/75 px-2 py-1 text-[9px] font-semibold text-white">
                    {logoBusy
                      ? `${logoProgress}%`
                      : league.logoUrl
                        ? 'Change'
                        : 'Upload'}
                  </span>
                </button>

                <div className="min-w-0">
                  <p className="text-[10px] font-black uppercase tracking-[0.18em] text-sky-400">
                    League Branding
                  </p>

                  <h2 className="mt-2 text-xl font-black">
                    League Logo
                  </h2>

                  <p className="mt-2 max-w-xl text-sm leading-6 text-[var(--theme-text-secondary)]">
                    Upload a PNG, JPG or WEBP logo from your device. FC ARENA optimizes it automatically.
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 flex-wrap gap-2">
                <button
                  type="button"
                  disabled={logoBusy}
                  onClick={() =>
                    logoInputRef.current?.click()
                  }
                  className="min-h-11 rounded-xl border border-sky-400/20 px-4 text-sm font-black text-sky-300 disabled:opacity-40"
                >
                  {league.logoUrl
                    ? 'Change Logo'
                    : 'Upload Logo'}
                </button>

                {league.logoUrl ? (
                  <button
                    type="button"
                    disabled={logoBusy}
                    onClick={() =>
                      void removeLeagueLogo()
                    }
                    className="min-h-11 rounded-xl border border-red-400/20 px-4 text-sm font-black text-red-300 disabled:opacity-40"
                  >
                    Remove
                  </button>
                ) : null}
              </div>
            </div>
          </FcPanel>
        ) : null}


        <FcPanel className="p-5 sm:p-6">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.18em] theme-muted">
                League Code
              </p>

              <p className="mt-2 font-mono text-xl font-black text-sky-300">
                {
                  league.code
                }
              </p>
            </div>

            <button
              type="button"
              onClick={() =>
                void copyCode()
              }
              className="rounded-xl border border-sky-400/20 px-4 py-3 text-sm font-black text-sky-300"
            >
              Copy Code
            </button>
          </div>


          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl bg-white/[0.025] p-4">
              <p className="text-[10px] uppercase tracking-wider theme-muted">
                Membership
              </p>

              <p className="mt-2 font-black">
                {
                  league.membershipType
                }
              </p>
            </div>

            <div className="rounded-xl bg-white/[0.025] p-4">
              <p className="text-[10px] uppercase tracking-wider theme-muted">
                Role
              </p>

              <p className="mt-2 font-black">
                {league.adminRole ||
                  'PLAYER'}
              </p>
            </div>
          </div>


          <div className="mt-5 flex flex-wrap gap-2">
            {league.membershipType ===
            'SECONDARY' ? (
              <button
                type="button"
                disabled={
                  busy
                }
                onClick={() =>
                  void setPrimary()
                }
                className="rounded-xl border border-emerald-400/20 px-4 py-3 text-sm font-black text-emerald-300 disabled:opacity-40"
              >
                Make Primary
              </button>
            ) : null}

            {league.adminRole !==
            'OWNER' ? (
              <button
                type="button"
                disabled={
                  busy
                }
                onClick={() =>
                  void leaveLeague()
                }
                className="rounded-xl border border-red-400/20 px-4 py-3 text-sm font-black text-red-300 disabled:opacity-40"
              >
                Leave League
              </button>
            ) : null}
          </div>
        </FcPanel>


        <FcPanel className="p-5 sm:p-6">
          <p className="text-[10px] font-black uppercase tracking-[0.18em] text-sky-400">
            League Information
          </p>

          <h2 className="mt-2 text-xl font-black">
            {
              league.name
            }
          </h2>

          <p className="mt-2 text-sm text-[var(--theme-text-secondary)]">
            {
              league.region ||
              'Region not specified'
            }
          </p>

          <p className="mt-4 whitespace-pre-wrap text-sm leading-6 text-[var(--theme-text-secondary)]">
            {league.rules ||
              'No League rules have been added.'}
          </p>

          {league.canManageSettings ? (
            <form
              onSubmit={(event) => void renameLeague(event)}
              className="mt-6 border-t border-[var(--theme-border)] pt-5"
            >
              <label
                htmlFor="league-name-input"
                className="block text-[10px] font-black uppercase tracking-[0.18em] text-sky-400"
              >
                Rename League
              </label>

              <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-center">
                <input
                  id="league-name-input"
                  type="text"
                  value={leagueNameDraft}
                  onChange={(event) => setLeagueNameDraft(event.target.value)}
                  minLength={3}
                  maxLength={120}
                  required
                  disabled={renameBusy || busy}
                  placeholder="Enter League name"
                  className="theme-input min-h-11 w-full flex-1 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-surface)] px-3.5 text-sm font-medium text-[var(--theme-text)] outline-none transition focus:border-sky-400/60 disabled:opacity-60"
                />

                <button
                  type="submit"
                  disabled={
                    renameBusy ||
                    busy ||
                    leagueNameDraft.trim().length < 3 ||
                    leagueNameDraft.trim().length > 120 ||
                    leagueNameDraft.trim() === league.name.trim()
                  }
                  className="theme-primary-button min-h-11 shrink-0 rounded-xl px-5 text-sm font-black disabled:opacity-40"
                >
                  {renameBusy ? 'Saving...' : 'Save Name'}
                </button>
              </div>

              <p className="mt-2 text-xs leading-5 text-[var(--theme-text-secondary)]">
                Invite code ({league.code}), members, and existing tournaments stay unchanged.
              </p>
            </form>
          ) : null}
        </FcPanel>


        {league.adminRole ? (
          <FcPanel className="p-5 sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.18em] text-sky-400">
                  Security
                </p>

                <h2 className="mt-2 text-xl font-black">
                  Roles & Audit
                </h2>

                <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--theme-text-secondary)]">
                  Assign scoped responsibilities and review permission changes recorded by FC ARENA.
                </p>
              </div>

              <button
                type="button"
                onClick={() =>
                  router.push(
                    `/leagues/${leagueId}/roles`,
                  )
                }
                className="min-h-11 shrink-0 rounded-xl border border-sky-400/20 px-4 text-sm font-black text-sky-300"
               >
                 Manage Roles
               </button>
               {league.adminRole === 'OWNER' || league.isSuperAdmin ? (
                 <button
                   type="button"
                   onClick={() =>
                     router.push(
                       `/leagues/${leagueId}/admins`,
                     )
                   }
                   className="min-h-11 shrink-0 rounded-xl border border-sky-300/20 px-4 text-sm font-black text-[var(--theme-primary)]"
                 >
                   Manage Admins
                 </button>
               ) : null}
             </div>
          </FcPanel>
        ) : null}


        {(league.canManageMembers ?? Boolean(league.adminRole)) ? (
          <section id="join-requests" className="scroll-mt-28">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.18em] text-sky-400">
                  Admin
                </p>

                <h2 className="mt-1 text-xl font-black">
                  Join Requests
                </h2>
              </div>

              <FcStatusBadge
                label={
                  `${applications.length} Pending`
                }
                tone="amber"
              />
            </div>

            <div className="grid gap-3">
              {applications.map(
                (
                  application,
                ) => (
                  <FcPanel
                    key={
                      application.id
                    }
                    className="p-5"
                  >
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="font-black">
                          {application
                            .user
                            .player
                            ?.identity
                            ?.inGameName ||
                            application
                              .user
                              .fullName}
                        </p>

                        <p className="mt-1 text-sm text-[var(--theme-text-secondary)]">
                          {
                            application
                              .user
                              .fullName
                          }
                        </p>

                        <p className="mt-2 font-mono text-xs text-sky-400">
                          {application
                            .user
                            .player
                            ?.playerCode ||
                            'Player ID pending'}
                        </p>
                      </div>

                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={
                            busy
                          }
                          onClick={() =>
                            void reviewApplication(
                              application.id,
                              'approve',
                            )
                          }
                          className="rounded-xl bg-emerald-400 px-4 py-2 text-sm font-black text-[#031019] disabled:opacity-40"
                        >
                          Approve
                        </button>

                        <button
                          type="button"
                          disabled={
                            busy
                          }
                          onClick={() =>
                            void reviewApplication(
                              application.id,
                              'reject',
                            )
                          }
                          className="rounded-xl border border-red-400/20 px-4 py-2 text-sm font-black text-red-300 disabled:opacity-40"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  </FcPanel>
                ),
              )}

              {applications.length ===
              0 ? (
                <FcPanel className="border-dashed p-8 text-center text-sm text-[var(--theme-text-secondary)]">
                  No pending join requests.
                </FcPanel>
              ) : null}
            </div>
          </section>
        ) : null}


        {league.adminRole ===
        'OWNER' ? (
          <FcPanel className="border-red-400/20 p-5 sm:p-6">
            <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.08em] text-red-300">
                  Danger Zone
                </p>

                <h2 className="mt-2 text-lg font-semibold text-[var(--theme-text)]">
                  Delete League
                </h2>

                <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--theme-text-secondary)]">
                  Permanently deletes this League and all League-owned tournaments, fixtures, standings, applications and memberships. This action cannot be undone.
                </p>
              </div>

              <button
                type="button"
                disabled={
                  busy
                }
                onClick={() =>
                  void deleteLeague()
                }
                className="min-h-11 shrink-0 rounded-[10px] border border-red-400/35 bg-red-400/[0.06] px-5 text-sm font-semibold text-red-300 transition hover:bg-red-400/[0.10] disabled:opacity-40"
              >
                Delete League
              </button>
            </div>
          </FcPanel>
        ) : null}
      </div>
    </AppShell>
  );
}
