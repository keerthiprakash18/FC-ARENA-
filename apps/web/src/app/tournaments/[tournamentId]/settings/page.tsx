'use client';

/* eslint-disable react-hooks/exhaustive-deps -- Data-loading effects are intentionally keyed by resource identifiers; loader callback identity must not retrigger network work. */

import Link from 'next/link';
import { confirmAction, promptAction } from '@/components/fc/confirmation-provider';
import { useRouteLeague } from '@/lib/active-league';
import {
  useParams,
  useRouter,
} from 'next/navigation';
import type {
  FormEvent,
} from 'react';
import {
  useEffect,
  useState,
} from 'react';

import {
  AppShell,
} from '@/components/app/app-shell';

import {
  BackHeader,
} from '@/components/app/back-header';

import {
  competitionLabel,
  FcErrorState,
  FcLoadingScreen,
  FcPanel,
  FcStatusBadge,
} from '@/components/fc/fc-ui';

import {
  TournamentNavigation,
} from '@/components/tournaments/tournament-navigation';
import { TournamentEntryLimit, type EntryLimitTournament } from '@/components/tournaments/tournament-entry-limit';
import { TournamentFixtureStart } from '@/components/tournaments/tournament-fixture-start';
import { TournamentLogoUpload } from '@/components/tournaments/tournament-logo-upload';
import { validateWhatsappGroupUrlInput } from '@/lib/whatsapp-group-url';

import {
  authenticatedRequest,
  getCurrentUser,
  type CurrentUser,
} from '@/lib/auth-client';
import { ApiError } from '@/lib/api';


interface Tournament extends EntryLimitTournament {
  id: string;
  leagueId?: string;
  name: string;
  logoUrl?: string | null;
  whatsappGroupUrl?: string | null;
  status: string;
  isLeagueAdmin: boolean;
  canManageParticipants?: boolean;
  allowActiveTeamLogoEdits: boolean;
  canManageAdmins: boolean;
  competitionFormat?: string;
  format: string;
  groupMode?: string;
  legType?: string;
  fixtureMode?: string;
  visibility?: string;
  registrationMode?: string;
  maxEntries: number;
  dailyMatchLimit: number;
  matchesPerParticipantPerDay: number;
  matchDurationMinutes: number;
  resultDeadlineHours: number;
}

interface SmartScheduleResult {
  applied: boolean;
  proposals: Array<{
    fixtureId: string;
    fixtureCode: string;
    scheduledAt: string;
    resultDeadlineAt: string;
  }>;
  conflicts: Array<{
    fixtureId: string;
    fixtureCode: string;
    code: string;
    message: string;
  }>;
}

interface DeadlineCase {
  id: string;
  dueAt: string;
  status: string;
  resolutionNote: string | null;
  fixture: {
    fixtureCode: string;
    scheduledAt: string | null;
    homeRegistration: { entryName: string | null } | null;
    awayRegistration: { entryName: string | null } | null;
  };
}


interface Registration {
  id: string;
  entryName: string | null;
  status: string;

  registeredBy: {
    fullName: string;
  };

  members: Array<{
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
  }>;
}


export default function TournamentSettingsPage() {
  const {
    tournamentId,
  } =
    useParams<{
      tournamentId:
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
    tournament,
    setTournament,
  ] =
    useState<Tournament | null>(
      null,
    );

  const [
    registrations,
    setRegistrations,
  ] =
    useState<Registration[]>(
      [],
    );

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

  const [loadError, setLoadError] = useState('');
  const [retryKey, setRetryKey] = useState(0);

  const [
    smartSchedule,
    setSmartSchedule,
  ] = useState<SmartScheduleResult | null>(null);

  const [
    deadlineCases,
    setDeadlineCases,
  ] = useState<DeadlineCase[]>([]);

  const [whatsappUrlInput, setWhatsappUrlInput] = useState('');

  useRouteLeague(user?.id, tournament?.leagueId);

  async function confirmTournamentName(name: string, title: string) {
    return promptAction({ title, description: 'Review the tournament name before confirming this setup change.', label: `Type the tournament name exactly: ${name}`,
      confirmLabel: 'Confirm', required: true, multiline: false,
      validate: value => value !== name ? 'Tournament name must match exactly.' : undefined });
  }


  async function loadTournament() {
    const response =
      await authenticatedRequest<any>(
        `/tournaments/${tournamentId}`,
      );

    const value:
      Tournament =
      response
        .data
        .tournament;

    setTournament(
      value,
    );
    setWhatsappUrlInput(value.whatsappGroupUrl ?? '');

    if (
      value.canManageParticipants ?? value.isLeagueAdmin
    ) {
      const registrationsResponse =
        await authenticatedRequest<any>(
          `/tournaments/${tournamentId}/registrations`,
        );

      setRegistrations(
        registrationsResponse
          .data
          .registrations,
      );
    }

    return value;
  }

  async function saveWhatsappGroupUrl(nextRaw: string) {
    if (!tournament?.canManageSettings || busy) return;
    const validationError = validateWhatsappGroupUrlInput(nextRaw);
    if (validationError) {
      setError(validationError);
      return;
    }
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const response = await authenticatedRequest<{
        data: { whatsappGroupUrl: string | null; message: string };
      }>(`/tournaments/${tournamentId}/whatsapp-group`, {
        method: 'PATCH',
        body: JSON.stringify({ whatsappGroupUrl: nextRaw.trim() || null }),
      });
      setTournament((current) =>
        current?.id === tournamentId
          ? { ...current, whatsappGroupUrl: response.data.whatsappGroupUrl }
          : current,
      );
      setWhatsappUrlInput(response.data.whatsappGroupUrl ?? '');
      setMessage(response.data.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save WhatsApp group link.');
    } finally {
      setBusy(false);
    }
  }

  async function changeTeamLogoPermission() {
    if (!tournament?.canManageSettings || busy) return;
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const { data } = await authenticatedRequest<{ data: { allowActiveTeamLogoEdits: boolean } }>(
        `/tournaments/${tournamentId}/team-logo-permission`, {
          method: 'PATCH',
          body: JSON.stringify({ allowActiveTeamLogoEdits: !tournament.allowActiveTeamLogoEdits }),
        },
      );
      setTournament(current => current?.id === tournamentId ? { ...current, ...data } : current);
      setMessage(data.allowActiveTeamLogoEdits ? 'Team members can now manage their own logos.' : 'Team logo uploads during play are now admin-only.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to change team logo permissions.');
    } finally {
      setBusy(false);
    }
  }


  useEffect(() => {
    setLoadError('');
    void (async () => {
      try {
        setUser(
          await getCurrentUser(),
        );

        await loadTournament();
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          router.replace('/login');
          return;
        }
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Unable to load tournament settings.',
        );
      }
    })();
  }, [
    router,
    tournamentId,
    retryKey,
  ]);


  async function changeRegistration(
    action:
      | 'open'
      | 'close',
  ) {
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
      const response =
        await authenticatedRequest<any>(
          action ===
          'open'
            ? `/tournaments/${tournamentId}/open-registration`
            : `/tournaments/${tournamentId}/close-registration`,
          {
            method:
              'POST',
          },
        );

      setMessage(
        response.data.message,
      );

      await loadTournament();
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to update registration.',
      );
    } finally {
      setBusy(
        false,
      );
    }
  }


  async function review(
    registrationId:
      string,

    action:
      | 'approve'
      | 'reject',
  ) {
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
      const response =
        await authenticatedRequest<any>(
          `/tournaments/${tournamentId}/registrations/${registrationId}/${action}`,
          {
            method:
              'POST',
          },
        );

      setMessage(
        response.data.message,
      );

      await loadTournament();
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to review registration.',
      );
    } finally {
      setBusy(
        false,
      );
    }
  }


  async function updateScheduling(
    event:
      FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    const data =
      new FormData(
        event.currentTarget,
      );

    setBusy(
      true,
    );

    setError(
      '',
    );

    try {
      const response =
        await authenticatedRequest<any>(
          `/tournaments/${tournamentId}/scheduling-settings`,
          {
            method:
              'PATCH',

            body:
              JSON.stringify({
                dailyMatchLimit:
                  Number(
                    data.get(
                      'dailyMatchLimit',
                    ),
                  ),

                matchesPerParticipantPerDay:
                  Number(
                    data.get(
                      'matchesPerParticipantPerDay',
                    ),
                  ),

                matchDurationMinutes:
                  Number(
                    data.get(
                      'matchDurationMinutes',
                    ),
                  ),

                resultDeadlineHours:
                  Number(
                    data.get(
                      'resultDeadlineHours',
                    ),
                  ),
              }),
          },
        );

      setMessage(
        response.data.message,
      );

      await loadTournament();
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to update scheduling settings.',
      );
    } finally {
      setBusy(
        false,
      );
    }
  }

  async function runSmartSchedule(
    apply: boolean,
  ) {
    setBusy(true);
    setError('');
    try {
      const response = await authenticatedRequest<{
        data: SmartScheduleResult;
      }>(
        `/tournaments/${tournamentId}/fixtures/smart-schedule`,
        {
          method: 'POST',
          body: JSON.stringify({ apply }),
        },
      );
      setSmartSchedule(response.data);
      setMessage(
        apply && response.data.applied
          ? `Applied ${response.data.proposals.length} conflict-aware fixture slots.`
          : `Previewed ${response.data.proposals.length} fixture slots with ${response.data.conflicts.length} conflicts.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Smart scheduling failed.');
    } finally {
      setBusy(false);
    }
  }

  async function loadDeadlineCases() {
    setBusy(true);
    setError('');
    try {
      const response = await authenticatedRequest<{
        data: { cases: DeadlineCase[] };
      }>(`/tournaments/${tournamentId}/deadline-cases`);
      setDeadlineCases(response.data.cases);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Deadline cases could not be loaded.');
    } finally {
      setBusy(false);
    }
  }

  async function reviewDeadlineCase(caseId: string, status: 'RESOLVED' | 'WAIVED') {
    setBusy(true);
    try {
      await authenticatedRequest(`/deadline-cases/${caseId}/review`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      await loadDeadlineCases();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Deadline case could not be reviewed.');
    } finally {
      setBusy(false);
    }
  }

  async function saveTemplate() {
    const name = await promptAction({ title: 'Save tournament template', description: 'Save these settings as a reusable template for this league.', label: 'Template name', required: true, multiline: false });
    if (!name?.trim()) return;
    setBusy(true);
    try {
      await authenticatedRequest(`/tournaments/${tournamentId}/template`, {
        method: 'POST',
        body: JSON.stringify({ name: name.trim() }),
      });
      setMessage('Tournament template saved for this league.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Template could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  async function restartWithExistingTeams() {
    if (busy || !tournament) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const preview = await authenticatedRequest<{
        data: {
          tournamentName: string;
          approvedTeamsToCarry: number;
          groupsToSetUp: number;
          historicalFixturesKept: number;
        };
      }>(`/tournaments/${tournamentId}/fixtures/restart-with-teams-preview`);

      const message = [
        `Old tournament: ${preview.data.tournamentName}`,
        `Approved teams transferred: ${preview.data.approvedTeamsToCarry}`,
        `New balanced groups: ${preview.data.groupsToSetUp}`,
        '',
        `Old fixtures and results preserved: ${preview.data.historicalFixturesKept} fixtures`,
        '',
        'A NEW tournament will be created with a NEW link and code.',
        'The original tournament, matches, scores, disputes and awards will stay unchanged.',
        'Teams are evenly distributed and can be edited before fixtures are generated. Share the NEW tournament link with players.',
      ].join('\n');
      if (!(await confirmAction({ title: 'Start Fresh Draw (Keep Results Safe)', description: message, confirmLabel: 'Continue' }))) return;
      const confirmation = await confirmTournamentName(preview.data.tournamentName, 'Confirm fresh draw');
      if (confirmation === null) return;
      if (confirmation !== preview.data.tournamentName) {
        setError('Start again cancelled: original tournament name did not match.');
        return;
      }
      const result = await authenticatedRequest<{
        data: { tournamentId: string; carriedTeams: number; groupCount: number; message: string };
      }>(`/tournaments/${tournamentId}/fixtures/restart-with-teams`, {
        method: 'POST',
        body: JSON.stringify({ confirmation }),
      });
      router.push(`/tournaments/${result.data.tournamentId}/${tournament.groupMode === 'MULTIPLE_GROUPS' ? 'groups' : 'wizard/fixture-settings'}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the fresh tournament draw.');
    } finally {
      setBusy(false);
    }
  }

  async function resetCompleteGroupDraw() {
    if (busy || !tournament) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const preview = await authenticatedRequest<{
        data: {
          tournamentName: string;
          allowed: boolean;
          blocker: string | null;
          groupCount: number;
          assignedTeams: number;
          approvedTeams: number;
          fixtureCount: number;
          matchCount: number;
          scheduledCount: number;
          readinessCount: number;
        };
      }>(`/tournaments/${tournamentId}/fixtures/full-reset-preview`);

      if (!preview.data.allowed) {
        setError((preview.data.blocker || 'This tournament has recorded results.') +
          ' Use Start Fresh With Existing Teams below to keep the old results and create a clean draw.');
        return;
      }

      const summary = [
        `Tournament: ${preview.data.tournamentName}`,
        `Groups to remove: ${preview.data.groupCount}`,
        `Assigned teams to unassign: ${preview.data.assignedTeams}`,
        `Existing fixtures to delete: ${preview.data.fixtureCount}`,
        `Schedules to clear: ${preview.data.scheduledCount}`,
        `Pre-match ready confirmations to clear: ${preview.data.readinessCount ?? 0}`,
        '',
        `Approved teams kept: ${preview.data.approvedTeams}`,
        '',
        'This PERMANENTLY deletes the group draw, fixtures and schedules.',
        'It does NOT delete the tournament or registered teams.',
        'You will start again at Group Setup.',
      ].join('\n');

      if (!(await confirmAction({ title: 'Reset All Groups & Fixtures', description: summary, confirmLabel: 'Continue', destructive: true }))) return;
      const confirmation = await confirmTournamentName(preview.data.tournamentName, 'Confirm full draw reset');
      if (confirmation === null) return;
      if (confirmation !== preview.data.tournamentName) {
        setError('Full reset cancelled: the tournament name did not match.');
        return;
      }

      const response = await authenticatedRequest<{
        data: { message: string; keptApprovedTeams: number };
      }>(`/tournaments/${tournamentId}/fixtures/full-reset`, {
        method: 'POST',
        body: JSON.stringify({ confirmation }),
      });
      setMessage(response.data.message);
      await loadTournament();
      router.push(`/tournaments/${tournamentId}/wizard/groups`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset groups and fixtures.');
    } finally {
      setBusy(false);
    }
  }

  async function resetFixtureDraw() {
    if (busy || !tournament) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const preview = await authenticatedRequest<{
        data: {
          tournamentName: string;
          allowed: boolean;
          blocker: string | null;
          fixtureCount: number;
          matchCount: number;
          scheduledCount: number;
        };
      }>(`/tournaments/${tournamentId}/fixtures/reset-preview`);

      if (!preview.data.allowed) {
        setError(preview.data.blocker ||
          'Reset is blocked because this tournament has recorded activity.');
        return;
      }
      if (preview.data.fixtureCount === 0) {
        setMessage('There are no fixtures to reset.');
        return;
      }

      const details = [
        `Fixtures: ${preview.data.fixtureCount}`,
        `Match records: ${preview.data.matchCount}`,
        `Scheduled fixtures: ${preview.data.scheduledCount}`,
        '',
        'This permanently removes all fixtures, match records and schedules.',
        'Tournament registrations and group assignments remain unchanged.',
        'All participants may need a fresh schedule announcement.',
      ].join('\n');
      if (!(await confirmAction({ title: 'Reset fixture draw?', description: details, confirmLabel: 'Continue', destructive: true }))) return;
      const confirmation = await confirmTournamentName(preview.data.tournamentName, 'Confirm fixture reset');
      if (confirmation === null) return;
      if (confirmation !== preview.data.tournamentName) {
        setError('Reset cancelled: tournament name did not match exactly.');
        return;
      }
      const response = await authenticatedRequest<{
        data: { message: string; deletedFixtures: number };
      }>(`/tournaments/${tournamentId}/fixtures/reset`, {
        method: 'POST',
        body: JSON.stringify({ confirmation }),
      });
      setMessage(response.data.message);
      await loadTournament();
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset the fixture draw.');
    } finally {
      setBusy(false);
    }
  }

  async function exportVerifiedResults() {
    setBusy(true);
    try {
      const response = await authenticatedRequest<{
        data: { filename: string; csv: string };
      }>(`/tournaments/${tournamentId}/export`);
      const url = URL.createObjectURL(new Blob([response.data.csv], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = response.data.filename;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export could not be created.');
    } finally {
      setBusy(false);
    }
  }


  if (loadError) {
    return (
      <AppShell currentUser={user ?? undefined}>
        <FcErrorState
          message={loadError}
          onRetry={() => setRetryKey((k) => k + 1)}
        />
      </AppShell>
    );
  }

  if (
    !user ||
    !tournament
  ) {
    return (
      <FcLoadingScreen
        label="Loading Tournament Settings..."
      />
    );
  }


  const pending =
    registrations.filter(
      (
        registration,
      ) =>
        registration.status ===
        'PENDING',
    );

  const rows = [
    [
      'Format',
      tournament.competitionFormat ||
      tournament.format,
    ],
    [
      'Group Mode',
      tournament.groupMode,
    ],
    [
      'Leg Type',
      tournament.legType,
    ],
    [
      'Fixture Mode',
      tournament.fixtureMode,
    ],
    [
      'Visibility',
      tournament.visibility,
    ],
    [
      'Registration',
      tournament.registrationMode,
    ],
    [
      'Maximum Entries',
      tournament.maxEntries,
    ],
  ];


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
            `/tournaments/${tournamentId}`
          }
          backLabel="Tournament Overview"
          eyebrow={
            tournament.name
          }
          title="Settings"
          subtitle={
            tournament.isLeagueAdmin
              ? 'Tournament administration, registration control and scheduling rules.'
              : 'Tournament configuration.'
          }
          action={
            <FcStatusBadge
              label={
                tournament.status
              }
              tone={
                tournament.status ===
                'DRAFT'
                  ? 'amber'
                  : 'cyan'
              }
            />
          }
        />

        <TournamentNavigation
          tournamentId={
            tournamentId
          }
        />

        <nav aria-label="Settings quick navigation" className="flex flex-wrap gap-2 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-surface)] p-3">
          <a className="theme-secondary-button inline-flex min-h-11 items-center rounded-xl border px-3 text-sm font-semibold" href="#tournament-configuration">Configuration</a>
          {tournament.canManageSettings ? <a className="theme-secondary-button inline-flex min-h-11 items-center rounded-xl border px-3 text-sm font-semibold" href="#team-logo-permissions">Team logos</a> : null}
          {tournament.isLeagueAdmin ? <a className="theme-secondary-button inline-flex min-h-11 items-center rounded-xl border px-3 text-sm font-semibold" href="#advanced-safety">Advanced recovery</a> : null}
        </nav>


        {message ? (
          <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/[0.08] p-4 text-sm font-medium text-emerald-800 dark:border-emerald-400/25 dark:text-emerald-300">
            {
              message
            }
          </div>
        ) : null}

        {error ? (
          <div className="rounded-2xl border border-red-500/35 bg-red-500/[0.08] p-4 text-sm font-medium text-red-700 dark:border-red-400/25 dark:text-red-300">
            {
              error
            }
          </div>
        ) : null}


         {tournament.canManageSettings ? <FcPanel className="p-5 sm:p-6">
           <div className="mb-3">
             <h2 id="tournament-logo" className="scroll-mt-24 text-base font-bold">Tournament logo</h2>
             <p className="theme-muted mt-1 max-w-xl text-sm leading-6">
               Upload or update the official crest shown across tournament cards, standings, fixtures, and award races.
             </p>
           </div>
           {tournament.status === 'CANCELLED' ? (
             <p className="theme-muted text-sm">Cancelled tournaments cannot change their logo.</p>
           ) : (
             <TournamentLogoUpload
               tournamentId={tournament.id}
               initialUrl={tournament.logoUrl ?? null}
               onUploaded={(nextUrl) =>
                 setTournament((prev) => (prev ? { ...prev, logoUrl: nextUrl } : prev))
               }
             />
           )}
         </FcPanel> : null}

         {tournament.canManageSettings ? <FcPanel className="p-5 sm:p-6">
           <div className="mb-3">
             <h2 id="whatsapp-group-link" className="scroll-mt-24 text-base font-bold">WhatsApp group / channel link</h2>
             <p className="theme-muted mt-1 max-w-xl text-sm leading-6">
               Optional invite link shown only to approved players and tournament admins. Leave blank to hide.
             </p>
           </div>
           {tournament.status === 'CANCELLED' ? (
             <p className="theme-muted text-sm">Cancelled tournaments cannot change their WhatsApp link.</p>
           ) : (
             <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
               <input
                 type="url"
                 maxLength={300}
                 aria-label="WhatsApp group or channel link"
                 value={whatsappUrlInput}
                 onChange={(event) => setWhatsappUrlInput(event.target.value)}
                 placeholder="https://chat.whatsapp.com/..."
                 className="theme-input min-h-11 flex-1 rounded-xl border px-4 text-sm"
               />
               <div className="flex flex-wrap gap-2">
                 <button
                   type="button"
                   disabled={busy}
                   onClick={() => void saveWhatsappGroupUrl(whatsappUrlInput)}
                   className="theme-primary-button min-h-11 rounded-xl px-4 text-sm font-bold disabled:opacity-50"
                 >
                   Save Link
                 </button>
                 {tournament.whatsappGroupUrl || whatsappUrlInput.trim() ? (
                   <button
                     type="button"
                     disabled={busy}
                     onClick={() => void saveWhatsappGroupUrl('')}
                     className="theme-secondary-button min-h-11 rounded-xl border px-4 text-sm font-bold disabled:opacity-50"
                   >
                     Clear
                   </button>
                 ) : null}
               </div>
             </div>
           )}
         </FcPanel> : null}

         {tournament.canManageSettings ? <FcPanel className="p-5 sm:p-6">
           <div className="flex flex-wrap items-start justify-between gap-4">
             <div className="min-w-0">
               <h2 id="team-logo-permissions" className="scroll-mt-24 text-base font-bold">Team logo permissions</h2>
               <p id="team-logo-permission-description" className="theme-muted mt-1 max-w-xl text-sm leading-6">
                 Let approved players upload or replace their own team’s logo while this tournament is active. Players can find it under Registration or Teams.
               </p>
             </div>
             <FcStatusBadge label={tournament.allowActiveTeamLogoEdits ? 'Team members and admins' : 'Admins only during play'} />
           </div>
           {['COMPLETED', 'CANCELLED'].includes(tournament.status)
             ? <p className="theme-muted mt-3 text-sm">This tournament has ended. Team logos are read-only.</p>
             : <button type="button" className="theme-secondary-button mt-4 min-h-11 rounded-xl px-4 text-sm font-bold disabled:opacity-50"
                 aria-describedby="team-logo-permission-description" disabled={busy} onClick={() => void changeTeamLogoPermission()}>
                 {tournament.allowActiveTeamLogoEdits ? 'Restrict to admins during play' : 'Allow team members during play'}
               </button>}
         </FcPanel> : null}

         <FcPanel className="p-5 sm:p-6">
          <p id="tournament-configuration" className="scroll-mt-24 text-[10px] font-black uppercase tracking-[0.18em] text-sky-400">
            Configuration
          </p>

          <div className="mt-4 divide-y divide-white/[0.06]">
            {rows.map(
              ([
                label,
                value,
              ]) => (
                <div
                  key={
                    String(
                      label,
                    )
                  }
                  className="flex items-center justify-between gap-4 py-3"
                >
                  <p className="text-sm text-[var(--theme-text-secondary)]">
                    {
                      label
                    }
                  </p>

                  <p className="text-right text-sm font-black">
                    {
                      competitionLabel(
                        String(
                          value ??
                          '—',
                        ),
                      )
                    }
                  </p>
                </div>
              ),
            )}
          </div>

           {tournament.status ===
             'DRAFT' &&
          tournament.isLeagueAdmin ? (
            <Link
              href={
                `/tournaments/${tournamentId}/wizard/setup`
              }
              className="theme-primary-button mt-5 inline-flex min-h-11 items-center rounded-xl px-4 py-3 text-sm font-black"
            >
              Continue Setup Wizard
            </Link>
           ) : null}

          {tournament.canManageAdmins ? (
            <Link
              href={`/tournaments/${tournamentId}/admins`}
              className="mt-3 inline-flex rounded-xl border border-sky-300/20 px-4 py-3 text-sm font-black text-[var(--theme-primary)]"
            >
              Manage Admins
            </Link>
          ) : null}
         </FcPanel>


        <TournamentFixtureStart tournament={tournament} />

        <TournamentEntryLimit tournament={tournament}
          onUpdated={maxEntries => setTournament(current => current ? { ...current, maxEntries } : current)} />


        {tournament.isLeagueAdmin ? (
          <details id="advanced-safety" className="theme-panel scroll-mt-24 rounded-2xl border border-[var(--theme-border)] p-4 sm:p-5">
            <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl font-semibold focus-visible:outline-2 focus-visible:outline-offset-2">
              <span>⚠️ Advanced recovery &amp; reset actions</span>
              <span className="theme-muted text-xs">Open with care</span>
            </summary>
            <p className="theme-muted mt-3 text-sm leading-6">Use Start Fresh with Existing Teams when possible to preserve the original tournament history. Reset actions can remove unplayed group draws or fixtures; their existing server-side safety checks and confirmation steps still apply.</p>
            <div className="mt-4 space-y-4">
        {tournament.isLeagueAdmin ? (
          <FcPanel className="border border-emerald-500/35 border-l-4 border-l-emerald-500 bg-[var(--theme-elevated)] p-5 text-[var(--theme-text)]">
            <p className="text-xs font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
              Restart Draw Without Losing Results
            </p>
            <h2 className="mt-2 text-xl font-black">Start Fresh With Existing Teams</h2>
            <p className="mt-2 text-sm leading-6 text-[var(--theme-text-secondary)]">
              Wrong groups, fixtures or tournament draw? Create a new tournament
              with the same approved teams evenly distributed into editable groups, ready for a fresh
              balanced draw. Works even if the previous tournament has played
              matches, submitted results, disputes or statistics.
            </p>
            <p className="mt-3 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-surface)] p-3 text-sm font-semibold leading-6 text-[var(--theme-text)]">
              No scores are deleted. The original tournament remains available
              for history. The fresh tournament has a new code and link, so
              players must use the new tournament going forward.
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void restartWithExistingTeams()}
              className="mt-4 min-h-12 w-full rounded-xl bg-emerald-700 px-4 py-3 text-sm font-black text-white hover:bg-emerald-600 disabled:opacity-50 sm:w-auto"
            >
              {busy ? 'Preparing...' : 'Start Fresh Draw (Keep Results Safe)'}
            </button>
          </FcPanel>
        ) : null}

        {tournament.isLeagueAdmin ? (
          <FcPanel className="border border-rose-500/35 border-l-4 border-l-rose-500 bg-[var(--theme-elevated)] p-5 text-[var(--theme-text)]">
            <p className="text-xs font-black uppercase tracking-wider text-rose-700 dark:text-rose-300">
              Full Tournament Draw Reset
            </p>
            <h2 className="mt-2 text-xl font-black">Start Group Draw From Scratch</h2>
            <p className="mt-2 text-sm leading-6 text-[var(--theme-text-secondary)]">
              Wrong groups and fixtures? Remove the entire existing group
              draw and schedule in one action, then create a new group setup
              and generate fresh matches.
            </p>
            <p className="mt-3 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-surface)] p-3 text-sm font-semibold leading-6 text-[var(--theme-text)]">
              Keeps the tournament, all registered players and approved teams.
              Clears group names, team assignments, fixtures, schedules and draw progress.
            </p>
            <p className="mt-3 text-sm font-semibold leading-6 text-rose-700 dark:text-rose-300">
              If scores, match results, disputes or recorded statistics exist,
              reset is blocked to protect player history. This action is irreversible.
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void resetCompleteGroupDraw()}
              className="mt-4 min-h-12 w-full rounded-xl bg-rose-700 px-4 py-3 text-sm font-black text-white hover:bg-rose-600 disabled:opacity-50 sm:w-auto"
            >
              {busy ? 'Checking Tournament...' : 'Reset All Groups & Fixtures'}
            </button>
          </FcPanel>
        ) : null}

        {tournament.isLeagueAdmin ? (
          <FcPanel className="border border-rose-500/35 border-l-4 border-l-rose-500 bg-[var(--theme-elevated)] p-5 text-[var(--theme-text)]">
            <p className="text-xs font-black uppercase tracking-wider text-rose-700 dark:text-rose-300">
              Fixture Management
            </p>
            <h2 className="mt-2 text-xl font-black">Reset Fixtures &amp; Start Again</h2>
            <p className="mt-2 text-sm leading-6 text-[var(--theme-text-secondary)]">
              Delete the existing draw and schedules, then generate fresh fixtures
              in the Tournament Wizard. Teams, registrations and groups stay
              intact. This action cannot be undone.
            </p>
            <p className="mt-2 text-sm font-semibold leading-6 text-rose-700 dark:text-rose-300">
              To protect player results, resets are blocked after a match starts,
              any score or dispute is submitted, or statistics are recorded.
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => void resetFixtureDraw()}
              className="mt-4 min-h-12 w-full rounded-xl bg-rose-700 px-4 py-3 text-sm font-black text-white disabled:opacity-50 sm:w-auto"
            >
              {busy ? 'Checking...' : 'Reset Fixture Draw'}
            </button>
          </FcPanel>
        ) : null}


            </div>
          </details>
        ) : null}

        {tournament.isLeagueAdmin ? (
          <>
            <FcPanel className="p-5 sm:p-6">
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-sky-400">
                Registration Control
              </p>

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <FcStatusBadge
                  label={
                    tournament.status
                  }
                  tone={
                    tournament.status ===
                    'REGISTRATION_OPEN'
                      ? 'emerald'
                      : 'amber'
                  }
                />

                {tournament.status ===
                  'REGISTRATION_OPEN' ? (
                  <button
                    type="button"
                    disabled={
                      busy
                    }
                    onClick={() =>
                      void changeRegistration(
                        'close',
                      )
                    }
                    className="rounded-xl border border-sky-400/20 px-4 py-3 text-sm font-black text-[var(--theme-primary)] disabled:opacity-40"
                  >
                    Close Registration
                  </button>
                ) : tournament.status ===
                    'DRAFT' ||
                  tournament.status ===
                    'REGISTRATION_CLOSED' ? (
                  <button
                    type="button"
                    disabled={
                      busy
                    }
                    onClick={() =>
                      void changeRegistration(
                        'open',
                      )
                    }
                    className="theme-primary-button min-h-11 rounded-xl px-4 py-3 text-sm font-black disabled:opacity-40"
                  >
                    Open Registration
                  </button>
                ) : null}
              </div>
            </FcPanel>


            <FcPanel className="p-5 sm:p-6">
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-sky-700 dark:text-[#7dd3fc]">
                Scheduling Rules
              </p>

              <form
                onSubmit={
                  updateScheduling
                }
                className="mt-4 grid gap-4 lg:grid-cols-3"
              >
                <label className="grid gap-2">
                  <span className="text-xs font-black text-[var(--theme-text-secondary)]">
                    Daily Match Limit
                  </span>

                 <input
                    name="dailyMatchLimit"
                    type="number"
                    min="1"
                    defaultValue={
                      tournament.dailyMatchLimit
                    }
                    className="theme-input rounded-xl border px-4 py-3"
                  />
                </label>

                <label className="grid gap-2">
                  <span className="text-xs font-black text-[var(--theme-text-secondary)]">
                    Result Deadline Hours
                  </span>

                  <input
                    name="resultDeadlineHours"
                    type="number"
                    min="1"
                    defaultValue={tournament.resultDeadlineHours}
                    className="theme-input rounded-xl border px-4 py-3"
                  />
                </label>

                <label className="grid gap-2">
                  <span className="text-xs font-black text-[var(--theme-text-secondary)]">
                    Matches Per Participant / Day
                  </span>

                  <input
                    name="matchesPerParticipantPerDay"
                    type="number"
                    min="1"
                    defaultValue={
                      tournament.matchesPerParticipantPerDay
                    }
                    className="theme-input rounded-xl border px-4 py-3"
                  />
                </label>

                <label className="grid gap-2">
                  <span className="text-xs font-black text-[var(--theme-text-secondary)]">
                    Match Duration Minutes
                  </span>

                  <input
                    name="matchDurationMinutes"
                    type="number"
                    min="5"
                    defaultValue={
                      tournament.matchDurationMinutes
                    }
                    className="theme-input rounded-xl border px-4 py-3"
                  />
                </label>

                <div className="lg:col-span-3">
                  <button
                    disabled={
                      busy
                    }
                    className="theme-primary-button min-h-11 rounded-xl px-5 py-3 text-sm font-black disabled:opacity-40"
                  >
                    Save Scheduling Rules
                  </button>
                </div>
              </form>
            </FcPanel>

            <FcPanel className="p-5 sm:p-6">
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-sky-700 dark:text-[#7dd3fc]">
                Organizer Tools
              </p>
              <p className="mt-2 text-sm text-[var(--theme-text-secondary)]">
                Preview a schedule before applying it. The planner respects daily capacity, participant limits and result deadlines.
              </p>
              <div className="mt-4 flex flex-wrap gap-3">
                <button type="button" disabled={busy} onClick={() => void runSmartSchedule(false)} className="theme-secondary-button min-h-11 rounded-xl border px-4 py-3 text-sm font-black text-sky-700 disabled:opacity-40 dark:border-sky-400/35 dark:text-[#7dd3fc]">
                  Preview Smart Schedule
                </button>
                <button type="button" disabled={busy} onClick={() => void runSmartSchedule(true)} className="theme-primary-button min-h-11 rounded-xl px-4 py-3 text-sm font-black disabled:opacity-40">
                  Apply Schedule
                </button>
                <button type="button" disabled={busy} onClick={() => void saveTemplate()} className="theme-secondary-button min-h-11 rounded-xl border px-4 py-3 text-sm font-black disabled:opacity-40">
                  Save as Template
                </button>
                <button type="button" disabled={busy} onClick={() => void exportVerifiedResults()} className="theme-secondary-button min-h-11 rounded-xl border px-4 py-3 text-sm font-black disabled:opacity-40">
                  Export Verified CSV
                </button>
                <button type="button" disabled={busy} onClick={() => void loadDeadlineCases()} className="theme-secondary-button min-h-11 rounded-xl border px-4 py-3 text-sm font-black text-[var(--theme-primary)] disabled:opacity-40">
                  Review Deadlines
                </button>
              </div>

              {smartSchedule ? (
                <div className="mt-5 grid gap-3 md:grid-cols-2">
                  <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/[0.08] p-4">
                    <p className="text-xs font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-300">Proposed slots</p>
                    <p className="mt-2 text-2xl font-black">{smartSchedule.proposals.length}</p>
                    <ul className="mt-3 space-y-1 text-xs text-[var(--theme-text-secondary)]">
                      {smartSchedule.proposals.slice(0, 5).map((proposal) => (
                        <li key={proposal.fixtureId}>{proposal.fixtureCode} · {new Date(proposal.scheduledAt).toLocaleString()}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded-2xl border border-sky-500/30 bg-sky-500/[0.08] p-4">
                    <p className="text-xs font-black uppercase tracking-wider text-[var(--theme-primary)]">Conflicts requiring attention</p>
                    <p className="mt-2 text-2xl font-black">{smartSchedule.conflicts.length}</p>
                    <ul className="mt-3 space-y-1 text-xs text-[var(--theme-text-secondary)]">
                      {smartSchedule.conflicts.slice(0, 5).map((conflict) => (
                        <li key={conflict.fixtureId}>{conflict.fixtureCode} · {conflict.message}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              ) : null}

              {deadlineCases.length ? (
                <div className="mt-5 space-y-2">
                  {deadlineCases.map((deadlineCase) => (
                    <div key={deadlineCase.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4 text-sm">
                      <div>
                        <p className="font-black">{deadlineCase.fixture.fixtureCode} · {deadlineCase.fixture.homeRegistration?.entryName ?? 'TBD'} vs {deadlineCase.fixture.awayRegistration?.entryName ?? 'TBD'}</p>
                        <p className="mt-1 text-xs text-[var(--theme-text-secondary)]">Due {new Date(deadlineCase.dueAt).toLocaleString()} · {deadlineCase.status}</p>
                      </div>
                      {deadlineCase.status === 'OPEN' ? (
                        <div className="flex gap-2">
                          <button type="button" onClick={() => void reviewDeadlineCase(deadlineCase.id, 'RESOLVED')} className="theme-primary-button min-h-9 rounded-lg px-3 py-2 text-xs font-black">Resolve</button>
                          <button type="button" onClick={() => void reviewDeadlineCase(deadlineCase.id, 'WAIVED')} className="theme-secondary-button min-h-9 rounded-lg border px-3 py-2 text-xs font-black">Waive</button>
                        </div>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}
            </FcPanel>


            <section>
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.18em] text-sky-400">
                    Admin Review
                  </p>

                  <h2 className="mt-1 text-xl font-black">
                    Pending Registrations
                  </h2>
                </div>

                <FcStatusBadge
                  label={
                    `${pending.length} Pending`
                  }
                  tone="amber"
                />
              </div>

              <div className="grid gap-3">
                {pending.map(
                  (
                    registration,
                  ) => (
                    <FcPanel
                      key={
                        registration.id
                      }
                      className="p-5"
                    >
                      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <p className="font-black">
                            {registration.entryName ||
                              registration.members
                                .map(
                                  (
                                    member,
                                  ) =>
                                    member
                                      .user
                                      .player
                                      ?.identity
                                      ?.inGameName ||
                                    member
                                      .user
                                      .fullName,
                                )
                                .join(
                                  ' + ',
                                )}
                          </p>

                          <p className="mt-1 text-xs theme-muted">
                            Registered by{' '}
                            {
                              registration
                                .registeredBy
                                .fullName
                            }
                          </p>
                        </div>

                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={
                              busy
                            }
                            onClick={() =>
                              void review(
                                registration.id,
                                'approve',
                              )
                            }
                            className="theme-primary-button min-h-10 rounded-xl px-4 py-2 text-sm font-black disabled:opacity-40"
                          >
                            Approve
                          </button>

                          <button
                            type="button"
                            disabled={
                              busy
                            }
                            onClick={() =>
                              void review(
                                registration.id,
                                'reject',
                              )
                            }
                            className="min-h-10 rounded-xl border border-red-500/35 px-4 py-2 text-sm font-black text-red-700 disabled:opacity-40 dark:border-red-400/25 dark:text-red-300"
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    </FcPanel>
                  ),
                )}

                {pending.length ===
                0 ? (
                  <FcPanel className="border-dashed p-8 text-center text-sm text-[var(--theme-text-secondary)]">
                    No pending Tournament registrations.
                  </FcPanel>
                ) : null}
              </div>
            </section>
          </>
        ) : (
          <FcPanel className="p-5">
            <p className="text-sm leading-6 text-[var(--theme-text-secondary)]">
              Only authorized League admins can change Tournament registration and scheduling settings.
            </p>
          </FcPanel>
        )}
      </div>
    </AppShell>
  );
}
