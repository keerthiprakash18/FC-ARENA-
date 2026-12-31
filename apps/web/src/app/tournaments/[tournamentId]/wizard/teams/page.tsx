'use client';

/* eslint-disable react-hooks/exhaustive-deps -- Data-loading effects are intentionally keyed by resource identifiers; loader callback identity must not retrigger network work. */
import { FcLoadingScreen } from '@/components/fc/fc-ui';

import { confirmAction } from '@/components/fc/confirmation-provider';
import { FcNotice } from '@/components/fc/fc-ui';
import {
  useParams,
  useRouter,
} from 'next/navigation';

import {
  useEffect,
  useRef,
  useState,
} from 'react';

import type {
  ChangeEvent,
  FormEvent,
} from 'react';

import {
  AppShell,
} from '@/components/app/app-shell';

import {
  TournamentWizardShell,
  type TournamentWizardStep,
} from '@/components/tournaments/tournament-wizard-shell';

import {
  authenticatedRequest,
  getCurrentUser,
  type CurrentUser,
} from '@/lib/auth-client';
import { FootballTeamPicker } from '@/components/tournaments/football-team-picker';
import { normalizeTeamName } from '@/lib/entry-name';
import { TournamentEntryLimit, type EntryLimitTournament } from '@/components/tournaments/tournament-entry-limit';
import { TournamentFixtureStart } from '@/components/tournaments/tournament-fixture-start';


interface Tournament extends EntryLimitTournament {
  id: string;
  name: string;
  mode: string;
  status: string;
  registrationMode: string;
  teamSize: number;
  maxEntries: number;
}


interface Entry {
  id: string;
  entryName: string | null;
  entryLogoUrl: string | null;
  sortOrder: number;
  status: string;
  fixtureCount: number;
  members?: Array<{ user: { player: { playerCode: string } | null } }>;
}


interface WizardData {
  currentStep:
    TournamentWizardStep;

  steps:
    TournamentWizardStep[];
}


const routeMap:
  Record<
    TournamentWizardStep,
    string
  > = {
    SETUP:
      'setup',

    TEAMS:
      'teams',

    GROUPS:
      'groups',

    FIXTURE_SETTINGS:
      'fixture-settings',

    FIXTURE_PREVIEW:
      'fixture-preview',

    QUALIFICATION:
      'qualification',

    REVIEW:
      'review',
  };

function uniqueNames(values: string[]) {
  return [...new Map(values.map((value) => [normalizeTeamName(value), value])).values()];
}


export default function TeamsWizardPage() {
  const noticeRef = useRef<HTMLDivElement>(null);
  const params =
    useParams<{
      tournamentId:
        string;
    }>();

  const router =
    useRouter();

  const tournamentId =
    params.tournamentId;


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
    wizard,
    setWizard,
  ] =
    useState<WizardData | null>(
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
    bulkText,
    setBulkText,
  ] =
    useState('');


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

  const [editPlayerIds, setEditPlayerIds] = useState('');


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
    const response =
      await authenticatedRequest<{
        success: true;

        data: {
          entries:
            Entry[];
        };

        error: null;
      }>(
        `/tournaments/${tournamentId}/entries`,
      );

    setEntries(
      response
        .data
        .entries,
    );
  }

  useEffect(() => {
    if (error) noticeRef.current?.scrollIntoView({ block: 'center' });
  }, [error]);


  useEffect(() => {
    async function load() {
      try {
        const current =
          await getCurrentUser();

        setUser(
          current,
        );

        const [
          tournamentResponse,
          wizardResponse,
        ] =
          await Promise.all([
            authenticatedRequest<{
              success: true;

              data: {
                tournament:
                  Tournament;
              };

              error: null;
            }>(
              `/tournaments/${tournamentId}`,
            ),

            authenticatedRequest<{
              success: true;

              data:
                WizardData;

              error: null;
            }>(
              `/tournaments/${tournamentId}/wizard`,
            ),
          ]);

        setTournament(
          tournamentResponse
            .data
            .tournament,
        );

        setWizard(
          wizardResponse.data,
        );

        await loadEntries();
      } catch {
        router.replace(
          '/tournaments',
        );
      }
    }

    void load();
  }, [
    router,
    tournamentId,
  ]);


  async function addTeam(
    event:
      FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    const formElement =
      event.currentTarget;

    const form =
      new FormData(
        formElement,
      );

    setBusy(true);
    setError('');
    setMessage('');

    try {
      const name =
        String(
          form.get(
            'entryName',
          ) ?? '',
        );

      const logo =
        String(
          form.get(
            'entryLogoUrl',
          ) ?? '',
        );

      const normalizedName = normalizeTeamName(name);

      if (!normalizedName) {
        setError('Team name is required.');
        return;
      }

      const existingEntry = entries.find(
        (entry) => normalizeTeamName(entry.entryName ?? '') === normalizedName,
      );

      if (existingEntry) {
        setError(`“${name.trim()}” already exists in this Tournament. Choose a different team name.`);
        return;
      }

      await authenticatedRequest(
        `/tournaments/${tournamentId}/entries`,
        {
          method:
            'POST',

          body:
            JSON.stringify({
              entryName:
                name,

              ...(logo
                ? {
                    entryLogoUrl:
                      logo,
                  }
                : {}),
            }),
        },
      );

      formElement.reset();

      setMessage(
        'Team added successfully.',
      );

      await loadEntries();
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to add team.',
      );
    } finally {
      setBusy(false);
    }
  }


  async function bulkAdd() {
    if (busy) return;
    setMessage('');
    setError('');
    const names =
      bulkText
        .split(
          /\r?\n/,
        )
        .map(
          (line) =>
            line.trim(),
        )
        .filter(Boolean);

    if (
      names.length ===
      0
    ) {
      return;
    }

    const inputDuplicates = uniqueNames(
      names.filter(
        (name, index) =>
          names.findIndex(
            (candidate) => normalizeTeamName(candidate) === normalizeTeamName(name),
          ) !== index,
      ),
    );

    if (inputDuplicates.length > 0) {
      setError(`Duplicate team name(s) in this list: ${inputDuplicates.join(', ')}.`);
      return;
    }

    const existingNames = new Set(
      entries.map((entry) => normalizeTeamName(entry.entryName ?? '')).filter(Boolean),
    );
    const alreadyAdded = uniqueNames(
      names.filter((name) => existingNames.has(normalizeTeamName(name))),
    );

    if (alreadyAdded.length > 0) {
      setError(`These team(s) already exist in this Tournament: ${alreadyAdded.join(', ')}.`);
      return;
    }

    setBusy(true);
    setError('');
    setMessage('');

    try {
      await authenticatedRequest(
        `/tournaments/${tournamentId}/entries/bulk`,
        {
          method:
            'POST',

          body:
            JSON.stringify({
              names,
            }),
        },
      );

      setBulkText('');

      setMessage(
        `${names.length} team(s) added.`,
      );

      await loadEntries();
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Bulk add failed.',
      );
    } finally {
      setBusy(false);
    }
  }


  async function importFile(
    event:
      ChangeEvent<HTMLInputElement>,
  ) {
    const file =
      event.target.files?.[0];

    if (!file) {
      return;
    }

    const text =
      await file.text();

    const names =
      text
        .split(
          /\r?\n/,
        )
        .map(
          (line) =>
            line
              .split(',')[0]
              ?.trim() ??
            '',
        )
        .filter(Boolean);

    setBulkText(
      names.join(
        '\n',
      ),
    );

    event.target.value =
      '';
  }


  function beginEdit(
    entry: Entry,
  ) {
    setEditPlayerIds((entry.members ?? []).map(member => member.user.player?.playerCode ?? '').filter(Boolean).join('\n'));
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
  }


  async function saveEdit(
    entryId: string,
  ) {
    if (busy) return;
    setMessage('');
    if (!editName.trim()) {
      setError('Team name is required.');
      return;
    }
    const normalizedEditName = normalizeTeamName(editName);
    const duplicateEntry = entries.find(
      (entry) =>
        entry.id !== entryId &&
        normalizeTeamName(entry.entryName ?? '') === normalizedEditName,
    );

    if (duplicateEntry) {
      setError(`“${editName.trim()}” already exists in this Tournament. Choose a different team name.`);
      return;
    }

    setBusy(true);
    setError('');
    setMessage('');

    try {
      await authenticatedRequest(
        `/tournaments/${tournamentId}/entries/${entryId}`,
        {
          method:
            'PATCH',

          body:
            JSON.stringify({
              entryName:
                editName,
              ...(participantManagementOpen && editPlayerIds.trim() ? {
                playerCodes: editPlayerIds.split(/[\n,]+/).map(code => code.trim().toUpperCase()).filter(Boolean),
              } : {}),

              ...(editLogo
                ? {
                    entryLogoUrl:
                      editLogo,
                  }
                : {}),
            }),
        },
      );

      setEditingId(
        null,
      );

      setMessage(
        'Team updated.',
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
      setBusy(false);
    }
  }


  async function deleteTeam(
    entry: Entry,
  ) {
    const confirmed =
      (await confirmAction(
        { title: 'Delete tournament team?', description: `Permanently delete “${entry.entryName ?? 'this team'}” from this tournament?${entry.fixtureCount > 0 ? ` It already has ${entry.fixtureCount} fixture(s).` : ''} This cannot be undone.`, confirmLabel: 'Delete team', destructive: true },
      ));

    if (!confirmed) {
      return;
    }

    setBusy(true);
    setError('');
    setMessage('');

    try {
      await authenticatedRequest(
        `/tournaments/${tournamentId}/entries/${entry.id}`,
        {
          method:
            'DELETE',
        },
      );

      setMessage(
        'Team deleted.',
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
      setBusy(false);
    }
  }


  async function move(
    index: number,
    direction:
      -1 | 1,
  ) {
    const target =
      index +
      direction;

    if (
      target < 0 ||
      target >=
        entries.length
    ) {
      return;
    }

    const reordered =
      [...entries];

    [
      reordered[index],
      reordered[target],
    ] = [
      reordered[target],
      reordered[index],
    ];

    setEntries(
      reordered,
    );

    try {
      await authenticatedRequest(
        `/tournaments/${tournamentId}/entries/reorder`,
        {
          method:
            'PATCH',

          body:
            JSON.stringify({
              registrationIds:
                reordered.map(
                  (entry) =>
                    entry.id,
                ),
            }),
        },
      );
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to reorder teams.',
      );

      await loadEntries();
    }
  }


  async function openPlayerRegistration() {
    setBusy(true);
    setError('');
    setMessage('');

    try {
      await authenticatedRequest(
        `/tournaments/${tournamentId}/open-registration`,
        {
          method:
            'POST',
        },
      );

      router.push(
        `/tournaments/${tournamentId}/registration`,
      );
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to open player registration.',
      );
    } finally {
      setBusy(false);
    }
  }


  async function continueWizard() {
    if (!wizard) {
      return;
    }

    if (
      tournament?.status ===
      'REGISTRATION_OPEN'
    ) {
      setError(
        'Close player registration before continuing Tournament setup.',
      );

      return;
    }

    const pendingCount =
      entries.filter(
        (entry) =>
          entry.status ===
          'PENDING',
      ).length;

    if (
      pendingCount >
      0
    ) {
      setError(
        `Review the ${pendingCount} pending registration(s) before continuing.`,
      );

      return;
    }

    const approvedCount =
      entries.filter(
        (entry) =>
          entry.status ===
          'APPROVED',
      ).length;

    if (
      approvedCount <
      2
    ) {
      setError(
        'At least 2 approved entries are required before continuing.',
      );

      return;
    }

    const index =
      wizard.steps.indexOf(
        'TEAMS',
      );

    const next =
      wizard.steps[
        index + 1
      ];

    if (!next) {
      return;
    }

    setBusy(true);
    setError('');

    try {
      await authenticatedRequest(
        `/tournaments/${tournamentId}/wizard-step`,
        {
          method:
            'PATCH',

          body:
            JSON.stringify({
              step:
                next,
            }),
        },
      );

      router.push(
        `/tournaments/${tournamentId}/wizard/${routeMap[next]}`,
      );
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to continue.',
      );
    } finally {
      setBusy(false);
    }
  }


  if (
    !user ||
    !tournament ||
    !wizard
  ) {
    return (
      <FcLoadingScreen label="Loading Teams..." />
    );
  }


  const approvedEntries =
    entries.filter(
      (entry) =>
        entry.status ===
        'APPROVED',
    );

  const pendingEntries =
    entries.filter(
      (entry) =>
        entry.status ===
        'PENDING',
    );

  const selfRegistrationEnabled =
    tournament.registrationMode !==
    'ADMIN_ONLY';

  const registrationOpen =
    tournament.status ===
    'REGISTRATION_OPEN';


  const participantManagementOpen =
    [
      'DRAFT',
      'REGISTRATION_OPEN',
      'REGISTRATION_CLOSED',
    ].includes(
      tournament.status,
    ) &&
    entries.every(
      (entry) =>
        entry.fixtureCount ===
        0,
    );

  const entryDetailsEditable = !['COMPLETED', 'CANCELLED'].includes(tournament.status);


  return (
    <AppShell
      playerName={
        user.player
          ?.identity
          ?.inGameName
      }
    >

      <TournamentWizardShell
        tournamentId={
          tournamentId
        }
        currentStep="TEAMS"
        steps={
          wizard.steps
        }
        title="Registration & Participants"
        description="Let League players register themselves. Approved entries automatically become Tournament participants."
      >

        <FcNotice>{message}</FcNotice>
        <div ref={noticeRef} className="scroll-mt-24"><FcNotice tone="error">{error}</FcNotice></div>


        <section className="rounded-2xl border border-sky-500/30 bg-sky-500/[0.06] p-5 sm:p-6">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="max-w-2xl">
              <p className="text-xs font-black uppercase tracking-[0.18em] text-sky-700 dark:text-[#7dd3fc]">
                Recommended Flow
              </p>

              <h2 className="mt-2 text-2xl font-black">
                Player Self-Registration
              </h2>

              <p className="mt-2 text-sm leading-6 text-[var(--theme-text-secondary)]">
                League players join this Tournament from their own account, submit their Game Name and Team Name, and wait for admin approval. You do not need to create every participant manually.
              </p>
            </div>


            <div className="flex flex-wrap gap-2">
              {selfRegistrationEnabled &&
              tournament.status ===
                'DRAFT' ? (
                <button
                  type="button"
                  disabled={
                    busy
                  }
                  onClick={() =>
                    void openPlayerRegistration()
                  }
                  className="theme-primary-button min-h-11 rounded-xl px-5 py-3 text-sm font-black disabled:opacity-40"
                >
                  {busy
                    ? 'Opening...'
                    : 'Open Player Registration'}
                </button>
              ) : null}


              {registrationOpen ? (
                <button
                  type="button"
                  onClick={() =>
                    router.push(
                      `/tournaments/${tournamentId}/registration`,
                    )
                  }
                  className="theme-primary-button min-h-11 rounded-xl px-5 py-3 text-sm font-black"
                >
                  Manage Registrations
                </button>
              ) : null}


              {tournament.status ===
              'REGISTRATION_CLOSED' ? (
                <button
                  type="button"
                  onClick={() =>
                    router.push(
                      `/tournaments/${tournamentId}/registration`,
                    )
                  }
                  className="theme-secondary-button min-h-11 rounded-xl border px-5 py-3 text-sm font-black"
                >
                  Review Registrations
                </button>
              ) : null}
            </div>
          </div>


          <div className="mt-6 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4">
              <p className="text-[10px] font-black uppercase tracking-wider theme-muted">
                Approved
              </p>

              <p className="mt-2 text-3xl font-black text-emerald-700 dark:text-emerald-300">
                {approvedEntries.length}
              </p>
            </div>

            <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4">
              <p className="text-[10px] font-black uppercase tracking-wider theme-muted">
                Pending
              </p>

              <p className="mt-2 text-3xl font-black text-[var(--theme-primary)]">
                {pendingEntries.length}
              </p>
            </div>

            <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4">
              <p className="text-[10px] font-black uppercase tracking-wider theme-muted">
                Entry Limit
              </p>

              <p className="mt-2 text-3xl font-black">
                {tournament.maxEntries}
              </p>
            </div>
          </div>


          {registrationOpen ? (
            <div className="mt-5 rounded-xl border border-emerald-500/35 bg-emerald-500/[0.08] p-4 text-sm leading-6 text-emerald-800 dark:border-emerald-400/25 dark:text-emerald-300">
              Registration is live. League players can now open this Tournament and submit their entry. Approve or reject them from the Registration page, then close registration before generating fixtures.
            </div>
          ) : tournament.status ===
              'REGISTRATION_CLOSED' ? (
            <div className="mt-5 rounded-xl border border-sky-500/30 bg-sky-500/[0.08] p-4 text-sm leading-6 text-sky-800 dark:text-[#bae6fd]">
              Registration is closed. Resolve all pending applications, then continue with approved participants only.
            </div>
          ) : selfRegistrationEnabled ? (
            <div className="mt-5 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4 text-sm leading-6 text-[var(--theme-text-secondary)]">
              Click <span className="theme-text font-black">Open Player Registration</span>. Players will register themselves; this page will then use the approved list automatically.
            </div>
          ) : (
            <div className="mt-5 rounded-xl border border-sky-500/30 bg-sky-500/[0.08] p-4 text-sm leading-6 text-sky-800 dark:text-[#bae6fd]">
              This Tournament is configured as Admin Only. Use the manual entry tools below or change Registration Mode in Setup.
            </div>
          )}
        </section>


        <div className="mt-6">
          <TournamentFixtureStart tournament={{ ...tournament,
            approvedEntries: approvedEntries.length, pendingEntries: pendingEntries.length }} />
        </div>
        <div className="mt-6">
          <TournamentEntryLimit tournament={{ ...tournament, approvedEntries: approvedEntries.length }}
            onUpdated={maxEntries => setTournament(current => current ? { ...current, maxEntries } : current)} />
        </div>

        <section className="mt-7">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-black uppercase tracking-[0.18em] theme-muted">
                Tournament Participants
              </p>

              <p className="mt-2 text-4xl font-black">
                {approvedEntries.length}
                <span className="text-xl theme-muted">
                  {' '}/ {
                    tournament.maxEntries
                  }
                </span>
              </p>
            </div>

            {pendingEntries.length >
            0 ? (
              <button
                type="button"
                onClick={() =>
                  router.push(
                    `/tournaments/${tournamentId}/registration`,
                  )
                }
                className="rounded-xl border border-sky-400/25 px-4 py-3 text-sm font-black text-[var(--theme-primary)]"
              >
                Review {pendingEntries.length} Pending
              </button>
            ) : null}
          </div>


          <div className="mt-5 space-y-3">
            {entries.length ===
            0 ? (
              <div className="rounded-2xl border border-dashed border-white/10 p-10 text-center">
                <p className="font-black text-slate-300">
                  No registrations yet
                </p>

                <p className="mt-2 text-sm text-[var(--theme-text-secondary)]">
                  Open player registration and let League members submit their own Tournament entry.
                </p>
              </div>
            ) : (
              entries.map(
                (
                  entry,
                  index,
                ) => (
                  <article
                    key={
                      entry.id
                    }
                    className="rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4"
                  >
                    {editingId ===
                      entry.id &&
                    entryDetailsEditable ? (
                      <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto]">
                        <FootballTeamPicker tournamentId={tournamentId} excludeEntryId={entry.id} label={`Team name for ${entry.entryName || 'unnamed team'}`} value={editName} onChange={setEditName} disabled={busy} />

                        <input
                          aria-label={`Logo URL for ${entry.entryName || 'unnamed team'}`}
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
                          placeholder="Logo URL"
                          className="rounded-xl border border-[var(--theme-border)] theme-input px-4 py-3"
                        />

                        <label className="grid gap-2 text-xs text-[var(--theme-text-secondary)]">
                          FC ARENA Player IDs ({tournament.teamSize} per entry)
                          <textarea
                            aria-label={`Player IDs for ${entry.entryName || 'unnamed team'}`}
                            value={editPlayerIds}
                            onChange={event => setEditPlayerIds(event.target.value)}
                            disabled={!participantManagementOpen}
                            rows={Math.min(5, Math.max(2, tournament.teamSize))}
                            placeholder="One Player ID per line"
                            className="rounded-xl border border-[var(--theme-border)] theme-input px-4 py-3 font-mono disabled:opacity-50"
                          />
                          {participantManagementOpen ? 'Link players so their personal fixtures appear on Home.' : 'Player changes are locked after fixtures are generated. Name and logo can still be updated.'}
                        </label>

                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              void saveEdit(
                                entry.id,
                              )
                            }
                            className="theme-primary-button min-h-10 rounded-xl px-4 py-3 text-sm font-black"
                          >
                            Save
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              setEditingId(
                                null,
                              )
                            }
                            className="theme-secondary-button min-h-10 rounded-xl border px-4 py-3 text-sm font-black"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-4">
                        <div className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-xl border border-[var(--theme-border)] bg-[var(--theme-surface)]">
                          {entry.entryLogoUrl ? (
                            <img
                              src={
                                entry.entryLogoUrl
                              }
                              alt=""
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <span className="text-sm font-black theme-muted">
                              {entry.entryName
                                ?.slice(
                                  0,
                                  2,
                                )
                                .toUpperCase() ??
                                'FC'}
                            </span>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="truncate font-black">
                              {entry.entryName ??
                                'Unnamed Entry'}
                            </p>

                            <span
                              className={
                                'rounded-lg border px-2 py-1 text-[10px] font-black ' +
                                (entry.status ===
                                'APPROVED'
                                  ? 'border-emerald-500/35 text-emerald-700 dark:border-emerald-400/25 dark:text-emerald-300'
                                  : 'border-sky-500/35 text-sky-700 dark:border-sky-400/25 dark:text-[#7dd3fc]')
                              }
                            >
                              {entry.status}
                            </span>
                          </div>

                          <p className="mt-1 text-xs theme-muted">
                            Position {
                              index +
                              1
                            }
                            {' · '}
                            {
                              entry.fixtureCount
                            } fixture(s)
                          </p>
                        </div>


                        {entryDetailsEditable ? <button type="button" onClick={() => beginEdit(entry)} className="theme-secondary-button min-h-10 rounded-xl border px-4 py-2 text-sm font-black text-sky-700 dark:text-[#7dd3fc]">Edit Details</button> : null}
                        {participantManagementOpen ? (
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={
                                index ===
                                0
                              }
                              onClick={() =>
                                void move(
                                  index,
                                  -1,
                                )
                              }
                              className="theme-secondary-button min-h-10 rounded-xl border px-3 py-2 text-sm disabled:opacity-30"
                            >
                              ↑
                            </button>

                            <button
                              type="button"
                              disabled={
                                index ===
                                entries.length -
                                  1
                              }
                              onClick={() =>
                                void move(
                                  index,
                                  1,
                                )
                              }
                              className="theme-secondary-button min-h-10 rounded-xl border px-3 py-2 text-sm disabled:opacity-30"
                            >
                              ↓
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                void deleteTeam(
                                  entry,
                                )
                              }
                              className="min-h-10 rounded-xl border border-red-500/35 px-4 py-2 text-sm font-black text-red-700 dark:border-red-400/25 dark:text-red-300"
                            >
                              Delete
                            </button>
                          </div>
                        ) : null}
                      </div>
                    )}
                  </article>
                ),
              )
            )}
          </div>
        </section>


        {participantManagementOpen ? (
          <details
            open={
              tournament.registrationMode ===
              'ADMIN_ONLY'
            }
            className="mt-7 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-elevated)]"
          >
            <summary className="cursor-pointer list-none p-5">
              <p className="text-xs font-black uppercase tracking-[0.18em] theme-muted">
                Admin Manual Entry — Optional
              </p>

              <p className="mt-2 text-sm text-[var(--theme-text-secondary)]">
                Use this only when you want to add entries yourself. Manual participant management stays available until fixtures are generated.
              </p>
            </summary>


            <div className="border-t border-[var(--theme-border)] p-5">
              <form
                onSubmit={
                  addTeam
                }
                className="grid gap-4 md:grid-cols-[1fr_1fr_auto]"
              >
                <FootballTeamPicker tournamentId={tournamentId} id="wizard-entry-name" disabled={busy} />

                <div className="field">
                  <label htmlFor="wizard-entry-logo">
                    Logo URL — optional
                  </label>

                  <input
                    id="wizard-entry-logo"
                    name="entryLogoUrl"
                    type="url"
                    placeholder="https://..."
                  />
                </div>

                <button
                  type="submit"
                  disabled={
                    busy ||
                    entries.length >=
                      tournament.maxEntries
                  }
                  className="theme-primary-button min-h-11 self-end rounded-xl px-5 py-3 font-black disabled:opacity-40"
                >
                  Add Team
                </button>
              </form>


              <div className="mt-6 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-surface)] p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-black uppercase tracking-[0.18em] theme-muted">
                      Bulk Add / Import
                    </p>

                    <p className="mt-1 text-sm text-[var(--theme-text-secondary)]">
                      One team per line. TXT and CSV import supported.
                    </p>
                  </div>

                  <label className="theme-secondary-button cursor-pointer rounded-xl border px-4 py-3 text-sm font-black">
                    Import File

                    <input
                      type="file"
                      accept=".txt,.csv,text/plain,text/csv"
                      onChange={
                        importFile
                      }
                      className="hidden"
                    />
                  </label>
                </div>


                <label className="fc-field-label mt-4" htmlFor="wizard-bulk-entries">Team names · one per line</label>
                <textarea
                  id="wizard-bulk-entries"
                  value={
                    bulkText
                  }
                  onChange={
                    (
                      event,
                    ) =>
                      setBulkText(
                        event
                          .target
                          .value,
                      )
                  }
                  rows={5}
                  placeholder={`Team One
Team Two
Team Three`}
                  className="mt-4 w-full rounded-xl border border-[var(--theme-border)] theme-input px-4 py-3 outline-none"
                />

                <button
                  type="button"
                  disabled={
                    busy ||
                    !bulkText.trim()
                  }
                  onClick={() =>
                    void bulkAdd()
                  }
                  className="theme-secondary-button mt-3 min-h-11 rounded-xl border px-5 py-3 text-sm font-black text-sky-700 disabled:opacity-40 dark:text-[#7dd3fc]"
                >
                  Add All Teams
                </button>
              </div>
            </div>
          </details>
        ) : null}


        <div className="fc-workflow-actions mt-8 flex items-center justify-between border-t pt-5">
          <button
            type="button"
            onClick={() =>
              router.push(
                `/tournaments/${tournamentId}/wizard/setup`,
              )
            }
            className="theme-secondary-button min-h-11 rounded-xl border px-5 py-3 text-sm font-black"
          >
            ← Back
          </button>


          <button
            type="button"
            disabled={
              busy ||
              registrationOpen ||
              pendingEntries.length >
                0 ||
              approvedEntries.length <
                2
            }
            onClick={() =>
              void continueWizard()
            }
            className="theme-primary-button min-h-11 rounded-xl px-6 py-3 text-sm font-black disabled:opacity-40"
          >
            Next →
          </button>
        </div>

      </TournamentWizardShell>

    </AppShell>
  );
}
