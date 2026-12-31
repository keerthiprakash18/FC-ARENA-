'use client';
import { CompactTeamCard } from '@/components/tournaments/compact-team-card';
import { ReplaceTournamentPlayer } from '@/components/tournaments/replace-tournament-player';
import { TeamListExport } from '@/components/tournaments/team-list-export';
import { FootballTeamPicker } from '@/components/tournaments/football-team-picker';
import { squadSlotLabel } from '@/lib/team-slots';
import { useRouteLeague } from '@/lib/active-league';
import { normalizeTeamName } from '@/lib/entry-name';


import { confirmAction } from '@/components/fc/confirmation-provider';
import { FcNotice } from '@/components/fc/fc-ui';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useRecoverableLoad } from '@/lib/use-recoverable-load';
import {
  useMemo,
  useState,
} from 'react';

import {
  AppShell,
} from '@/components/app/app-shell';
import {
  BackHeader,
} from '@/components/app/back-header';
import {
  FcEmptyState,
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

import {
  EntryLogoUpload,
} from '@/components/tournaments/entry-logo-upload';
import {
  authenticatedRequest,
  getCurrentUser,
  type CurrentUser,
} from '@/lib/auth-client';


interface EntryMember {
  slotIndex?: number;
  slotLabel?: string;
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


interface Entry {
  id: string;
  entryName: string | null;
  entryLogoUrl: string | null;
  fixtureCount: number;
  canManageLogo?: boolean;
  status: string;
  members: EntryMember[];
}


interface RoleAssignment {
  id: string;
  userId: string;
  role: string;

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


interface Tournament extends EntryLimitTournament {
  leagueId?: string;
  id: string;
  name: string;
  status: string;
  mode: string;
  maxEntries: number;
  isLeagueAdmin: boolean;
  canManageParticipants?: boolean;
  canManageAdmins?: boolean;
}


interface TournamentResponse {
  success: true;
  data: {
    tournament: Tournament;
  };
  error: null;
}


interface EntriesResponse {
  success: true;
  data: {
    maxEntries: number;
    entries: Entry[];
  };
  error: null;
}


export default function TournamentTeamsPage() {
  const {
    tournamentId,
  } =
    useParams<{
      tournamentId: string;
    }>();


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
    entries,
    setEntries,
  ] =
    useState<Entry[]>(
      [],
    );

  const [
    roleAssignments,
    setRoleAssignments,
  ] =
    useState<RoleAssignment[]>(
      [],
    );

  const [
    editingId,
    setEditingId,
  ] =
    useState<string | null>(
      null,
    );

  const [
    editName,
    setEditName,
  ] =
    useState('');

  const [
    editLogo,
    setEditLogo,
  ] =
    useState('');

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


  async function loadEntries() {
    const teams =
      await authenticatedRequest<EntriesResponse>(
        `/tournaments/${tournamentId}/entries`,
      );

    setEntries(
      teams.data.entries,
    );
  }


  async function loadMatchAdmins() {
    const response =
      await authenticatedRequest<{
        success: true;

        data: {
          assignments:
            RoleAssignment[];
        };

        error: null;
      }>(
        `/security/roles/TOURNAMENT/${tournamentId}`,
      );

    setRoleAssignments(
      response.data.assignments,
    );
  }


  const [teamSearch, setTeamSearch] = useState('');
  const filteredEntries = useMemo(() => {
    const query = teamSearch.trim().toLocaleLowerCase();
    return query ? entries.filter(entry => [entry.entryName, ...entry.members.flatMap(member => [member.user.fullName, member.user.player?.identity?.inGameName, member.user.player?.playerCode])].some(value => value?.toLocaleLowerCase().includes(query))) : entries;
  }, [entries, teamSearch]);
  const [roleError, setRoleError] = useState('');
  useRouteLeague(user?.id, tournament?.id === tournamentId ? tournament.leagueId : null);

  const initialLoad = useRecoverableLoad(async signal => {
    const [current, competition, teams] = await Promise.all([
      getCurrentUser({ signal }),
      authenticatedRequest<TournamentResponse>(`/tournaments/${tournamentId}`, { signal }),
      authenticatedRequest<EntriesResponse>(`/tournaments/${tournamentId}/entries`, { signal }),
    ]);
    if (signal.aborted) return;
    const next = competition.data.tournament;
    setUser(current); setTournament({ ...next, canManageParticipants: next.canManageParticipants ?? next.isLeagueAdmin });
    setEntries(teams.data.entries);
    if (next.canManageAdmins) {
      try { await loadMatchAdmins(); setRoleError(''); }
      catch { if (!signal.aborted) setRoleError('Match admin details could not load. Your team registrations are still available.'); }
    }
  }, tournamentId);

  const totalFixtures =
    useMemo(
      () =>
        entries.reduce(
          (
            sum,
            entry,
          ) =>
            sum +
            entry.fixtureCount,
          0,
        ),
      [
        entries,
      ],
    );


  const matchAdminAssignments =
    useMemo(
      () =>
        roleAssignments.filter(
          (
            assignment,
          ) =>
            assignment.role ===
            'MATCH_OFFICIAL',
        ),
      [
        roleAssignments,
      ],
    );


  const currentMatchAdmin =
    matchAdminAssignments[0] ??
    null;


  function matchAdminAssignmentFor(
    userId: string,
  ) {
    return (
      matchAdminAssignments.find(
        (
          assignment,
        ) =>
          assignment.userId ===
          userId,
      ) ??
      null
    );
  }


  async function assignMatchAdmin(
    targetUserId: string,
  ) {
    if (
      !tournament
        ?.canManageAdmins
    ) {
      return;
    }

    if (
      currentMatchAdmin &&
      currentMatchAdmin.userId !==
        targetUserId
    ) {
      setError(
        'Only one Tournament Match Admin is enabled at a time. Remove the current Match Admin first.',
      );

      return;
    }

    setBusy(
      true,
    );

    setError('');
    setMessage('');

    try {
      await authenticatedRequest(
        '/security/roles',
        {
          method:
            'POST',

          body:
            JSON.stringify({
              userId:
                targetUserId,

              role:
                'MATCH_OFFICIAL',

              scopeType:
                'TOURNAMENT',

              scopeId:
                tournamentId,
            }),
        },
      );

      setMessage(
        'Tournament Match Admin assigned. This player can now update fixtures and confirm match results for this Tournament.',
      );

      await loadMatchAdmins();
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to assign Match Admin.',
      );
    } finally {
      setBusy(
        false,
      );
    }
  }


  async function removeMatchAdmin(
    assignmentId: string,
  ) {
    if (
      !tournament
        ?.canManageAdmins
    ) {
      return;
    }

    if (!(await confirmAction({ title: 'Remove Match Admin access?', description: 'Remove this player’s Match Admin role for this tournament? They will lose the access granted by this role.', confirmLabel: 'Remove access', destructive: true }))) return;

    setBusy(
      true,
    );

    setError('');
    setMessage('');

    try {
      await authenticatedRequest(
        `/security/roles/${assignmentId}`,
        {
          method:
            'DELETE',
        },
      );

      setMessage(
        'Tournament Match Admin access removed.',
      );

      await loadMatchAdmins();
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to remove Match Admin.',
      );
    } finally {
      setBusy(
        false,
      );
    }
  }


  const preActive =
    tournament
      ? [
          'DRAFT',
          'REGISTRATION_OPEN',
          'REGISTRATION_CLOSED',
        ].includes(
          tournament.status,
        )
      : false;


  const canManageEntries =
    Boolean(
      tournament
        ?.canManageAdmins &&
      preActive &&
      totalFixtures ===
        0,
    );
  const isDuo = tournament?.mode === 'DUO';
  const canAssignDuoClub = Boolean(tournament?.canManageParticipants &&
    !['COMPLETED', 'CANCELLED'].includes(tournament.status) && isDuo);

  function canEditTeam(entry: Entry) {
    return isDuo
      ? canAssignDuoClub && ['APPROVED', 'PENDING'].includes(entry.status) && entry.members.length === 2
      : Boolean(tournament?.canManageParticipants && canManageEntries);
  }


  function beginEdit(
    entry: Entry,
  ) {
    setEditingId(
      entry.id,
    );

    setEditName(
      entry.entryName ??
      '',
    );

    setEditLogo(
      entry.entryLogoUrl ??
      '',
    );

    setError(
      '',
    );

    setMessage(
      '',
    );
  }


  async function saveEdit(
    entry: Entry,
  ) {
    if (busy || !canEditTeam(entry)) return;
    const entryId = entry.id;
    if (entries.some((entry) => entry.id !== entryId && normalizeTeamName(entry.entryName ?? '') === normalizeTeamName(editName))) {
      setMessage('');
      setError(`“${editName.trim()}” already exists in this Tournament. Choose a different team name.`);
      return;
    }
    if (
      !editName.trim()
    ) {
      setError(
        'Team name cannot be empty.',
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
        `/tournaments/${tournamentId}/entries/${entryId}`,
        {
          method:
            'PATCH',

          body:
            JSON.stringify({
              entryName:
                editName.trim(),

              entryLogoUrl: isDuo ? undefined : editLogo.trim() || undefined,
            }),
        },
      );

      setEditingId(
        null,
      );

      setMessage(
        isDuo ? 'Club assignment saved.' : 'Team updated successfully.',
      );

      await loadEntries();
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to update team.',
      );
    } finally {
      setBusy(
        false,
      );
    }
  }


  async function deleteTeam(
    entry: Entry,
  ) {
    if (
      !canManageEntries
    ) {
      return;
    }

    const confirmed =
      (await confirmAction(
        { title: 'Delete tournament team?', description: `Permanently remove “${entry.entryName ?? 'this team'}” from this tournament? This cannot be undone.`, confirmLabel: 'Delete team', destructive: true },
      ));

    if (
      !confirmed
    ) {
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
        `/tournaments/${tournamentId}/entries/${entry.id}`,
        {
          method:
            'DELETE',
        },
      );

      if (
        editingId ===
        entry.id
      ) {
        setEditingId(
          null,
        );
      }

      setMessage(
        'Team deleted from Tournament.',
      );

      await loadEntries();
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to delete team.',
      );
    } finally {
      setBusy(
        false,
      );
    }
  }


  if (initialLoad.error) return <AppShell currentUser={user ?? undefined}><FcErrorState message={initialLoad.error} onRetry={initialLoad.retry} /></AppShell>;

  if (
    !user ||
    !tournament || tournament.id !== tournamentId
  ) {
    return (
      <FcLoadingScreen
        label="Loading Tournament Teams..."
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
      <div className="space-y-6" data-refresh-lock={busy ? 'true' : undefined}>
        <BackHeader
          backHref={
            `/tournaments/${tournamentId}`
          }
          backLabel="Tournament Overview"
          eyebrow={
            tournament.name
          }
          title="Teams"
          subtitle="Tournament teams and players. Admins can replace an unavailable player in the same entry, including after fixtures are generated."
          action={
            <FcStatusBadge
              label={
                tournament.status
              }
              tone={
                tournament.status ===
                'ACTIVE'
                  ? 'emerald'
                  : 'amber'
              }
            />
          }
        />

        <TournamentNavigation
          tournamentId={
            tournamentId
          }
        />
        <FcNotice tone="error">{roleError}</FcNotice>


        <TournamentFixtureStart tournament={{ ...tournament,
          approvedEntries: entries.filter(entry => entry.status === 'APPROVED').length,
          pendingEntries: entries.filter(entry => entry.status === 'PENDING').length }} />

        <TournamentEntryLimit tournament={{ ...tournament, approvedEntries: entries.filter(entry => entry.status === 'APPROVED').length }}
          onUpdated={maxEntries => setTournament(current => current ? { ...current, maxEntries } : current)} />

        {tournament.canManageParticipants ? (
          <FcPanel className="p-4 sm:p-5">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.08em] text-sky-400">
                  Tournament Match Admin
                </p>

                <p className="mt-1 max-w-2xl text-sm leading-6 text-[var(--theme-text-secondary)]">
                  Assign one linked Tournament player to update existing fixtures, use OCR and submit, confirm, correct or reverse Match results. This does not grant League Admin or Tournament settings access.
                </p>
              </div>

              {currentMatchAdmin ? (
                <div className="flex flex-col gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/[0.08] px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-[0.12em] text-emerald-700 dark:text-emerald-300">
                      Active Match Admin
                    </p>

                    <p className="mt-1 text-sm font-black">
                      {currentMatchAdmin.user.player
                        ?.identity
                        ?.inGameName ||
                        currentMatchAdmin.user.fullName}
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={
                      busy
                    }
                    onClick={() =>
                      void removeMatchAdmin(
                        currentMatchAdmin.id,
                      )
                    }
                    className="inline-flex min-h-9 items-center justify-center rounded-[9px] border border-red-500/35 px-3 text-xs font-semibold text-red-700 disabled:opacity-40 dark:border-red-400/25 dark:text-red-300"
                  >
                    Remove
                  </button>
                </div>
              ) : (
                <span className="rounded-xl border border-[var(--theme-border)] px-4 py-3 text-xs font-semibold text-[var(--theme-text-secondary)]">
                  Not assigned
                </span>
              )}
            </div>
          </FcPanel>
        ) : null}


        {tournament.canManageParticipants ? (
          <FcPanel className="p-4 sm:p-5">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.08em] text-[var(--theme-text-secondary)]">
                  Participant Management
                </p>

                <p className="mt-1 max-w-2xl text-sm leading-6 text-[var(--theme-text-secondary)]">
                  {canAssignDuoClub
                    ? 'Use Assign club for an existing Duo. You can save the club after fixtures are generated, and both players will see it in Your Duo.'
                    : 'Add or remove entries before fixtures are generated. Use Replace player to keep the existing group, fixtures and results.'}
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {tournament.canManageSettings ? (
                  <Link href={`/tournaments/${tournamentId}/settings#team-logo-permissions`}
                    className="theme-secondary-button inline-flex min-h-11 items-center rounded-[10px] px-4 text-sm font-bold">
                    Team logo permissions
                  </Link>
                ) : null}
                <Link
                  href={
                    `/tournaments/${tournamentId}/registration`
                  }
                  className="theme-secondary-button inline-flex min-h-11 items-center justify-center rounded-[10px] border px-4 text-sm font-black transition"
                >
                  Registrations
                </Link>

                {canManageEntries ? (
                  <Link
                    href={
                      `/tournaments/${tournamentId}/wizard/teams`
                    }
                    className="theme-primary-button inline-flex min-h-11 items-center justify-center rounded-[10px] px-4 text-sm font-black"
                  >
                    + Add / Manage Teams
                  </Link>
                ) : null}
              </div>
            </div>
          </FcPanel>
        ) : null}


        {tournament.canManageParticipants &&
        !canManageEntries ? (
          <div className="rounded-2xl border border-sky-400/20 bg-sky-400/[0.05] p-4 text-sm leading-6 text-[var(--theme-primary)]">
            {totalFixtures >
            0
              ? 'Generated fixtures are protected. Use Replace player in a team card to change its player while keeping the existing schedule and results.'
              : 'Adding or removing entries is locked after the tournament starts. Player replacement remains available until the tournament is completed or cancelled.'}
          </div>
        ) : null}


        <FcNotice>{message}</FcNotice>
        <FcNotice tone="error">{error}</FcNotice>


        <TeamListExport tournamentId={tournamentId} approvedCount={entries.filter(entry => entry.status === 'APPROVED').length} />
        {entries.length > 0 ? <label id="tournament-teams" className="grid scroll-mt-24 gap-2 text-sm font-semibold">Find a team or player
          <input type="search" value={teamSearch} onChange={event => setTeamSearch(event.target.value)} placeholder="Team name, player name or ID" className="theme-input min-h-11 w-full rounded-xl border px-4 text-sm" />
          <span className="text-xs font-normal text-[var(--theme-text-secondary)]" role="status">{filteredEntries.length} of {entries.length} teams · Open a card for players and actions</span>
        </label> : null}
        {entries.length ===
        0 ? (
          <FcEmptyState
            title="No Tournament teams yet"
            description="Teams will appear here once entries are added or approved."
            actionLabel="Open Registration"
            actionHref={
              `/tournaments/${tournamentId}/registration`
            }
          />
        ) : (
          <section className="grid grid-cols-2 items-start gap-3 md:gap-4 xl:grid-cols-3" aria-label="Tournament teams">
            {!filteredEntries.length ? <p className="col-span-2 py-8 text-center text-sm text-[var(--theme-text-secondary)]">No teams match your search.</p> : null}
            {filteredEntries.map(
              entry => {
                const playerNames = entry.members.map(({ user }) => user.player?.identity?.inGameName || user.fullName).join(' + ');
                const name = entry.entryName || (isDuo && playerNames) || 'Unnamed Team';
                const editing = editingId === entry.id && canEditTeam(entry);
                return <CompactTeamCard key={entry.id} name={name} logoUrl={entry.entryLogoUrl} status={entry.status} fixtureCount={entry.fixtureCount} memberCount={entry.members.length} editing={editing}
                  action={isDuo && canEditTeam(entry) ? (
                    <button type="button" className="theme-secondary-button mt-2 min-h-11 w-full rounded-lg px-2 text-xs font-bold disabled:opacity-40"
                      aria-label={`Assign club for ${playerNames}`} disabled={busy} onClick={() => beginEdit(entry)}>
                      {entry.entryName ? 'Change club' : 'Assign club'}
                    </button>
                  ) : undefined}>
                  {editing ? (
                    <form className="space-y-3" onSubmit={event => { event.preventDefault(); void saveEdit(entry); }}>
                      {isDuo && <p className="theme-muted break-words text-sm">{playerNames}</p>}
                      <FootballTeamPicker tournamentId={tournamentId} excludeEntryId={entry.id} label={isDuo ? 'Club or team name' : 'Team Name'} value={editName} onChange={setEditName} disabled={busy} />

                      {!isDuo && <label className="grid gap-2">
                        <span className="text-xs font-black uppercase tracking-wider text-[var(--theme-text-secondary)]">
                          Logo URL — optional
                        </span>

                        <input
                          value={
                            editLogo
                          }
                          onChange={
                            (
                              event,
                            ) =>
                              setEditLogo(
                                event
                                  .target
                                  .value,
                              )
                          }
                          placeholder="https://..."
                          className="theme-input rounded-xl border px-4 py-3 outline-none focus:border-sky-500/60"
                        />
                      </label>}

                      <div className="flex flex-wrap gap-2">
                        <button
                          type="submit"
                          disabled={
                            busy
                          }
                          className="theme-primary-button min-h-10 rounded-xl px-4 py-2.5 text-xs font-black disabled:opacity-40"
                        >
                          {busy
                            ? 'Saving...'
                            : isDuo ? 'Save club' : 'Save Changes'}
                        </button>

                        <button
                          type="button"
                          disabled={
                            busy
                          }
                          onClick={() =>
                            setEditingId(
                              null,
                            )
                          }
                          className="theme-secondary-button min-h-10 rounded-xl border px-4 py-2.5 text-xs font-black disabled:opacity-40"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <div className="space-y-2 border-t border-[var(--theme-border)] pt-3">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[10.5px] font-black uppercase tracking-[0.1em] text-[var(--theme-text-secondary)]">Registered players</p>
                          <span className="rounded-full border border-sky-500/35 bg-sky-500/12 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:text-[#7dd3fc]">{entry.members.length}</span>
                        </div>
                        {entry.members.length ? entry.members.map((member, index) => {
                          const displayName = member.user.player?.identity?.inGameName || member.user.fullName;
                          const slotIdx = member.slotIndex ?? index;
                          const roleLabel = member.slotLabel ?? squadSlotLabel(slotIdx, tournament.mode);
                          const isCaptain = slotIdx === 0 && (tournament.mode === 'TEAM' || tournament.mode === 'DUO');
                          const badge = displayName.trim().slice(0, 2).toUpperCase() || 'FC';
                          return (
                            <Link
                              key={member.user.id}
                              href={`/discover/players/${member.user.id}`}
                              className="flex items-center gap-3 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] px-3 py-2.5 text-[var(--theme-text)] transition hover:border-sky-500/50 dark:border-[#38bdf8]/20 dark:bg-[#081320] dark:hover:border-[#38bdf8]/50"
                            >
                              <span
                                aria-hidden="true"
                                className={`grid h-9 w-9 shrink-0 place-items-center rounded-full border text-[11px] font-black ${
                                  isCaptain
                                    ? 'border-sky-500/50 bg-sky-500/12 text-sky-800 dark:border-[#7dd3fc]/60 dark:bg-[#38bdf8]/18 dark:text-[#bae6fd]'
                                    : 'border-[var(--theme-border)] bg-[var(--theme-surface)] text-[var(--theme-text)]'
                                }`}
                              >
                                {badge}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {tournament.mode === 'TEAM' || tournament.mode === 'DUO' ? (
                                    <span className={`rounded-md px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider ${
                                      isCaptain
                                        ? 'border border-sky-500/40 bg-sky-500/12 text-sky-800 dark:border-[#38bdf8]/45 dark:bg-[#38bdf8]/18 dark:text-[#bae6fd]'
                                        : 'border border-[var(--theme-border)] bg-[var(--theme-surface)] text-[var(--theme-text-secondary)]'
                                    }`}>
                                      {roleLabel}
                                    </span>
                                  ) : null}
                                  <span className="font-mono text-[10px] font-semibold text-[var(--theme-text-secondary)]">
                                    {member.user.player?.playerCode || 'FC Arena player'}
                                  </span>
                                </div>
                                <p className="mt-0.5 truncate text-sm font-extrabold text-[var(--theme-text)]">{displayName}</p>
                              </div>
                              <span aria-hidden="true" className="text-base font-bold text-[var(--theme-text-secondary)]">›</span>
                            </Link>
                          );
                        }) : <p className="text-xs text-[var(--theme-text-secondary)]">No linked players recorded.</p>}
                      </div>

                      {tournament.canManageParticipants && !['COMPLETED', 'CANCELLED'].includes(tournament.status) && ['APPROVED', 'PENDING'].includes(entry.status) && entry.members.length > 0 ? (
                        <ReplaceTournamentPlayer tournamentId={tournamentId} mode={tournament.mode} entry={entry} onReplaced={async notice => {
                          await loadEntries();
                          setMessage(notice);
                          setError('');
                          if (tournament.canManageAdmins) await loadMatchAdmins();
                        }} />
                      ) : null}

                      {entry.canManageLogo ? (
                        <div className="mt-4 border-t border-[var(--theme-border)] pt-4">
                          <p className="mb-3 text-[10px] font-black uppercase tracking-[0.12em] theme-muted">
                            Team Logo
                          </p>

                          <EntryLogoUpload
                            tournamentId={
                              tournamentId
                            }
                            registrationId={
                              entry.id
                            }
                            entryName={
                              entry.entryName ||
                              'FC Team'
                            }
                            logoUrl={
                              entry.entryLogoUrl
                            }
                            compact
                            onChanged={
                              async () => {
                                await loadEntries();
                              }
                            }
                          />
                        </div>
                      ) : null}


                      {tournament.canManageAdmins ? (
                        <div className="mt-4 space-y-2 border-t border-[var(--theme-border)] pt-4">
                          <p className="text-[10px] font-black uppercase tracking-[0.12em] theme-muted">
                            Match Admin Access
                          </p>

                          {entry.members.length >
                          0 ? (
                            entry.members.map(
                              (
                                member,
                              ) => {
                                const assignment =
                                  matchAdminAssignmentFor(
                                    member.user.id,
                                  );

                                const displayName =
                                  member.user.player
                                    ?.identity
                                    ?.inGameName ||
                                  member.user.fullName;

                                return (
                                  <div
                                    key={
                                      member.user.id
                                    }
                                    className="flex flex-col gap-2 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3 sm:flex-row sm:items-center sm:justify-between"
                                  >
                                    <div className="min-w-0">
                                      <div className="flex flex-wrap items-center gap-2">
                                        <p className="truncate text-sm font-black">
                                          {
                                            displayName
                                          }
                                        </p>

                                        {assignment ? (
                                          <span className="rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-1 text-[9px] font-black text-emerald-700 dark:border-emerald-400/25 dark:text-emerald-300">
                                            MATCH ADMIN
                                          </span>
                                        ) : null}
                                      </div>

                                      <p className="mt-1 text-[10px] theme-muted">
                                        {member.user.player
                                          ?.playerCode ||
                                          member.user.fullName}
                                      </p>
                                    </div>

                                    {assignment ? (
                                      <button
                                        type="button"
                                        disabled={
                                          busy
                                        }
                                        onClick={() =>
                                          void removeMatchAdmin(
                                            assignment.id,
                                          )
                                        }
                                        className="inline-flex min-h-10 items-center justify-center rounded-[10px] border border-red-500/35 bg-red-500/[0.06] px-3.5 text-xs font-semibold text-red-700 disabled:opacity-40 dark:border-red-400/25 dark:text-red-300"
                                      >
                                        Remove Match Admin
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={
                                          busy ||
                                          Boolean(
                                            currentMatchAdmin,
                                          )
                                        }
                                        onClick={() =>
                                          void assignMatchAdmin(
                                            member.user.id,
                                          )
                                        }
                                        className="theme-primary-button inline-flex min-h-10 items-center justify-center rounded-[10px] px-3.5 text-xs font-black disabled:cursor-not-allowed disabled:opacity-40"
                                      >
                                        {currentMatchAdmin
                                          ? 'Remove Current Admin First'
                                          : 'Make Match Admin'}
                                      </button>
                                    )}
                                  </div>
                                );
                              },
                            )
                          ) : (
                            <p className="rounded-xl border border-sky-400/15 bg-sky-400/[0.04] p-3 text-xs leading-5 text-[var(--theme-primary)]">
                              This team does not have a linked FC ARENA player account yet, so Match Admin access cannot be assigned from this entry.
                            </p>
                          )}
                        </div>
                      ) : null}


                      {tournament.canManageParticipants &&
                      canManageEntries ? (
                        <div className="mt-4 flex flex-wrap gap-2 border-t border-[var(--theme-border)] pt-4">
                          {!isDuo && <button
                            type="button"
                            disabled={
                              busy
                            }
                            onClick={() =>
                              beginEdit(
                                entry,
                              )
                            }
                            className="theme-secondary-button inline-flex min-h-10 items-center justify-center rounded-[10px] border px-3.5 text-xs font-semibold transition disabled:opacity-40"
                          >
                            Edit Team
                          </button>}

                          <button
                            type="button"
                            disabled={
                              busy
                            }
                            onClick={() =>
                              void deleteTeam(
                                entry,
                              )
                            }
                            className="inline-flex min-h-10 items-center justify-center rounded-[10px] border border-red-500/35 bg-red-500/[0.06] px-3.5 text-xs font-semibold text-red-700 transition hover:bg-red-500/[0.12] disabled:opacity-40 dark:border-red-400/30 dark:text-red-300"
                          >
                            Delete Team
                          </button>
                        </div>
                      ) : null}
                    </>
                  )}
                </CompactTeamCard>;
              },
            )}
          </section>
        )}


        <FcPanel className="p-5">
          <p className="text-sm leading-6 text-[var(--theme-text-secondary)]">
            {entries.length} of {tournament.maxEntries} Tournament entry slots currently contain real team data.
          </p>
        </FcPanel>
      </div>
    </AppShell>
  );
}
