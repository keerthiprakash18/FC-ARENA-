'use client';
import { FcLoadingScreen } from '@/components/fc/fc-ui';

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
  TournamentLogoUpload,
} from '@/components/tournaments/tournament-logo-upload';
import {
  fromIstDateTimeLocal,
  toIstDateTimeLocal,
} from '@/components/event-cup/event-cup-theme';
import { validateWhatsappGroupUrlInput } from '@/lib/whatsapp-group-url';

import {
  authenticatedRequest,
  getCurrentUser,
  type CurrentUser,
} from '@/lib/auth-client';


type CompetitionFormat =
  | 'LEAGUE_ROUND_ROBIN'
  | 'DOUBLE_ROUND_ROBIN'
  | 'SINGLE_ELIMINATION'
  | 'GROUP_STAGE_KNOCKOUT'
  | 'ELITE_CUP'
  | 'UCL_CUP'
  | 'CUSTOM_MANUAL';

type GroupMode =
  | 'SINGLE_GROUP'
  | 'MULTIPLE_GROUPS';

type LegType =
  | 'SINGLE_LEG'
  | 'HOME_AWAY';

type FixtureMode =
  | 'AUTOMATIC'
  | 'RANDOMIZED'
  | 'MANUAL';

type Visibility =
  | 'PRIVATE'
  | 'LEAGUE'
  | 'PUBLIC';

type RegistrationMode =
  | 'OPEN'
  | 'APPROVAL'
  | 'ADMIN_ONLY';

type TournamentMode =
  | 'SOLO'
  | 'DUO'
  | 'TEAM';


interface Tournament {
  id: string;
  name: string;
  description: string | null;
  rules: string | null;
  logoUrl: string | null;

  mode:
    TournamentMode;

  competitionFormat:
    CompetitionFormat;

  groupMode:
    GroupMode;

  legType:
    LegType;

  fixtureMode:
    FixtureMode;

  visibility:
    Visibility;

  registrationMode:
    RegistrationMode;

  maxEntries: number;
  teamSize: number;

  startAt: string | null;
  endAt: string | null;
  whatsappGroupUrl?: string | null;
}


interface WizardData {
  currentStep:
    TournamentWizardStep;

  steps:
    TournamentWizardStep[];
}


export default function TournamentSetupPage() {
  const params =
    useParams<{
      tournamentId: string;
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
    competitionFormat,
    setCompetitionFormat,
  ] =
    useState<CompetitionFormat>(
      'LEAGUE_ROUND_ROBIN',
    );


  const [
    groupMode,
    setGroupMode,
  ] =
    useState<GroupMode>(
      'SINGLE_GROUP',
    );


  const [
    legType,
    setLegType,
  ] =
    useState<LegType>(
      'SINGLE_LEG',
    );


  const [
    fixtureMode,
    setFixtureMode,
  ] =
    useState<FixtureMode>(
      'AUTOMATIC',
    );


  const [
    visibility,
    setVisibility,
  ] =
    useState<Visibility>(
      'LEAGUE',
    );


  const [
    registrationMode,
    setRegistrationMode,
  ] =
    useState<RegistrationMode>(
      'APPROVAL',
    );


  const [
    mode,
    setMode,
  ] =
    useState<TournamentMode>(
      'SOLO',
    );


  const [
    busy,
    setBusy,
  ] =
    useState(false);


  const [
    error,
    setError,
  ] =
    useState('');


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


        const loaded =
          tournamentResponse
            .data
            .tournament;


        setTournament(
          loaded,
        );

        setCompetitionFormat(
          loaded.competitionFormat,
        );

        setGroupMode(
          loaded.groupMode,
        );

        setLegType(
          loaded.legType,
        );

        setFixtureMode(
          loaded.fixtureMode,
        );

        setVisibility(
          loaded.visibility,
        );

        setRegistrationMode(
          loaded.registrationMode,
        );

        setMode(
          loaded.mode,
        );

        setWizard(
          wizardResponse.data,
        );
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


  async function submit(
    event:
      FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    const saveAndExit = ((event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value === "save-exit";

    const form =
      new FormData(
        event.currentTarget,
      );

    setBusy(true);
    setError('');


    try {
      const startAt =
        String(
          form.get(
            'startAt',
          ) ?? '',
        );

      const endAt =
        String(
          form.get(
            'endAt',
          ) ?? '',
        );

      const whatsappGroupUrlRaw =
        String(
          form.get(
            'whatsappGroupUrl',
          ) ?? '',
        ).trim();
      const waError = validateWhatsappGroupUrlInput(whatsappGroupUrlRaw);
      if (waError) {
        setError(waError);
        setBusy(false);
        return;
      }

      await authenticatedRequest(
        `/tournaments/${tournamentId}/setup`,
        {
          method:
            'PATCH',

          body:
            JSON.stringify({
              name:
                String(
                  form.get(
                    'name',
                  ) ?? '',
                ),

              description:
                String(
                  form.get(
                    'description',
                  ) ?? '',
                ),

              rules:
                String(
                  form.get(
                    'rules',
                  ) ?? '',
                ),

              mode,

              competitionFormat,

              groupMode:
                ['ELITE_CUP', 'UCL_CUP'].includes(competitionFormat)
                  ? 'SINGLE_GROUP'
                  : groupMode,

              legType:
                ['ELITE_CUP', 'UCL_CUP'].includes(competitionFormat)
                  ? 'SINGLE_LEG'
                  : legType,

              fixtureMode:
                ['ELITE_CUP', 'UCL_CUP'].includes(competitionFormat)
                  ? 'AUTOMATIC'
                  : fixtureMode,

              visibility,

               registrationMode:
                 competitionFormat === 'ELITE_CUP'
                   ? 'ADMIN_ONLY'
                   : registrationMode,

              maxEntries:
                Number(
                  form.get(
                    'maxEntries',
                  ),
                ),

              ...(mode ===
              'TEAM'
                ? {
                    teamSize:
                      Number(
                        form.get(
                          'teamSize',
                        ),
                      ),
                  }
                : {}),

              startAt:
                startAt
                  ? fromIstDateTimeLocal(
                      startAt,
                    ) ?? undefined
                  : undefined,

              endAt:
                endAt
                  ? fromIstDateTimeLocal(
                      endAt,
                    ) ?? undefined
                  : undefined,

              whatsappGroupUrl:
                whatsappGroupUrlRaw || null,
            }),
        },
      );


      router.push(
        saveAndExit ? `/tournaments/${tournamentId}` : `/tournaments/${tournamentId}/wizard/teams`,
      );
    } catch (
      err
    ) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to save Tournament setup.',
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
      <FcLoadingScreen label="Loading Tournament Setup..." />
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
        currentStep="SETUP"
        steps={
          wizard.steps
        }
        title="Tournament Setup"
        description="Configure the competition structure before adding teams."
      >

        {error ? (
          <div role="alert" className="mb-6 rounded-2xl border border-red-500/35 bg-red-500/[0.08] p-4 text-sm text-red-700 dark:border-red-400/25 dark:bg-red-400/10 dark:text-red-300">
            {error}
          </div>
        ) : null}


        <form
          onSubmit={
            submit
          }
          className="space-y-8"
        >
          <h2 className="fc-form-section-title">Basics</h2>
          <p className="theme-muted text-xs">Fields marked Required are needed to save this step.</p>
          <div className="grid gap-5 md:grid-cols-2">

            <div className="field">
              <label htmlFor="tournament-name">
                Tournament Name <span className="theme-muted text-xs">Required</span>
              </label>

              <input
                id="tournament-name"
                name="name"
                required
                defaultValue={
                  tournament.name
                }
              />
            </div>


            <div className="field">
              <label htmlFor="tournament-max-entries">
                Number of Teams / Entries <span className="theme-muted text-xs">Required</span>
              </label>

              <input
                id="tournament-max-entries"
                name="maxEntries"
                type="number"
                min="2"
                max="128"
                required
                defaultValue={
                  tournament.maxEntries
                }
              />
            </div>

          </div>


          <div>
            <p className="theme-secondary-text mb-3 text-sm font-black">
              Participation Type
            </p>

            <div className="grid gap-3 sm:grid-cols-3">

              {([
                'SOLO',
                'DUO',
                'TEAM',
              ] as TournamentMode[]).map(
                (
                  value,
                ) => (
                  <button
                    key={
                      value
                    }
                    type="button"
                    onClick={() =>
                      setMode(
                        value,
                      )
                    }
                    aria-pressed={mode === value}
                    className={`rounded-2xl border p-4 text-left ${
                      mode ===
                      value
                        ? 'border-sky-500/50 bg-sky-500/12'
                        : 'border-[var(--theme-border)] bg-[var(--theme-elevated)] hover:border-sky-500/35'
                    }`}
                  >
                    <p className="font-black">
                      {
                        value
                      }
                    </p>
                  </button>
                ),
              )}

            </div>
          </div>


          {mode ===
          'TEAM' ? (
            <div className="field">
              <label htmlFor="tournament-team-size">
                Players Per Team
              </label>

              <input
                id="tournament-team-size"
                name="teamSize"
                type="number"
                min="3"
                max="11"
                defaultValue={
                  Math.max(
                    3,
                    tournament.teamSize,
                  )
                }
                required
              />
            </div>
          ) : null}


          <section aria-labelledby="tournament-format-heading">
            <h2 id="tournament-format-heading" className="fc-form-section-title">Competition format</h2>
            <p className="theme-secondary-text mb-3 text-sm font-black">
              Tournament Format
            </p>

            <div className="grid gap-3 md:grid-cols-2">

              {[
                [
                  'LEAGUE_ROUND_ROBIN',
                  'League / Round Robin',
                ],
                [
                  'DOUBLE_ROUND_ROBIN',
                  'Double Round Robin',
                ],
                [
                  'SINGLE_ELIMINATION',
                  'Direct Playoffs / Knockout',
                ],
                [
                  'GROUP_STAGE_KNOCKOUT',
                  'Stage + Playoffs',
                ],
                [
                  'ELITE_CUP',
                  'Elite Cup',
                ],
                [
                  'UCL_CUP',
                  'UCL Cup',
                ],
                [
                  'CUSTOM_MANUAL',
                  'Custom / Manual',
                ],
              ].map(
                ([
                  value,
                  label,
                ]) => (
                  <button
                    key={
                      value
                    }
                    type="button"
                    onClick={() => {
                      const format =
                        value as
                          CompetitionFormat;

                      setCompetitionFormat(
                        format,
                      );

                      if (
                        format ===
                        'DOUBLE_ROUND_ROBIN'
                      ) {
                        setLegType(
                          'HOME_AWAY',
                        );
                      }

                       if (format === 'ELITE_CUP' || format === 'UCL_CUP') {
                         setGroupMode('SINGLE_GROUP');
                         setLegType('SINGLE_LEG');
                         setFixtureMode('AUTOMATIC');
                         if (format === 'ELITE_CUP') {
                           setRegistrationMode('ADMIN_ONLY');
                         }
                      }

                      if (
                        format ===
                        'CUSTOM_MANUAL'
                      ) {
                        setFixtureMode(
                          'MANUAL',
                        );
                      }
                    }}
                    aria-pressed={competitionFormat === value}
                     className={`rounded-2xl border p-4 text-left ${
                      competitionFormat ===
                      value
                        ? 'border-sky-500/50 bg-sky-500/12'
                        : 'border-[var(--theme-border)] bg-[var(--theme-elevated)] hover:border-sky-500/35'
                    }`}
                  >
                    <p className="font-black">
                      {
                        label
                      }
                    </p>
                  </button>
                ),
              )}

            </div>
          </section>


          <div>
            <p className="theme-secondary-text mb-3 text-sm font-black">
              Group Mode
            </p>
            <p className="theme-muted mb-3 text-xs leading-5">
              Playoffs are entry-based, so SOLO, DUO and TEAM tournaments can use either one table or multiple groups. Stage + Playoffs works with both.
            </p>

            <div className="grid gap-3 sm:grid-cols-2">

              {([
                'SINGLE_GROUP',
                'MULTIPLE_GROUPS',
              ] as GroupMode[]).map(
                (
                  value,
                ) => (
                   <button
                    key={
                      value
                    }
                    type="button"
                    onClick={() =>
                      setGroupMode(
                        value,
                      )
                    }
                     aria-pressed={groupMode === value}
                     disabled={['ELITE_CUP', 'UCL_CUP'].includes(competitionFormat)}
                    className={`rounded-2xl border p-4 text-left disabled:opacity-30 ${
                      groupMode ===
                      value
                        ? 'border-sky-500/50 bg-sky-500/12'
                        : 'border-[var(--theme-border)] bg-[var(--theme-elevated)] hover:border-sky-500/35'
                    }`}
                  >
                    <p className="font-black">
                      {value ===
                      'SINGLE_GROUP'
                        ? 'Single Group / One Table'
                        : 'Multiple Groups'}
                    </p>
                  </button>
                ),
              )}

            </div>
          </div>


          <div className="grid gap-5 md:grid-cols-2">

            <div>
              <label htmlFor="tournament-leg" className="mb-3 block text-sm font-semibold theme-secondary-text">
                Match Leg
              </label>

                 <select
                id="tournament-leg"
                  value={
                    legType
                  }
                   disabled={['ELITE_CUP', 'UCL_CUP'].includes(competitionFormat)}
                onChange={
                  (
                    event,
                  ) =>
                    setLegType(
                      event
                        .target
                        .value as
                        LegType,
                    )
                }
                className="w-full rounded-xl border border-[var(--theme-border)] theme-input px-4 py-3"
              >
                <option value="SINGLE_LEG">
                  Single Leg
                </option>

                <option value="HOME_AWAY">
                  Home & Away
                </option>
              </select>
            </div>


            <div>
              <label htmlFor="tournament-fixture-mode" className="mb-3 block text-sm font-semibold theme-secondary-text">
                Fixture Mode
              </label>

               <select
                id="tournament-fixture-mode"
                value={
                  fixtureMode
                }
                 disabled={['ELITE_CUP', 'UCL_CUP'].includes(competitionFormat)}
                onChange={
                  (
                    event,
                  ) =>
                    setFixtureMode(
                      event
                        .target
                        .value as
                        FixtureMode,
                    )
                }
                className="w-full rounded-xl border border-[var(--theme-border)] theme-input px-4 py-3"
              >
                <option value="AUTOMATIC">
                  Automatic
                </option>

                <option value="RANDOMIZED">
                  Randomized
                </option>

                <option value="MANUAL">
                  Manual
                </option>
              </select>
            </div>

          </div>


          <h2 className="fc-form-section-title">Registration &amp; visibility</h2>
          <div className="grid gap-5 md:grid-cols-2">

            <div>
              <label htmlFor="tournament-visibility" className="mb-3 block text-sm font-semibold theme-secondary-text">
                Visibility
              </label>

              <select
                id="tournament-visibility"
                value={
                  visibility
                }
                onChange={
                  (
                    event,
                  ) =>
                    setVisibility(
                      event
                        .target
                        .value as
                        Visibility,
                    )
                }
                className="w-full rounded-xl border border-[var(--theme-border)] theme-input px-4 py-3"
              >
                <option value="PRIVATE">
                  Private
                </option>

                <option value="LEAGUE">
                  League
                </option>

                <option value="PUBLIC">
                  Public
                </option>
              </select>
              <p className="theme-muted mt-2 text-xs leading-5">
                Private keeps invite-only cups hidden from ordinary league members and blocks self-registration. League shares with league members; Public enables public links and discovery.
              </p>
            </div>


            <div>
              <label htmlFor="tournament-registration" className="mb-3 block text-sm font-semibold theme-secondary-text">
                Registration Mode
              </label>

               <select
                 id="tournament-registration"
                 value={
                   registrationMode
                 }
                 disabled={competitionFormat === 'ELITE_CUP'}
                 onChange={
                  (
                    event,
                  ) =>
                    setRegistrationMode(
                      event
                        .target
                        .value as
                        RegistrationMode,
                    )
                }
                className="w-full rounded-xl border border-[var(--theme-border)] theme-input px-4 py-3"
              >
                <option value="OPEN">
                  Open
                </option>

                <option value="APPROVAL">
                  Approval Required
                </option>

               <option value="ADMIN_ONLY">
                  Admin Only
                </option>
               </select>
               {competitionFormat === 'ELITE_CUP' ? (
                 <p className="theme-muted mt-2 text-xs leading-5">
                   Elite Cup is managed by admins. UCL Cup supports Open, Approval Required and Admin Only registration.
                 </p>
               ) : (
                 <p className="theme-muted mt-2 text-xs leading-5">
                   For Private cups, self-registration is blocked — use Admin Only and add confirmed players manually.
                 </p>
               )}
            </div>

          </div>


          <div className="grid gap-5 md:grid-cols-2">

            <div className="field">
              <label htmlFor="tournament-start">
                Start Date (IST)
              </label>

              <input
                id="tournament-start"
                name="startAt"
                type="datetime-local"
                defaultValue={
                  toIstDateTimeLocal(
                    tournament.startAt,
                  )
                }
              />
            </div>


            <div className="field">
              <label htmlFor="tournament-end">
                End Date (IST)
              </label>

              <input
                id="tournament-end"
                name="endAt"
                type="datetime-local"
                defaultValue={
                  toIstDateTimeLocal(
                    tournament.endAt,
                  )
                }
              />
            </div>

          </div>


          <div className="field">
            <label htmlFor="tournament-whatsapp-group">
              WhatsApp Group / Channel Link (optional)
            </label>

            <input
              id="tournament-whatsapp-group"
              name="whatsappGroupUrl"
              type="url"
              maxLength={300}
              defaultValue={
                tournament.whatsappGroupUrl ??
                ''
              }
              placeholder="https://chat.whatsapp.com/..."
              className="rounded-xl border border-[var(--theme-border)] theme-input px-4 py-3 outline-none"
            />
            <p className="theme-muted mt-1 text-xs leading-5">
              Hidden from non-members and pending entries. Only approved players and tournament admins see the 1-tap Join button.
            </p>
          </div>

          <TournamentLogoUpload
            tournamentId={
              tournamentId
            }
            initialUrl={
              tournament.logoUrl
            }
          />

          <details className="fc-help-disclosure">
          <summary>Description (optional)</summary>

          <div className="field">
            <label htmlFor="tournament-description">
              Description
            </label>

            <textarea
              id="tournament-description"
              name="description"
              rows={4}
              defaultValue={
                tournament.description ??
                ''
              }
              className="rounded-xl border border-[var(--theme-border)] theme-input px-4 py-3 outline-none"
            />
          </div>
          </details>


          <div className="field">
            <label htmlFor="tournament-rules">
              Rules
            </label>

            <textarea
              id="tournament-rules"
              name="rules"
              rows={5}
              defaultValue={
                tournament.rules ??
                ''
              }
              className="rounded-xl border border-[var(--theme-border)] theme-input px-4 py-3 outline-none"
            />
          </div>


          <div className="fc-workflow-actions flex flex-wrap gap-3 justify-end border-t pt-5">

            <button type="submit" name="intent" value="save-exit" disabled={busy} className="theme-secondary-button rounded-xl px-5 py-3 font-semibold">Save draft & exit</button>
            <button
              type="submit"
              disabled={
                busy
              }
              className="theme-primary-button min-h-11 rounded-xl px-6 py-3 font-black disabled:opacity-40"
            >
              {busy
                ? 'Saving...'
                : 'Save & Continue →'}
            </button>

          </div>

        </form>

      </TournamentWizardShell>

    </AppShell>
  );
}
