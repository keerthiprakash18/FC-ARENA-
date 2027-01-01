'use client';
import { FootballTeamPicker } from '@/components/tournaments/football-team-picker';
import { confirmAction } from '@/components/fc/confirmation-provider';
import { normalizeTeamName } from '@/lib/entry-name';
import { formatFixtureDateLong } from '@/lib/matchday-dates';
import { squadSlotLabel } from '@/lib/team-slots';
import { useRouteLeague } from '@/lib/active-league';
import Link from 'next/link';


import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useRecoverableLoad } from '@/lib/use-recoverable-load';
import type {
  FormEvent,
} from 'react';
import {
  Suspense,
  useMemo,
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
import { WhatsappGroupCard } from '@/components/tournaments/whatsapp-group-card';
import { safeWhatsappGroupUrl } from '@/lib/whatsapp-group-url';

import {
  authenticatedRequest,
  type CurrentUser,
  getCurrentUser,
} from '@/lib/auth-client';


interface Tournament extends EntryLimitTournament {
  leagueId?: string;
  id: string;
  name: string;
  code: string;
  whatsappGroupUrl?: string | null;
  mode: string;
  status: string;
  registrationMode: string;
  teamSize: number;
  maxEntries: number;
  approvedEntries: number;
  isLeagueAdmin: boolean;
  canManageParticipants?: boolean;
  pendingEntries?: number;
  registeredEntries?: number;
}


interface RegistrationMember {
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


interface Registration {
  id: string;
  entryName: string | null;
  entryLogoUrl: string | null;
  status: string;
  createdAt: string;
  reviewedAt: string | null;

  registeredBy?: {
    id: string;
    fullName: string;

    player: {
      playerCode: string;

      identity: {
        inGameName: string;
      } | null;
    } | null;
  };

  members: RegistrationMember[];
}


interface TournamentResponse {
  data: {
    tournament: Tournament;
  };
}


interface MyRegistrationResponse {
  data: {
    registration: Registration | null;
    canEdit?: boolean;
    canEditRoster?: boolean;
    editLockReason?: string | null;
    canManageLogo?: boolean;
    logoLockReason?: string | null;
  };
}


interface RegistrationsResponse {
  data: {
    registrations: Registration[];
  };
}

interface EntriesResponse {
  data: {
    entries: Registration[];
  };
}


interface MutationResponse {
  data: {
    message: string;
    whatsappGroupUrl?: string | null;
  };
}


function statusTone(
  status: string,
):
  | 'emerald'
  | 'amber'
  | 'red'
  | 'slate'
  | 'cyan' {
  if (
    status ===
    'APPROVED'
  ) {
    return 'emerald';
  }

  if (
    status ===
    'PENDING'
  ) {
    return 'amber';
  }

  if (
    status ===
    'REJECTED'
  ) {
    return 'red';
  }

  return 'slate';
}


function memberGameName(
  registration:
    Registration,
) {
  return (
    registration
      .members[0]
      ?.user
      .player
      ?.identity
      ?.inGameName ||
    registration
      .registeredBy
      ?.player
      ?.identity
      ?.inGameName ||
    registration
      .members[0]
      ?.user
      .fullName ||
    registration
      .registeredBy
      ?.fullName ||
    'Unknown Player'
  );
}


function memberPlayerCode(
  registration:
    Registration,
) {
  return (
    registration
      .members[0]
      ?.user
      .player
      ?.playerCode ||
    registration
      .registeredBy
      ?.player
      ?.playerCode ||
    '—'
  );
}


function TournamentRegistrationPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const pendingOnly = searchParams.get('view') === 'pending';
  const [registrationScope, setRegistrationScope] = useState('');
  const initializedIdentity = useRef('');
  const {
    tournamentId,
  } =
    useParams<{
      tournamentId:
        string;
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
    playerCodes,
    setPlayerCodes,
  ] =
    useState('');

  const [
    gameName,
    setGameName,
  ] =
    useState('');

  const [
    myRegistration,
    setMyRegistration,
  ] =
    useState<Registration | null>(
      null,
    );

  const [canEditMyRegistration, setCanEditMyRegistration] = useState(false);
  const [canEditMyRoster, setCanEditMyRoster] = useState(false);
  const [editLockReason, setEditLockReason] = useState<string | null>(null);
  const [logoLockReason, setLogoLockReason] = useState<string | null>('Team logo uploads are unavailable.');

  const [
    registrations,
    setRegistrations,
  ] =
    useState<Registration[]>(
      [],
    );

  const [entries, setEntries] = useState<Registration[]>([]);
  const [teamJoinMode, setTeamJoinMode] = useState<'INDIVIDUAL' | 'ROSTER'>('INDIVIDUAL');
  const [squadTeamName, setSquadTeamName] = useState('');
  const [chosenSlotIndex, setChosenSlotIndex] = useState<number | null>(null);
  const [teamRosterSlots, setTeamRosterSlots] = useState<Record<number, string>>({});
  const [entriesRefreshKey, setEntriesRefreshKey] = useState(0);

  const [registrationSaved, setRegistrationSaved] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [approvedWhatsappUrl, setApprovedWhatsappUrl] = useState<string | null>(null);

  const [
    busy,
    setBusy,
  ] =
    useState(false);

  const [
    reviewBusy,
    setReviewBusy,
  ] =
    useState<string | null>(
      null,
    );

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

  const [
    editingMyRegistration,
    setEditingMyRegistration,
  ] = useState(false);

  const [
    editEntryName,
    setEditEntryName,
  ] = useState('');

  const [
    editPlayerCodes,
    setEditPlayerCodes,
  ] = useState('');

  const [
    editBusy,
    setEditBusy,
  ] = useState(false);


  async function refreshTournament() {
    const response =
      await authenticatedRequest<TournamentResponse>(
        `/tournaments/${tournamentId}`,
      );

    const next = { ...response.data.tournament, canManageParticipants: response.data.tournament.canManageParticipants ?? response.data.tournament.isLeagueAdmin };
    setTournament(next);
    return next;
  }


  async function refreshRegistrationState(
    nextTournament:
      Tournament,
    signal?: AbortSignal,
  ) {
    const myResponse =
      await authenticatedRequest<MyRegistrationResponse>(
        `/tournaments/${tournamentId}/my-registration`, { signal },
      );
    if (signal?.aborted) return;

    setMyRegistration(
      myResponse
        .data
        .registration,
    );
    setCanEditMyRegistration(Boolean(myResponse.data.canEdit));
    setCanEditMyRoster(Boolean(myResponse.data.canEditRoster));
    setEditLockReason(myResponse.data.editLockReason ?? null);
    setLogoLockReason(myResponse.data.canManageLogo ? null : myResponse.data.logoLockReason ?? 'Team logo uploads are unavailable.');

    if (
      nextTournament
        .canManageParticipants
    ) {
      const response =
        await authenticatedRequest<RegistrationsResponse>(
          `/tournaments/${tournamentId}/registrations`, { signal },
        );
      if (signal?.aborted) return;

      setRegistrations(
        response
          .data
          .registrations,
      );
    }
    if (nextTournament.teamSize > 1) {
      const entriesResponse = await authenticatedRequest<EntriesResponse>(
        `/tournaments/${tournamentId}/entries`,
        { signal },
      ).catch(() => null);
      if (signal?.aborted) return;
      if (entriesResponse) {
        setEntries(entriesResponse.data.entries);
        setEntriesRefreshKey((current) => current + 1);
      }
    } else {
      setEntries([]);
    }
    if (!signal?.aborted) setRegistrationScope(tournamentId);
  }


  useRouteLeague(user?.id, tournament?.id === tournamentId ? tournament.leagueId : null);

  const initialLoad = useRecoverableLoad(async signal => {
    const [current, response] = await Promise.all([
      getCurrentUser({ signal }),
      authenticatedRequest<TournamentResponse>(`/tournaments/${tournamentId}`, { signal }),
    ]);
    if (signal.aborted) return;
    const data = response.data.tournament;
    const next = { ...data, canManageParticipants: data.canManageParticipants ?? data.isLeagueAdmin };
    if (tournament?.id !== tournamentId) setRegistrationSaved(false);
    setUser(current); setTournament(next);
    const identityKey = `${current.id}:${tournamentId}`;
    if (initializedIdentity.current !== identityKey) {
      initializedIdentity.current = identityKey;
      setPlayerCodes(next.mode === 'DUO' ? '' : (current.player?.playerCode ?? ''));
      setGameName(current.player?.identity?.inGameName ?? '');
    }
    await refreshRegistrationState(next, signal);
  }, tournamentId);


  const pendingRegistrations =
    useMemo(
      () =>
        registrations.filter(
          (
            registration,
          ) =>
            registration.status ===
            'PENDING',
        ),
      [
        registrations,
      ],
    );


  const approvedRegistrations =
    useMemo(
      () =>
        registrations.filter(
          (
            registration,
          ) =>
            registration.status ===
            'APPROVED',
        ),
      [
        registrations,
      ],
    );

  const formingSquads = useMemo(() => {
    if (!tournament || tournament.teamSize <= 1) return [];
    return entries
      .filter(
        (entry) =>
          ['PENDING', 'APPROVED'].includes(entry.status) &&
          Boolean(entry.entryName?.trim()) &&
          entry.members.length < tournament.teamSize,
      )
      .sort((a, b) => b.members.length - a.members.length);
  }, [entries, tournament]);

  const joinableTeamNames = useMemo(
    () =>
      new Set(
        formingSquads
          .map((entry) => normalizeTeamName(entry.entryName ?? ''))
          .filter(Boolean),
      ),
    [formingSquads],
  );

  const matchedFormingSquad = useMemo(() => {
    const key = normalizeTeamName(squadTeamName);
    if (!key) return null;
    return formingSquads.find((entry) => normalizeTeamName(entry.entryName ?? '') === key) ?? null;
  }, [formingSquads, squadTeamName]);

  const matchedTakenSlots = useMemo(() => {
    if (!matchedFormingSquad) return new Set<number>();
    return new Set(
      matchedFormingSquad.members.map((member, index) => member.slotIndex ?? index),
    );
  }, [matchedFormingSquad]);

  const resolvedSlotIndex = useMemo(() => {
    const size = tournament?.teamSize ?? 0;
    if (size <= 1) return 0;
    if (
      chosenSlotIndex !== null &&
      chosenSlotIndex >= 0 &&
      chosenSlotIndex < size &&
      !matchedTakenSlots.has(chosenSlotIndex)
    ) {
      return chosenSlotIndex;
    }
    for (let slot = 0; slot < size; slot += 1) {
      if (!matchedTakenSlots.has(slot)) return slot;
    }
    return 0;
  }, [chosenSlotIndex, matchedTakenSlots, tournament?.teamSize]);

  async function joinSquadEntry(payload: { registrationId?: string; entryName?: string; slotIndex?: number }) {
    if (!tournament || busy || registrationSaved) return;
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const response = await authenticatedRequest<MutationResponse>(
        `/tournaments/${tournamentId}/squads/join`,
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
      );
      setMessage(response.data.message);
      const safeWa = safeWhatsappGroupUrl(response.data.whatsappGroupUrl);
      if (safeWa) setApprovedWhatsappUrl(safeWa);
      setRegistrationSaved(true);
      setSquadTeamName('');
      setChosenSlotIndex(null);
      try {
        const updatedTournament = await refreshTournament();
        await refreshRegistrationState(updatedTournament);
      } catch {
        setMessage('Squad entry saved. Refreshing your squad details...');
        initialLoad.retry();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to join squad.');
    } finally {
      setBusy(false);
    }
  }

  async function leaveMySquad() {
    if (!tournament || !myRegistration || busy) return;
    const confirmed = await confirmAction({
      title: 'Leave this squad?',
      description: `You will be removed from “${myRegistration.entryName || 'this squad'}” so you can join or create another team while registration is open.`,
      confirmLabel: 'Leave Squad',
      destructive: true,
    });
    if (!confirmed) return;
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const response = await authenticatedRequest<MutationResponse>(
        `/tournaments/${tournamentId}/squads/leave`,
        { method: 'POST' },
      );
      setRegistrationSaved(false);
      setSquadTeamName('');
      setChosenSlotIndex(null);
      setEditingMyRegistration(false);
      setMessage(response.data.message);
      const updatedTournament = await refreshTournament();
      await refreshRegistrationState(updatedTournament);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to leave squad.');
    } finally {
      setBusy(false);
    }
  }


  async function submitRegistration(
    event:
      FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    if (
      !tournament || busy || registrationSaved
    ) {
      return;
    }

    setBusy(
      true,
    );

    setMessage(
      '',
    );

    setError(
      '',
    );

    const data =
      new FormData(
        event.currentTarget,
      );

    const entryName =
      String(
        data.get(
          'entryName',
        ) ??
        '',
      ).trim();

    const codes = (tournament.mode === 'DUO'
      ? [user?.player?.playerCode ?? '', playerCodes]
      : tournament.mode === 'TEAM'
        ? Array.from({ length: tournament.teamSize }, (_, index) =>
            index === 0
              ? (teamRosterSlots[0] ?? user?.player?.playerCode ?? '')
              : (teamRosterSlots[index] ?? ''),
          )
        : playerCodes.split(/[\n,]+/))
      .map(code => code.trim().toUpperCase())
      .filter(Boolean);

    try {
      const individualEntry =
        tournament.teamSize ===
        1;

      const response =
        await authenticatedRequest<MutationResponse>(
          `/tournaments/${tournamentId}/register`,
          {
            method:
              'POST',

            body:
              JSON.stringify(
                individualEntry
                  ? {
                      entryName,
                      inGameName:
                        gameName
                          .trim(),
                    }
                  : {
                      entryName,
                      playerCodes:
                        codes,
                    },
              ),
          },
        );

      setMessage(
        response
          .data
          .message,
      );
      const safeWa = safeWhatsappGroupUrl(response.data.whatsappGroupUrl);
      if (safeWa) setApprovedWhatsappUrl(safeWa);
      setRegistrationSaved(true);

      try {
        const updatedTournament = await refreshTournament();
        await refreshRegistrationState(updatedTournament);
      } catch {
        setMessage('Registration saved. Refreshing your entry details...');
        initialLoad.retry();
      }
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to register.',
      );
    } finally {
      setBusy(
        false,
      );
    }
  }

  function beginEditMyRegistration() {
    if (!myRegistration) return;
    setEditEntryName(myRegistration.entryName ?? '');
    setEditPlayerCodes(myRegistration.members.map((member) => member.user.player?.playerCode ?? '').filter(Boolean).join('\n'));
    setEditingMyRegistration(true);
    setError('');
    setMessage('');
  }

  async function saveMyRegistration() {
    if (!myRegistration || !tournament || editBusy) return;
    setEditBusy(true);
    setError('');
    setMessage('');
    const playerCodes = editPlayerCodes.split(/[\n,]+/).map((value) => value.trim().toUpperCase()).filter(Boolean);
    const currentCodes = myRegistration.members.map((member) => member.user.player?.playerCode ?? '').filter(Boolean);
    const rosterChanged =
      playerCodes.length !== currentCodes.length ||
      playerCodes.some((code, index) => code !== currentCodes[index]);
    try {
      const response = await authenticatedRequest<MutationResponse>(`/tournaments/${tournamentId}/entries/${myRegistration.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          entryName: editEntryName.trim(),
          ...(tournament.teamSize > 1 && canEditMyRoster && rosterChanged ? { playerCodes } : {}),
        }),
      });
      setMessage(response.data.message);
      setEditingMyRegistration(false);
      const updatedTournament = await refreshTournament();
      await refreshRegistrationState(updatedTournament);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update your registration.');
    } finally {
      setEditBusy(false);
    }
  }


  async function reviewRegistration(
    registrationId:
      string,

    action:
      'approve'
      | 'reject',
  ) {
    if (
      !tournament
        ?.canManageParticipants
    ) {
      return;
    }

    setReviewBusy(
      `${registrationId}:${action}`,
    );

    setMessage(
      '',
    );

    setError(
      '',
    );

    try {
      const response =
        await authenticatedRequest<MutationResponse>(
          `/tournaments/${tournamentId}/registrations/${registrationId}/${action}`,
          {
            method:
              'POST',
          },
        );

      setMessage(
        response
          .data
          .message,
      );

      const updatedTournament =
        await refreshTournament();

      await refreshRegistrationState(
        updatedTournament,
      );
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to review registration.',
      );
    } finally {
      setReviewBusy(
        null,
      );
    }
  }


  async function changeRegistration(
    action:
      'open'
      | 'close',
  ) {
    if (
      !tournament
        ?.canManageParticipants
    ) {
      return;
    }

    setBusy(
      true,
    );

    setMessage(
      '',
    );

    setError(
      '',
    );

    try {
      const response =
        await authenticatedRequest<MutationResponse>(
          `/tournaments/${tournamentId}/${action}-registration`,
          {
            method:
              'POST',
          },
        );

      setMessage(
        response
          .data
          .message,
      );

      const updatedTournament =
        await refreshTournament();

      await refreshRegistrationState(
        updatedTournament,
      );
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : `Unable to ${action} registration.`,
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
    !tournament || tournament.id !== tournamentId || registrationScope !== tournamentId
  ) {
    return (
      <FcLoadingScreen
        label="Loading Registration..."
      />
    );
  }


  const registrationOpen =
    tournament.status ===
    'REGISTRATION_OPEN';

  const isIndividualEntry =
    tournament.teamSize ===
    1;
  const isDuo = tournament.mode === 'DUO';
  const isTeam = tournament.mode === 'TEAM';
  const captainCode = user.player?.playerCode;
  const hasInGameName = Boolean(user.player?.identity?.inGameName);

  const hasActiveRegistration =
    myRegistration?.status ===
      'PENDING' ||
    myRegistration?.status ===
      'APPROVED';

  const canSelfRegister =
    registrationOpen &&
    tournament
      .registrationMode !==
      'ADMIN_ONLY' &&
    !hasActiveRegistration;


  return (
    <AppShell
      playerName={
        user.player
          ?.identity
          ?.inGameName
      }
    >
      <div className="space-y-6" data-refresh-lock={busy || editBusy || reviewBusy !== null ? 'true' : undefined}>
        <BackHeader
          backHref={
            `/tournaments/${tournamentId}`
          }
          backLabel="Tournament Overview"
          eyebrow={
            tournament.name
          }
          title="Registration"
          subtitle={
            tournament
              .canManageParticipants
              ? 'Manage player applications and, if you are also competing, register yourself as a Tournament participant.'
              : 'Join this Tournament with your FC ARENA identity and wait for admin approval.'
          }
          action={
            <FcStatusBadge
              label={
                registrationOpen
                  ? 'Registration Open'
                  : 'Registration Closed'
              }
              tone={
                registrationOpen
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
        <div className="theme-panel rounded-2xl border p-4 text-sm" aria-label="Registration totals">
          <strong>{tournament.registeredEntries ?? tournament.approvedEntries + (tournament.pendingEntries ?? 0)} registered</strong>
          {' · '}{tournament.approvedEntries} approved{' · '}{tournament.pendingEntries ?? 0} pending approval
        </div>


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


        <FcPanel className="p-5 sm:p-6">
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-[var(--theme-border)]/70 bg-[var(--theme-elevated)] p-4">
              <p className="text-[10px] uppercase tracking-wider theme-muted">
                Participation
              </p>
              <p className="mt-2 font-black">
                {
                  tournament.mode
                }
              </p>
            </div>

            <div className="rounded-xl border border-[var(--theme-border)]/70 bg-[var(--theme-elevated)] p-4">
              <p className="text-[10px] uppercase tracking-wider theme-muted">
                Players Per Entry
              </p>
              <p className="mt-2 font-black">
                {
                  tournament.teamSize
                }
              </p>
            </div>

            <div className="rounded-xl border border-[var(--theme-border)]/70 bg-[var(--theme-elevated)] p-4">
              <p className="text-[10px] uppercase tracking-wider theme-muted">
                Approval
              </p>
              <p className="mt-2 font-black">
                {
                  tournament.registrationMode ===
                  'APPROVAL'
                    ? 'Admin Review'
                    : tournament.registrationMode ===
                        'OPEN'
                      ? 'Automatic'
                      : 'Admin Only'
                }
              </p>
            </div>

            <div className="rounded-xl border border-[var(--theme-border)]/70 bg-[var(--theme-elevated)] p-4">
              <p className="text-[10px] uppercase tracking-wider theme-muted">
                Approved Entries
              </p>
              <p className="mt-2 font-black">
                {
                  tournament.approvedEntries
                }
                /
                {
                  tournament.maxEntries
                }
              </p>
            </div>
          </div>
        </FcPanel>


        <TournamentFixtureStart tournament={{ ...tournament,
          approvedEntries: tournament.canManageParticipants ? approvedRegistrations.length : tournament.approvedEntries,
          pendingEntries: tournament.canManageParticipants ? pendingRegistrations.length : (tournament.pendingEntries ?? 0) }} />

        <TournamentEntryLimit tournament={{ ...tournament,
          approvedEntries: tournament.canManageParticipants ? approvedRegistrations.length : tournament.approvedEntries }}
          onUpdated={maxEntries => setTournament(current => current ? { ...current, maxEntries } : current)} />

        {tournament
          .canManageParticipants ? (
          <FcPanel className="p-5 sm:p-6">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.18em] text-sky-400">
                  Registration Control
                </p>

                <h2 className="mt-2 text-xl font-black">
                  Player Self-Registration
                </h2>

                <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--theme-text-secondary)]">
                  Open registration so League players can join from their own account. Close it when entries are ready, resolve any pending applications, then continue Tournament setup.
                </p>
              </div>


              <div className="flex flex-wrap gap-2">
                {tournament.registrationMode !== 'ADMIN_ONLY' ? (
                  <div className="flex flex-col items-start gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        const url = `${window.location.origin}/tournaments/${tournamentId}/registration`;
                        void navigator.clipboard?.writeText(url).then(() => {
                          setCopiedInvite(true);
                          setMessage('Invite link copied! Share it on WhatsApp so players can join.');
                          window.setTimeout(() => setCopiedInvite(false), 3000);
                        }).catch(() => setMessage(`Share this link: ${url}`));
                      }}
                      className="theme-secondary-button min-h-11 rounded-xl border px-4 py-2 text-sm font-bold"
                    >
                      {copiedInvite ? 'Link Copied!' : 'Copy Invite Link'}
                    </button>
                    <p className="text-[11px] text-[var(--theme-text-secondary)]">
                      Non-league players need a league invite first.
                    </p>
                  </div>
                ) : null}

                {tournament.status ===
                  'DRAFT' &&
                tournament.registrationMode !==
                  'ADMIN_ONLY' ? (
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
                    className="theme-primary-button min-h-11 rounded-xl px-5 py-3 text-sm font-black disabled:opacity-40"
                  >
                    {busy
                      ? 'Opening...'
                      : 'Open Registration'}
                  </button>
                ) : null}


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
                    className="min-h-11 rounded-xl border border-sky-500/35 bg-sky-500/[0.08] px-5 py-3 text-sm font-black text-sky-700 disabled:opacity-40 dark:border-sky-400/30 dark:text-[#7dd3fc]"
                  >
                    {busy
                      ? 'Closing...'
                      : 'Close Registration'}
                  </button>
                ) : null}


                {tournament.status ===
                  'REGISTRATION_CLOSED' &&
                pendingRegistrations.length ===
                  0 &&
                approvedRegistrations.length >=
                  2 ? (
                  <button
                    type="button"
                    onClick={() =>
                      router.push(
                        `/tournaments/${tournamentId}/wizard/teams`,
                      )
                    }
                    className="theme-primary-button min-h-11 rounded-xl px-5 py-3 text-sm font-black"
                  >
                    Continue Tournament Setup
                  </button>
                ) : null}
              </div>
            </div>


            <div className="mt-5 grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4">
                <p className="text-[10px] uppercase tracking-wider theme-muted">
                  Status
                </p>

                <p className="mt-2 font-black">
                  {
                    tournament.status
                      .replaceAll(
                        '_',
                        ' ',
                      )
                  }
                </p>
              </div>

              <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4">
                <p className="text-[10px] uppercase tracking-wider theme-muted">
                  Approved
                </p>

                <p className="mt-2 text-xl font-black text-emerald-700 dark:text-emerald-300">
                  {
                    approvedRegistrations.length
                  }
                </p>
              </div>

              <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4">
                <p className="text-[10px] uppercase tracking-wider theme-muted">
                  Pending
                </p>

                <p className="mt-2 text-xl font-black text-[var(--theme-primary)]">
                  {
                    pendingRegistrations.length
                  }
                </p>
              </div>
            </div>


            {tournament.status ===
              'REGISTRATION_CLOSED' &&
            pendingRegistrations.length >
              0 ? (
              <p className="mt-4 rounded-xl border border-sky-500/30 bg-sky-500/[0.08] p-4 text-sm leading-6 text-sky-800 dark:text-[#bae6fd]">
                Registration is closed, but {pendingRegistrations.length} application(s) still need a decision. Approve or reject them below before continuing.
              </p>
            ) : null}
          </FcPanel>
        ) : null}


        {tournament
          .canManageParticipants ? (
          <FcPanel className="p-5 sm:p-6">
            <div className="flex flex-col gap-3 border-b border-white/[0.06] pb-5 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[var(--theme-primary)]">
                  Admin Approval Queue
                </p>

                <h2 className="mt-2 text-xl font-black">
                  Pending Registrations
                </h2>

                <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--theme-text-secondary)]">
                  Approving an entry makes it eligible for groups, fixture generation, standings and Tournament statistics.
                </p>
              </div>

              <FcStatusBadge
                label={
                  `${pendingRegistrations.length} Pending`
                }
                tone={
                  pendingRegistrations.length >
                  0
                    ? 'amber'
                    : 'emerald'
                }
              />
            </div>


            <div id="pending-approvals" className="mt-5 scroll-mt-28">
              <div className="mb-4 flex flex-wrap gap-2" aria-label="Registration review filter">
                <button type="button" aria-pressed={pendingOnly} onClick={() => router.replace(`/tournaments/${tournamentId}/registration?view=pending#pending-approvals`, { scroll: false })} className={`${pendingOnly ? 'theme-primary-button' : 'theme-secondary-button'} min-h-11 rounded-xl px-4 py-2 text-sm font-bold`}>Pending ({pendingRegistrations.length})</button>
                <button type="button" aria-pressed={!pendingOnly} onClick={() => router.replace(`/tournaments/${tournamentId}/registration#pending-approvals`, { scroll: false })} className={`${!pendingOnly ? 'theme-primary-button' : 'theme-secondary-button'} min-h-11 rounded-xl px-4 py-2 text-sm font-bold`}>All registrations ({registrations.length})</button>
              </div>
              <div className="grid gap-3">
              {(pendingOnly ? pendingRegistrations : registrations).length ===
              0 ? (
                <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-5 text-sm text-[var(--theme-text-secondary)]">
                  {pendingOnly ? 'No registrations are waiting for approval.' : 'No player has submitted a Tournament registration yet.'}
                </div>
              ) : (
                (pendingOnly ? pendingRegistrations : [...pendingRegistrations, ...registrations.filter(row => row.status !== 'PENDING')]).map(
                  (
                    registration,
                  ) => (
                    <div
                      key={
                        registration.id
                      }
                      className="rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4 sm:p-5"
                    >
                      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="truncate text-lg font-black">
                              {
                                memberGameName(
                                  registration,
                                )
                              }
                            </p>

                            <FcStatusBadge
                              label={
                                registration.status
                              }
                              tone={
                                statusTone(
                                  registration.status,
                                )
                              }
                            />
                          </div>

                          <div className="mt-3 grid gap-2 text-xs text-[var(--theme-text-secondary)] sm:grid-cols-3">
                            <p>
                              <span className="theme-muted">
                                Player ID:
                              </span>{' '}
                              <span className="theme-text font-mono font-black">
                                {
                                  memberPlayerCode(
                                    registration,
                                  )
                                }
                              </span>
                            </p>

                            <p>
                              <span className="theme-muted">
                                Team Name:
                              </span>{' '}
                              <span className="theme-text font-black">
                                {
                                  registration.entryName ||
                                  'Not provided'
                                }
                              </span>
                            </p>

                            <p>
                              <span className="theme-muted">
                                Submitted:
                              </span>{' '}
                              {formatFixtureDateLong(registration.createdAt) ?? '—'}
                            </p>
                          </div>

                          {tournament.teamSize > 1 ? (
                            <div className="mt-3 space-y-2">
                              <p className="text-xs font-semibold text-[var(--theme-text-secondary)]">
                                Squad: {registration.members.length} / {tournament.teamSize} players
                                {registration.members.length > 0
                                  ? ` · ${registration.members
                                      .map(
                                        (member, idx) =>
                                          `${member.slotLabel ?? squadSlotLabel(member.slotIndex ?? idx, tournament.mode)}: ${member.user.player?.identity?.inGameName || member.user.fullName}`,
                                      )
                                      .join(' · ')}`
                                  : ' · Waiting for players'}
                              </p>
                              {registration.status === 'PENDING' && registration.members.length < tournament.teamSize ? (
                                <p className="text-xs text-[var(--theme-primary)]">
                                  Forming squad ({registration.members.length}/{tournament.teamSize}) — approval unlocks once all {tournament.teamSize} players join.
                                </p>
                              ) : null}
                            </div>
                          ) : null}
                        </div>


                        {registration.status ===
                        'PENDING' ? (
                          <div className="flex shrink-0 gap-2">
                            <button
                              type="button"
                              disabled={
                                reviewBusy !== null ||
                                (tournament.teamSize > 1 && registration.members.length < tournament.teamSize)
                              }
                              onClick={() =>
                                void reviewRegistration(
                                  registration.id,
                                  'approve',
                                )
                              }
                              className="theme-primary-button min-h-11 rounded-xl px-4 py-3 text-sm font-black disabled:opacity-40"
                            >
                              {reviewBusy ===
                              `${registration.id}:approve`
                                ? 'Approving...'
                                : 'Approve'}
                            </button>

                            <button
                              type="button"
                              disabled={
                                reviewBusy !==
                                null
                              }
                              onClick={() =>
                                void reviewRegistration(
                                  registration.id,
                                  'reject',
                                )
                              }
                              className="min-h-11 rounded-xl border border-red-500/35 bg-red-500/[0.06] px-4 py-3 text-sm font-black text-red-700 disabled:opacity-40 dark:border-red-400/25 dark:text-red-300"
                            >
                              {reviewBusy ===
                              `${registration.id}:reject`
                                ? 'Rejecting...'
                                : 'Reject'}
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  ),
                )
              )}
              </div>
            </div>
          </FcPanel>
        ) : null}


        {myRegistration ? (
          <FcPanel className="p-5 sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.18em] text-sky-400">
                  {isDuo ? 'Your Duo' : isTeam ? 'Your Squad' : 'Your Registration'}
                </p>

                <h2 className="mt-2 text-xl font-black">
                  {myRegistration.status === 'PENDING' && tournament.teamSize > 1 && myRegistration.members.length < tournament.teamSize
                    ? `Forming Squad (${myRegistration.members.length} / ${tournament.teamSize} Players)`
                    : myRegistration.status ===
                      'PENDING'
                        ? 'Waiting for Admin Approval'
                        : myRegistration.status ===
                            'APPROVED'
                          ? 'You Are In'
                          : myRegistration.status ===
                              'REJECTED'
                            ? 'Registration Rejected'
                            : 'Registration Status'}
                </h2>

                {tournament.teamSize > 1 ? (
                  <p className="theme-text mt-2 text-base font-bold [overflow-wrap:anywhere]">{myRegistration.entryName || 'Club assignment pending'}</p>
                ) : <p className="mt-2 text-sm leading-6 text-[var(--theme-text-secondary)]">
                  Game Name:{' '}
                  <span className="theme-text font-black">
                    {
                      memberGameName(
                        myRegistration,
                      )
                    }
                  </span>
                  {' · '}
                  Team Name:{' '}
                  <span className="theme-text font-black">
                    {
                      myRegistration.entryName ||
                      'Not provided'
                    }
                  </span>
                </p>}
              </div>

              <FcStatusBadge
                label={
                  myRegistration.status
                }
                tone={
                  statusTone(
                    myRegistration.status,
                  )
                }
              />
            </div>

            {tournament.teamSize > 1 && myRegistration.members.length > 0 ? (
              <ul aria-label={isDuo ? 'Duo roster' : 'Squad roster'} className="mt-4 grid gap-2 sm:grid-cols-2">
                {Array.from({ length: tournament.teamSize }, (_, slot) => {
                  const memberEntry = myRegistration.members.find(
                    (member, idx) => (member.slotIndex ?? idx) === slot,
                  );
                  const roleTitle = memberEntry?.slotLabel ?? squadSlotLabel(slot, tournament.mode);
                  if (!memberEntry) {
                    return (
                      <li key={`open-slot-${slot}`} className="rounded-xl border border-dashed border-[var(--theme-border)] p-3 text-xs text-[var(--theme-text-secondary)]">
                        <span className="block text-[10px] font-black uppercase tracking-wider text-[var(--theme-text-secondary)]">{roleTitle}</span>
                        <span className="mt-1 block">Open · Waiting for teammate to join “{myRegistration.entryName || 'this squad'}”</span>
                      </li>
                    );
                  }
                  const member = memberEntry.user;
                  return (
                    <li key={member.id} className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3 [overflow-wrap:anywhere]">
                      <span className="block text-[10px] font-black uppercase tracking-wider text-sky-400">
                        {roleTitle}{member.id === user.id ? ' · You' : ''}
                      </span>
                      <strong className="theme-text mt-0.5 block text-sm">{member.player?.identity?.inGameName || member.fullName}</strong>
                      {member.player?.playerCode ? (
                        <span className="theme-muted font-mono text-xs">{member.player.playerCode}</span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : null}

            {myRegistration.status === 'PENDING' && tournament.teamSize > 1 && myRegistration.members.length < tournament.teamSize ? (
              <div className="theme-tone-primary theme-text mt-4 rounded-xl border p-4 text-sm leading-6">
                Waiting for {tournament.teamSize - myRegistration.members.length} more player(s). Ask each teammate to log into their own FC ARENA account, open this Tournament&apos;s Registration page, and join <strong className="font-black">“{myRegistration.entryName}”</strong>.
              </div>
            ) : null}

            {myRegistration.status ===
            'APPROVED' ? (
              <div className="mt-4 space-y-3">
                <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.08] p-4 text-sm leading-6 text-emerald-800 dark:border-emerald-400/20 dark:text-emerald-300">
                  Approved. Your entry is now eligible for Tournament groups, fixtures, standings and verified match statistics.
                </p>
                {approvedWhatsappUrl || tournament.whatsappGroupUrl ? (
                  <WhatsappGroupCard
                    url={approvedWhatsappUrl || tournament.whatsappGroupUrl}
                    title={`Join ${tournament.name} WhatsApp Group`}
                    subtitle="Your spot is approved! Join the tournament group for match coordination and alerts."
                    compact
                  />
                ) : null}
              </div>
            ) : null}

            {editingMyRegistration ? (
              <div className="mt-5 space-y-4 rounded-2xl border border-sky-500/30 bg-sky-500/[0.06] p-4">
                <p className="text-[10px] font-black uppercase tracking-[0.16em] text-sky-700 dark:text-[#7dd3fc]">Edit Your Team</p>
                <FootballTeamPicker tournamentId={tournamentId} excludeEntryId={myRegistration.id} value={editEntryName} onChange={setEditEntryName} disabled={editBusy} />
                {tournament.teamSize > 1 && canEditMyRoster && myRegistration.members.length === tournament.teamSize ? (
                  <label className="grid gap-2">
                    <span className="text-xs font-black uppercase tracking-wider text-[var(--theme-text-secondary)]">FC ARENA Player IDs</span>
                    <textarea value={editPlayerCodes} onChange={(event) => setEditPlayerCodes(event.target.value)} rows={Math.max(3, tournament.teamSize)} placeholder="One Player ID per line" className="theme-input rounded-xl border px-4 py-3 font-mono outline-none focus:border-sky-500/60" />
                  </label>
                ) : null}
                {!canEditMyRoster ? <p className="text-xs leading-5 text-[var(--theme-text-secondary)]">You can update the team name. Player changes are locked once fixtures are generated.</p> : myRegistration.members.length < tournament.teamSize ? <p className="text-xs leading-5 text-[var(--theme-text-secondary)]">You can rename this squad while teammates join. Full roster edits are available once all {tournament.teamSize} players are in.</p> : null}
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={editBusy} onClick={() => void saveMyRegistration()} className="theme-primary-button min-h-11 rounded-xl px-4 py-3 text-sm font-black disabled:opacity-40">{editBusy ? 'Saving...' : 'Save Team Changes'}</button>
                  <button type="button" disabled={editBusy} onClick={() => setEditingMyRegistration(false)} className="theme-secondary-button min-h-11 rounded-xl border px-4 py-3 text-sm font-black disabled:opacity-40">Cancel</button>
                </div>
              </div>
            ) : (
              <div className="mt-5 flex flex-wrap gap-2">
                {canEditMyRegistration ? (
                  <button type="button" onClick={beginEditMyRegistration} className="theme-secondary-button min-h-11 rounded-xl border px-4 py-3 text-sm font-black text-sky-700 dark:border-sky-400/30 dark:text-[#7dd3fc]">Edit Your Team</button>
                ) : editLockReason ? (
                  <p className="rounded-xl border border-sky-500/25 bg-sky-500/[0.06] p-4 text-sm leading-6 text-[var(--theme-primary)]">{editLockReason}</p>
                ) : null}
                {myRegistration.status === 'PENDING' && registrationOpen && tournament.teamSize > 1 ? (
                  <button type="button" disabled={busy} onClick={() => void leaveMySquad()} className="min-h-11 rounded-xl border border-red-500/35 bg-red-500/[0.06] px-4 py-3 text-sm font-black text-red-700 disabled:opacity-40 dark:border-red-400/25 dark:text-red-300">
                    {busy ? 'Leaving...' : 'Leave Squad'}
                  </button>
                ) : null}
              </div>
            )}

            {myRegistration.status !==
            'REJECTED' ? (
              <div className="mt-5 border-t border-[var(--theme-border)] pt-5">
                <p className="mb-3 text-[10px] font-black uppercase tracking-[0.16em] text-[var(--theme-text-secondary)]">
                  Team Logo
                </p>

                <EntryLogoUpload
                  tournamentId={
                    tournamentId
                  }
                  registrationId={
                    myRegistration.id
                  }
                  entryName={
                    myRegistration.entryName ||
                    memberGameName(
                      myRegistration,
                    )
                  }
                  logoUrl={
                    myRegistration.entryLogoUrl
                  }
                  locked={Boolean(logoLockReason)}
                  lockedMessage={logoLockReason ?? undefined}
                  onChanged={async () => {
                    const updatedTournament =
                      await refreshTournament();

                    await refreshRegistrationState(
                      updatedTournament,
                    );
                  }}
                />
              </div>
            ) : null}

            {myRegistration.status === 'PENDING' && !(tournament.teamSize > 1 && myRegistration.members.length < tournament.teamSize) ? (
              <p className="mt-4 rounded-xl border border-sky-400/15 bg-sky-400/[0.04] p-4 text-sm leading-6 text-[var(--theme-primary)]">
                Your application is with the Tournament admin. You cannot submit a duplicate registration while this one is pending.
              </p>
            ) : null}

            {myRegistration.status ===
            'REJECTED' ? (
              <p className="mt-4 rounded-xl border border-red-500/30 bg-red-500/[0.08] p-4 text-sm leading-6 text-red-700 dark:border-red-400/20 dark:text-red-300">
                The admin rejected this entry. If registration is still open, you can correct the details and submit again.
              </p>
            ) : null}
          </FcPanel>
        ) : null}


        {canSelfRegister ? (
          <FcPanel className="p-5 sm:p-6">
            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-sky-400">
              Player Entry
            </p>

            <h2 className="mt-2 text-xl font-black">
              {isDuo ? 'Register your Duo' : isTeam ? 'Join or Form a Squad' : tournament.canManageParticipants
                ? 'Join as Player'
                : 'Join Tournament'}
            </h2>

            <p className="theme-muted mt-2 text-sm leading-6">
              {isIndividualEntry
                ? tournament.canManageParticipants
                  ? 'You are managing this Tournament, but you can also compete. Your FC ARENA Player ID is linked automatically; enter your Game Name and Team Name to register yourself as a participant.'
                  : 'Your FC ARENA Player ID is linked automatically. Enter your Game Name and Team Name, then submit for admin approval.'
                : isDuo
                  ? 'Submit once as captain. Choose your club or team, then enter your partner’s FC ARENA Player ID from this league. Both accounts will see the entry.'
                  : `Each player can log in individually and join the same team name to fill all ${tournament.teamSize} spots, or one captain can submit all ${tournament.teamSize} Player IDs together.`}
            </p>

            {isDuo && !captainCode ? <p className="fc-notice mt-4" data-tone="error">Create your FC ARENA Player profile before registering.</p> : null}

            {isTeam ? (
              <div className="mt-5 space-y-5">
                <div role="tablist" aria-label="Team registration method" className="grid gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={teamJoinMode === 'INDIVIDUAL'}
                    onClick={() => { setTeamJoinMode('INDIVIDUAL'); setError(''); }}
                    className={`min-h-11 rounded-xl border px-4 py-3 text-left text-sm font-bold transition ${
                      teamJoinMode === 'INDIVIDUAL'
                        ? 'theme-primary-button'
                        : 'theme-secondary-button'
                    }`}
                  >
                    <span className="block">Join Individually (Team Name)</span>
                    <span className="mt-1 block text-xs font-normal opacity-85">Each player logs in and joins the same team</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={teamJoinMode === 'ROSTER'}
                    onClick={() => { setTeamJoinMode('ROSTER'); setError(''); }}
                    className={`min-h-11 rounded-xl border px-4 py-3 text-left text-sm font-bold transition ${
                      teamJoinMode === 'ROSTER'
                        ? 'theme-primary-button'
                        : 'theme-secondary-button'
                    }`}
                  >
                    <span className="block">Submit Full Roster (Captain)</span>
                    <span className="mt-1 block text-xs font-normal opacity-85">Enter all {tournament.teamSize} Player IDs together</span>
                  </button>
                </div>

                {teamJoinMode === 'INDIVIDUAL' ? (
                  <div className="space-y-5">
                    <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4 text-sm">
                      <p className="text-[10px] font-black uppercase tracking-[0.16em] text-[var(--theme-text-secondary)]">Your Player Identity</p>
                      <p className="mt-1 font-bold">
                        {user.player?.identity?.inGameName || user.fullName}
                        <span className="ml-2 font-mono text-xs text-sky-700 dark:text-[#7dd3fc]">{captainCode || 'Player profile required'}</span>
                      </p>
                      {!captainCode || !hasInGameName ? (
                        <p className="mt-2 text-xs text-[var(--theme-primary)]">
                          Save your In-Game Name in your{' '}
                          <Link href="/profile" className="font-bold underline">FC ARENA profile</Link>{' '}
                          before joining a squad.
                        </p>
                      ) : null}
                    </div>

                    {formingSquads.length > 0 ? (
                      <div className="space-y-3">
                        <div>
                          <p className="text-xs font-black uppercase tracking-wider text-sky-400">Open Squads Forming ({formingSquads.length})</p>
                          <p className="theme-muted mt-1 text-xs">Pick an open role (Captain, Player 1, Player 2, Player 3) in a squad to join directly.</p>
                        </div>
                        <ul className="grid gap-3" aria-label="Open squads">
                          {formingSquads.map((squad) => {
                            const spotsLeft = Math.max(0, tournament.teamSize - squad.members.length);
                            const slotEntries = Array.from({ length: tournament.teamSize }, (_, slot) => {
                              const found = squad.members.find((member, idx) => (member.slotIndex ?? idx) === slot);
                              return {
                                slot,
                                roleLabel: found?.slotLabel ?? squadSlotLabel(slot, tournament.mode),
                                member: found ?? null,
                              };
                            });
                            return (
                              <li key={squad.id} className="space-y-3 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <strong className="text-base font-black">{squad.entryName}</strong>
                                  <span className="theme-tone-primary theme-text rounded-full border px-2.5 py-0.5 text-[11px] font-bold">
                                    {squad.members.length} / {tournament.teamSize} filled · {spotsLeft} spot{spotsLeft === 1 ? '' : 's'} left
                                  </span>
                                </div>
                                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                                  {slotEntries.map(({ slot, roleLabel, member }) => (
                                    <div key={slot} className="rounded-lg border border-[var(--theme-border)] bg-[var(--theme-surface)] p-2.5 text-xs">
                                      <p className="text-[10px] font-black uppercase tracking-wider text-[var(--theme-text-secondary)]">{roleLabel}</p>
                                      {member ? (
                                        <p className="theme-text mt-1 truncate font-bold">
                                          {member.user.player?.identity?.inGameName || member.user.fullName}
                                        </p>
                                      ) : (
                                        <button
                                          type="button"
                                          disabled={busy || !captainCode || !hasInGameName}
                                          onClick={() => void joinSquadEntry({ registrationId: squad.id, entryName: squad.entryName ?? undefined, slotIndex: slot })}
                                          className="theme-primary-button mt-1.5 min-h-10 w-full rounded-lg px-2.5 py-1.5 text-xs font-black disabled:opacity-40"
                                        >
                                          {busy ? 'Joining...' : `Join as ${roleLabel}`}
                                        </button>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ) : null}

                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        void joinSquadEntry({ entryName: squadTeamName.trim(), slotIndex: resolvedSlotIndex });
                      }}
                      className="grid gap-4 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4"
                    >
                      <div>
                        <p className="text-xs font-black uppercase tracking-wider text-[var(--theme-text-secondary)]">
                          {formingSquads.length > 0 ? 'Or Start / Join by Team Name' : 'Start or Join Squad by Team Name'}
                        </p>
                        <p className="theme-muted mt-1 text-xs">
                          Choose your club or enter the exact team name, then pick your squad role (Captain vs Captain, Player 1 vs Player 1).
                        </p>
                      </div>
                      <FootballTeamPicker
                        tournamentId={tournamentId}
                        value={squadTeamName}
                        onChange={setSquadTeamName}
                        joinableTeamNames={joinableTeamNames}
                        refreshKey={entriesRefreshKey}
                        disabled={busy}
                      />
                      <div className="space-y-2">
                        <span className="block text-xs font-black uppercase tracking-wider text-[var(--theme-text-secondary)]">Your Squad Role</span>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="Squad role">
                          {Array.from({ length: tournament.teamSize }, (_, slot) => {
                            const taken = matchedTakenSlots.has(slot);
                            const selected = resolvedSlotIndex === slot;
                            const roleName = squadSlotLabel(slot, tournament.mode);
                            return (
                              <button
                                key={slot}
                                type="button"
                                role="radio"
                                aria-checked={selected}
                                disabled={busy || taken}
                                onClick={() => setChosenSlotIndex(slot)}
                                className={`min-h-11 rounded-xl border px-3 py-2 text-xs font-black transition ${
                                  taken
                                    ? 'border-[var(--theme-border)] bg-[var(--theme-elevated)] text-[var(--theme-text-secondary)] line-through opacity-50'
                                    : selected
                                      ? 'theme-primary-button'
                                      : 'theme-secondary-button'
                                }`}
                              >
                                {roleName}{taken ? ' · Taken' : ''}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      {matchedFormingSquad ? (
                        <p className="theme-tone-primary theme-text rounded-xl border p-3 text-xs leading-5">
                          “{matchedFormingSquad.entryName}” already has {matchedFormingSquad.members.length} of {tournament.teamSize} players
                          {matchedFormingSquad.members.length > 0
                            ? ` (${matchedFormingSquad.members.map((member, idx) => `${member.slotLabel ?? squadSlotLabel(member.slotIndex ?? idx, tournament.mode)}: ${member.user.player?.identity?.inGameName || member.user.fullName}`).join(', ')})`
                            : ''}
                          . Submitting will add you as <strong className="font-black">{squadSlotLabel(resolvedSlotIndex, tournament.mode)}</strong> ({tournament.teamSize - matchedFormingSquad.members.length} spot(s) left).
                        </p>
                      ) : null}
                      {error ? <p role="alert" className="fc-notice" data-tone="error">{error}</p> : null}
                      <button
                        disabled={busy || !captainCode || !hasInGameName || !squadTeamName.trim()}
                        className="theme-primary-button min-h-11 rounded-xl px-5 py-3 font-black disabled:opacity-40"
                      >
                        {busy
                          ? 'Joining...'
                          : matchedFormingSquad
                            ? `Join “${matchedFormingSquad.entryName}” as ${squadSlotLabel(resolvedSlotIndex, tournament.mode)} (${matchedFormingSquad.members.length + 1}/${tournament.teamSize})`
                            : `Create Squad as ${squadSlotLabel(resolvedSlotIndex, tournament.mode)} (1/${tournament.teamSize})`}
                      </button>
                    </form>
                  </div>
                ) : (
                  <form
                    onSubmit={submitRegistration}
                    className="grid gap-4"
                  >
                    <FootballTeamPicker tournamentId={tournamentId} disabled={busy} />
                    <div className="space-y-3">
                      <p className="text-xs font-black uppercase tracking-wider text-[var(--theme-text-secondary)]">
                        Squad Roles — FC ARENA Player IDs ({tournament.teamSize} required)
                      </p>
                      <div className="grid gap-3 sm:grid-cols-2">
                        {Array.from({ length: tournament.teamSize }, (_, index) => {
                          const roleLabel = squadSlotLabel(index, tournament.mode);
                          const value = index === 0
                            ? (teamRosterSlots[0] ?? captainCode ?? '')
                            : (teamRosterSlots[index] ?? '');
                          return (
                            <label key={index} className="grid gap-1 text-xs font-black uppercase tracking-wider text-[var(--theme-text-secondary)]">
                              <span>{roleLabel}</span>
                              <input
                                value={value}
                                onChange={(event) =>
                                  setTeamRosterSlots((current) => ({
                                    ...current,
                                    [index]: event.target.value,
                                  }))
                                }
                                required
                                autoComplete="off"
                                autoCapitalize="characters"
                                spellCheck={false}
                                placeholder="FCA-P-000000"
                                className="theme-input rounded-xl border px-4 py-3 font-mono text-sm font-bold outline-none focus:border-sky-500/60"
                              />
                            </label>
                          );
                        })}
                      </div>
                      <p className="text-[11px] leading-5 text-[var(--theme-text-secondary)]">
                        Matches pair Captain vs Captain, Player 1 vs Player 1, and each matching role 1v1.
                      </p>
                    </div>
                    {error ? <p role="alert" className="fc-notice" data-tone="error">{error}</p> : null}
                    <button
                      disabled={busy}
                      className="rounded-xl bg-sky-400 px-5 py-3 font-black text-[#031019] disabled:opacity-40"
                    >
                      {busy
                        ? 'Submitting...'
                        : tournament.registrationMode === 'APPROVAL'
                          ? 'Submit for Admin Approval'
                          : 'Join Tournament'}
                    </button>
                  </form>
                )}
              </div>
            ) : (
            <form
              onSubmit={
                submitRegistration
              }
              className="mt-5 grid gap-4"
            >
              {isIndividualEntry ? (
                <>
                  <label className="grid gap-2">
                    <span className="text-xs font-black uppercase tracking-wider text-[var(--theme-text-secondary)]">
                      FC ARENA Player ID
                    </span>

                    <input
                      value={
                        user.player
                          ?.playerCode ??
                        ''
                      }
                      readOnly
                      className="theme-input rounded-xl border px-4 py-3 font-mono font-black text-[var(--theme-text-secondary)] outline-none"
                    />
                  </label>


                  <label className="grid gap-2">
                    <span className="text-xs font-black uppercase tracking-wider text-[var(--theme-text-secondary)]">
                      Game Name
                    </span>

                    <input
                      value={
                        gameName
                      }
                      onChange={
                        (
                          event,
                        ) =>
                          setGameName(
                            event
                              .target
                              .value,
                          )
                      }
                      readOnly={hasInGameName}
                      required
                      maxLength={
                        80
                      }
                      placeholder="Your FC Mobile game name"
                      className={`theme-input rounded-xl border px-4 py-3 outline-none focus:border-sky-500/60 ${
                        hasInGameName ? 'font-semibold text-[var(--theme-text-secondary)]' : ''
                      }`}
                    />

                    <span className="text-[11px] leading-5 theme-muted">
                      {hasInGameName ? (
                        <>Auto-filled from your profile. Update it anytime in <Link href="/profile" className="font-semibold underline">Profile</Link>.</>
                      ) : (
                        'For identity safety, this must match the Game Name saved in your FC ARENA profile.'
                      )}
                    </span>
                  </label>


                  <FootballTeamPicker tournamentId={tournamentId} disabled={busy} />
                </>
              ) : isDuo ? (
                <>
                  <FootballTeamPicker tournamentId={tournamentId} label="Club or team name" disabled={busy} />
                  <div className="grid gap-3 sm:grid-cols-2">
                    <p className="theme-muted rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] px-4 py-3 text-sm">
                      Your Player ID · Captain <strong className="theme-text block font-mono">{captainCode || 'Player profile required'}</strong>
                    </p>
                    <label className="grid gap-1 text-sm font-bold">
                      Partner’s FC ARENA Player ID
                      <input value={playerCodes} onChange={event => setPlayerCodes(event.target.value)} required
                        autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="FCA-P-000000"
                        className="theme-input min-w-0 rounded-xl border px-4 py-3 font-mono outline-none focus:border-sky-500/60" />
                    </label>
                  </div>
                </>
              ) : (
                <>
                  <FootballTeamPicker tournamentId={tournamentId} disabled={busy} />


                  <label className="grid gap-2">
                    <span className="text-xs font-black uppercase tracking-wider text-[var(--theme-text-secondary)]">
                      FC ARENA Player IDs
                    </span>

                    <textarea
                      value={
                        playerCodes
                      }
                      onChange={
                        (
                          event,
                        ) =>
                          setPlayerCodes(
                            event
                              .target
                              .value,
                          )
                      }
                      rows={
                        Math.max(
                          3,
                          tournament.teamSize,
                        )
                      }
                      required
                      placeholder="One Player ID per line"
                      className="theme-input rounded-xl border px-4 py-3 font-mono outline-none focus:border-sky-500/60"
                    />
                  </label>
                </>
              )}


              {error ? <p role="alert" className="fc-notice" data-tone="error">{error}</p> : null}
              <button
                disabled={busy || (isDuo && !captainCode)}
                className="rounded-xl bg-sky-400 px-5 py-3 font-black text-[#031019] disabled:opacity-40"
              >
                {busy
                  ? 'Submitting...'
                  : tournament.registrationMode ===
                      'APPROVAL'
                    ? 'Submit for Admin Approval'
                    : 'Join Tournament'}
              </button>
            </form>
            )}
          </FcPanel>
        ) : null}


        {!tournament
          .canManageParticipants &&
        tournament
          .registrationMode ===
          'ADMIN_ONLY' && !myRegistration ? (
          <FcPanel className="border-sky-400/15 p-6">
            <p className="font-black text-[var(--theme-primary)]">
              Admin-managed registration
            </p>

            <p className="mt-2 text-sm leading-6 text-[var(--theme-text-secondary)]">
              Players cannot self-register for this Tournament. The Tournament admin manages all entries.
            </p>
          </FcPanel>
        ) : null}


        {!tournament
          .canManageParticipants &&
        !registrationOpen && tournament.registrationMode !== 'ADMIN_ONLY' &&
        !myRegistration ? (
          <FcPanel className="border-sky-400/15 p-6">
            <p className="font-black text-[var(--theme-primary)]">
              Registration is currently closed.
            </p>

            <p className="mt-2 text-sm leading-6 text-[var(--theme-text-secondary)]">
              The Tournament admin must open registration before League members can submit an entry.
            </p>
          </FcPanel>
        ) : null}
      </div>
    </AppShell>
  );
}

export default function TournamentRegistrationPage() {
  return (
    <Suspense fallback={<FcLoadingScreen label="Loading Registration..." />}>
      <TournamentRegistrationPageContent />
    </Suspense>
  );
}
