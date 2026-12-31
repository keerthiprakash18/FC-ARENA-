'use client';

/* eslint-disable react-hooks/exhaustive-deps -- Data-loading effects are intentionally keyed by resource identifiers; loader callback identity must not retrigger network work. */
import { FcLoadingScreen } from '@/components/fc/fc-ui';
import Link from 'next/link';

import { confirmAction } from '@/components/fc/confirmation-provider';
import { FcNotice } from '@/components/fc/fc-ui';
import {
  useParams,
  useRouter,
} from 'next/navigation';

import {
  useEffect,
  useState,
} from 'react';

import type {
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


interface Entry {
  id: string;
  entryName: string | null;
  entryLogoUrl: string | null;
  groupId: string | null;
}


interface Group {
  id: string;
  name: string;
  position: number;
  entries: Entry[];
}


interface GroupData {
  tournament: {
    id: string;
    name: string;
    groupMode:
      string;
  };

  groups:
    Group[];

  unassigned:
    Entry[];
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


export default function GroupsWizardPage() {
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
    wizard,
    setWizard,
  ] =
    useState<WizardData | null>(
      null,
    );


  const [
    data,
    setData,
  ] =
    useState<GroupData | null>(
      null,
    );


  const [
    editingGroupId,
    setEditingGroupId,
  ] =
    useState<string | null>(
      null,
    );


  const [
    editingName,
    setEditingName,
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


  async function loadGroups() {
    const response =
      await authenticatedRequest<{
        success: true;

        data:
          GroupData;

        error: null;
      }>(
        `/tournaments/${tournamentId}/groups`,
      );

    setData(
      response.data,
    );
  }


  useEffect(() => {
    async function load() {
      try {
        const current =
          await getCurrentUser();

        setUser(
          current,
        );

        const [wizardResponse, tournamentResponse] = await Promise.all([
          authenticatedRequest<{ success: true; data: WizardData; error: null }>(`/tournaments/${tournamentId}/wizard`),
          authenticatedRequest<{ data: { tournament: { fixturesGeneratedAt?: string | null; fixturesPublishedAt?: string | null } } }>(`/tournaments/${tournamentId}`),
        ]);
        if (tournamentResponse.data.tournament.fixturesGeneratedAt || tournamentResponse.data.tournament.fixturesPublishedAt) {
          router.replace(`/tournaments/${tournamentId}/groups`);
          return;
        }

        if (
          !wizardResponse
            .data
            .steps
            .includes(
              'GROUPS',
            )
        ) {
          router.replace(
            `/tournaments/${tournamentId}/wizard/fixture-settings`,
          );

          return;
        }

        setWizard(
          wizardResponse.data,
        );

        await loadGroups();
      } catch {
        router.replace(
          `/tournaments/${tournamentId}/wizard/teams`,
        );
      }
    }

    void load();
  }, [
    router,
    tournamentId,
  ]);


  async function createGroup(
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

    const name =
      String(
        form.get(
          'groupName',
        ) ?? '',
      ).trim();

    if (!name) {
      return;
    }

    setBusy(true);
    setError('');
    setMessage('');

    try {
      await authenticatedRequest(
        `/tournaments/${tournamentId}/groups`,
        {
          method:
            'POST',

          body:
            JSON.stringify({
              name,
            }),
        },
      );

      formElement.reset();

      setMessage(
        `${name} created.`,
      );

      await loadGroups();
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to create group.',
      );
    } finally {
      setBusy(false);
    }
  }


  async function renameGroup(
    groupId:
      string,
  ) {
    if (
      !editingName.trim()
    ) {
      return;
    }

    setBusy(true);
    setError('');
    setMessage('');

    try {
      await authenticatedRequest(
        `/tournaments/${tournamentId}/groups/${groupId}`,
        {
          method:
            'PATCH',

          body:
            JSON.stringify({
              name:
                editingName.trim(),
            }),
        },
      );

      setEditingGroupId(
        null,
      );

      setMessage(
        'Group renamed.',
      );

      await loadGroups();
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to rename group.',
      );
    } finally {
      setBusy(false);
    }
  }


  async function deleteGroup(
    group:
      Group,
  ) {
    const confirmed =
      (await confirmAction(
        { title: 'Delete group?', description: `Delete “${group.name}”? Its ${group.entries.length} team(s) will become unassigned.`, confirmLabel: 'Delete group', destructive: true },
      ));

    if (!confirmed) {
      return;
    }

    setBusy(true);
    setError('');
    setMessage('');

    try {
      await authenticatedRequest(
        `/tournaments/${tournamentId}/groups/${group.id}`,
        {
          method:
            'DELETE',
        },
      );

      setMessage(
        `${group.name} deleted.`,
      );

      await loadGroups();
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to delete group.',
      );
    } finally {
      setBusy(false);
    }
  }


  async function moveEntry(
    entryId:
      string,

    groupId:
      string,
  ) {
    setBusy(true);
    setError('');
    setMessage('');

    try {
      if (
        groupId ===
        'UNASSIGNED'
      ) {
        await authenticatedRequest(
          `/tournaments/${tournamentId}/registrations/${entryId}/group`,
          {
            method:
              'DELETE',
          },
        );
      } else {
        await authenticatedRequest(
          `/tournaments/${tournamentId}/registrations/${entryId}/group`,
          {
            method:
              'PATCH',

            body:
              JSON.stringify({
                groupId,
              }),
          },
        );
      }

      await loadGroups();
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to move team.',
      );
    } finally {
      setBusy(false);
    }
  }


  async function distribute(
    mode:
      'AUTO_DISTRIBUTE'
      | 'RANDOM_DRAW',
  ) {
    const label =
      mode ===
      'RANDOM_DRAW'
        ? 'randomly redraw all teams'
        : 'redistribute all teams evenly';

    if (
      !(await confirmAction(
        { title: 'Replace group assignments?', description: `This will ${label}, replacing their current group assignments.`, confirmLabel: 'Replace assignments', destructive: true },
      ))
    ) {
      return;
    }

    setBusy(true);
    setError('');
    setMessage('');

    try {
      const response =
        await authenticatedRequest<{
          success: true;

          data: {
            message:
              string;
          };

          error: null;
        }>(
          `/tournaments/${tournamentId}/groups/distribute`,
          {
            method:
              'POST',

            body:
              JSON.stringify({
                mode,
              }),
          },
        );

      setMessage(
        response
          .data
          .message,
      );

      await loadGroups();
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to distribute teams.',
      );
    } finally {
      setBusy(false);
    }
  }


  async function rebalanceGroups() {
    if (!(await confirmAction({
      title: 'Rebalance groups?',
      description: 'Move the fewest teams necessary to make group sizes even. If fixtures exist, only untouched and unscheduled affected fixtures can be regenerated.',
      confirmLabel: 'Rebalance groups',
      destructive: true,
    }))) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await authenticatedRequest<{
        success: true;
        data: { message: string };
        error: null;
      }>(`/tournaments/${tournamentId}/groups/rebalance`, { method: 'POST' });
      setMessage(response.data.message);
      await loadGroups();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to rebalance groups.');
    } finally {
      setBusy(false);
    }
  }

  async function continueWizard() {
    if (
      !wizard ||
      !data
    ) {
      return;
    }

    if (
      data.groups.length <
      2
    ) {
      setError(
        'Create at least two groups before continuing.',
      );

      return;
    }

    if (
      data.unassigned.length >
      0
    ) {
      setError(
        `Assign all teams before continuing. ${data.unassigned.length} team(s) are still unassigned.`,
      );

      return;
    }

    if (
      data.groups.some(
        (group) =>
          group.entries.length <
          2,
      )
    ) {
      setError(
        'Every group must contain at least two teams.',
      );

      return;
    }

    const sizes = data.groups.map(group => group.entries.length);
    if (Math.max(...sizes) - Math.min(...sizes) > 1) {
      setError('Group sizes must be even before continuing. Use Auto Distribute or move teams so the difference is at most one.');
      return;
    }

    const index =
      wizard.steps.indexOf(
        'GROUPS',
      );

    const next =
      wizard.steps[
        index +
        1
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
    !wizard ||
    !data
  ) {
    return (
      <FcLoadingScreen label="Loading Groups..." />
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

      <TournamentWizardShell
        tournamentId={
          tournamentId
        }
        currentStep="GROUPS"
        steps={
          wizard.steps
        }
        title="Group Management"
        description="Create groups and decide exactly where every team belongs."
      >

        <FcNotice>{message}</FcNotice>
        <FcNotice tone="error">{error}</FcNotice>
        <div className="theme-panel flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 text-sm">
          <p className="max-w-2xl leading-6 text-[var(--theme-text-secondary)]">Groups must be balanced before fixtures can be generated. The Group Manager also lets admins review and apply group changes after fixture generation.</p>
          <Link href={`/tournaments/${tournamentId}/groups`} className="theme-text-link inline-flex min-h-11 items-center font-semibold">Open Group Manager →</Link>
        </div>


        <div className="flex flex-wrap items-end justify-between gap-4">

          <div>
            <p className="text-xs font-black uppercase tracking-[0.18em] theme-muted">
              Tournament Groups
            </p>

            <h2 className="mt-1 text-3xl font-black">
              {
                data.groups.length
              } Groups
            </h2>

            <p className="mt-2 text-sm text-[var(--theme-text-secondary)]">
              {
                data.unassigned.length
              } team(s) unassigned
            </p>
          </div>


          <div className="flex flex-wrap gap-2">

            <button
              type="button"
              disabled={busy || data.groups.length < 2}
              onClick={() => void rebalanceGroups()}
              className="theme-secondary-button min-h-11 rounded-xl border px-4 py-3 text-sm font-black disabled:opacity-40"
            >
              Rebalance (keep existing draw)
            </button>

            <button
              type="button"
              disabled={
                busy ||
                data.groups.length <
                  2
              }
              onClick={() =>
                void distribute(
                  'AUTO_DISTRIBUTE',
                )
              }
              className="theme-secondary-button min-h-11 rounded-xl border px-4 py-3 text-sm font-black disabled:opacity-40"
            >
              Auto Distribute
            </button>


            <button
              type="button"
              disabled={
                busy ||
                data.groups.length <
                  2
              }
              onClick={() =>
                void distribute(
                  'RANDOM_DRAW',
                )
              }
              className="theme-secondary-button min-h-11 rounded-xl border px-4 py-3 text-sm font-black disabled:opacity-40"
            >
              Random Draw
            </button>

          </div>

        </div>


        <form
          onSubmit={
            createGroup
          }
          className="mt-7 flex flex-col gap-3 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4 sm:flex-row"
        >

          <label className="fc-field-label min-w-0 flex-1">Group name
          <input
            name="groupName"
            required
            maxLength={
              40
            }
            placeholder="Example: North Zone"
            className="theme-input min-h-11 w-full min-w-0 flex-1 rounded-xl border px-4 py-3"
          />
          </label>

          <button
            type="submit"
            disabled={
              busy ||
              data.groups.length >=
                16
            }
            className="theme-primary-button min-h-11 rounded-xl px-5 py-3 font-black disabled:opacity-40"
          >
            + Add Group
          </button>

        </form>


        {data.unassigned.length >
        0 ? (
          <section className="mt-7 rounded-[22px] border border-sky-400/20 bg-sky-400/[0.03] p-5">

            <div>
              <p className="text-xs font-black uppercase tracking-[0.18em] text-[var(--theme-primary)]">
                Unassigned Teams
              </p>

              <p className="mt-2 text-sm text-[var(--theme-text-secondary)]">
                Manually choose a group for each team or use Auto Distribute / Random Draw.
              </p>
            </div>


            <div className="mt-4 space-y-3">

              {data.unassigned.map(
                (
                  entry,
                ) => (
                  <div
                    key={
                      entry.id
                    }
                    className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-black/20 p-3"
                  >

                    <div className="grid h-10 w-10 place-items-center overflow-hidden rounded-lg bg-white/[0.04]">

                      {entry.entryLogoUrl ? (
                        <img
                          src={
                            entry.entryLogoUrl
                          }
                          alt=""
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span className="text-xs font-black text-[var(--theme-text-secondary)]">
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


                    <p className="min-w-0 flex-1 truncate font-black">
                      {
                        entry.entryName ??
                        'Unnamed Team'
                      }
                    </p>


                    <select
                      aria-label={`Group for ${entry.entryName || 'unnamed team'}`}
                      defaultValue="UNASSIGNED"
                      disabled={
                        busy
                      }
                      onChange={
                        (
                          event,
                        ) =>
                          void moveEntry(
                            entry.id,
                            event
                              .target
                              .value,
                          )
                      }
                      className="theme-input min-h-11 max-w-full rounded-xl border px-3 py-2 text-sm"
                    >
                      <option value="UNASSIGNED">
                        Select Group
                      </option>

                      {data.groups.map(
                        (
                          group,
                        ) => (
                          <option
                            key={
                              group.id
                            }
                            value={
                              group.id
                            }
                          >
                            {
                              group.name
                            }
                          </option>
                        ),
                      )}

                    </select>

                  </div>
                ),
              )}

            </div>

          </section>
        ) : null}


        <div className="mt-7 grid gap-5 xl:grid-cols-2">

          {data.groups.map(
            (
              group,
            ) => (
              <section
                key={
                  group.id
                }
                className="overflow-hidden rounded-[24px] border border-[var(--theme-border)] bg-[var(--theme-elevated)]"
              >

                <header className="border-b border-[var(--theme-border)] p-5">

                  {editingGroupId ===
                  group.id ? (

                    <div className="flex gap-2">

                      <input
                        aria-label={`Rename ${group.name}`}
                        value={
                          editingName
                        }
                        onChange={
                          (
                            event,
                          ) =>
                            setEditingName(
                              event
                                .target
                                .value,
                            )
                        }
                        className="theme-input min-h-11 min-w-0 flex-1 rounded-xl border px-4 py-2"
                      />

                      <button
                        type="button"
                        onClick={() =>
                          void renameGroup(
                            group.id,
                          )
                        }
                        className="theme-primary-button min-h-10 rounded-xl px-4 py-2 text-sm font-black"
                      >
                        Save
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setEditingGroupId(
                            null,
                          )
                        }
                        className="theme-secondary-button min-h-10 rounded-xl border px-3 py-2 text-sm"
                      >
                        Cancel
                      </button>

                    </div>

                  ) : (

                    <div className="flex items-center justify-between gap-3">

                      <div>
                        <p className="text-xs font-black uppercase tracking-[0.15em] text-sky-700 dark:text-[#7dd3fc]">
                          Group {
                            group.position
                          }
                        </p>

                        <h3 className="mt-1 text-2xl font-black">
                          {
                            group.name
                          }
                        </h3>

                        <p className="mt-1 text-xs theme-muted">
                          {
                            group.entries.length
                          } team(s)
                        </p>
                      </div>


                      <div className="flex gap-2">

                        <button
                          type="button"
                          onClick={() => {
                            setEditingGroupId(
                              group.id,
                            );

                            setEditingName(
                              group.name,
                            );
                          }}
                          className="min-h-10 rounded-xl border border-sky-500/35 px-3 py-2 text-xs font-black text-sky-700 dark:border-sky-400/25 dark:text-[#7dd3fc]"
                        >
                          Rename
                        </button>


                        <button
                          type="button"
                          disabled={
                            data.groups.length <=
                            2
                          }
                          onClick={() =>
                            void deleteGroup(
                              group,
                            )
                          }
                          className="min-h-10 rounded-xl border border-red-500/35 px-3 py-2 text-xs font-black text-red-700 disabled:opacity-30 dark:border-red-400/25 dark:text-red-300"
                        >
                          Delete
                        </button>

                      </div>

                    </div>

                  )}

                </header>


                <div className="space-y-2 p-4">

                  {group.entries.length ===
                  0 ? (
                    <div className="rounded-xl border border-dashed border-[var(--theme-border)] p-8 text-center text-sm theme-muted">
                      No teams in this group.
                    </div>
                  ) : (
                    group.entries.map(
                      (
                        entry,
                      ) => (
                        <div
                          key={
                            entry.id
                          }
                          className="flex items-center gap-3 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-surface)] p-3"
                        >

                          <div className="grid h-9 w-9 place-items-center overflow-hidden rounded-lg bg-[var(--theme-secondary-background)]">

                            {entry.entryLogoUrl ? (
                              <img
                                src={
                                  entry.entryLogoUrl
                                }
                                alt=""
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <span className="text-[10px] font-black text-[var(--theme-text-secondary)]">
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


                          <p className="min-w-0 flex-1 truncate font-black">
                            {
                              entry.entryName ??
                              'Unnamed Team'
                            }
                          </p>


                          <select
                            aria-label={`Group for ${entry.entryName || 'unnamed team'}`}
                            value={
                              entry.groupId ??
                              'UNASSIGNED'
                            }
                            disabled={
                              busy
                            }
                            onChange={
                              (
                                event,
                              ) =>
                                void moveEntry(
                                  entry.id,
                                  event
                                    .target
                                    .value,
                                )
                            }
                            className="theme-input max-w-[160px] rounded-xl border px-2 py-2 text-xs"
                          >

                            <option value="UNASSIGNED">
                              Unassign
                            </option>

                            {data.groups.map(
                              (
                                destination,
                              ) => (
                                <option
                                  key={
                                    destination.id
                                  }
                                  value={
                                    destination.id
                                  }
                                >
                                  {
                                    destination.name
                                  }
                                </option>
                              ),
                            )}

                          </select>

                        </div>
                      ),
                    )
                  )}

                </div>

              </section>
            ),
          )}

        </div>


        <div className="fc-workflow-actions mt-8 flex items-center justify-between border-t pt-5">

          <button
            type="button"
            onClick={() =>
              router.push(
                `/tournaments/${tournamentId}/wizard/teams`,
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
              data.groups.length <
                2 ||
              data.unassigned.length >
                0 ||
              data.groups.some(group => group.entries.length < 2) ||
              Math.max(...data.groups.map(group => group.entries.length)) - Math.min(...data.groups.map(group => group.entries.length)) > 1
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
