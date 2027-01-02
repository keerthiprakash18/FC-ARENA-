"use client";

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppShell } from '@/components/app/app-shell';
import { FcIcon } from '@/components/fc/fc-icons';
import { FcErrorState, FcLoadingScreen } from '@/components/fc/fc-ui';
import { authenticatedRequest, getCurrentUser, type CurrentUser } from '@/lib/auth-client';
import { useRecoverableLoad } from '@/lib/use-recoverable-load';
import { DrawStudio } from './draw-studio';
import { StudioReview } from './studio-review';
import { AdminTournamentGuide } from '@/components/tournaments/admin-tournament-guide';
import { formats, modes, readStored, storeLocally, teamSize, validation, type Format, type Settings, type Studio } from './studio-model';
import styles from '../cup.module.css';

const steps = ['Setup', 'Players', 'Start'] as const;
const POPULAR_FORMATS: Array<{ value: Format; label: string; short: string }> = [
  { value: 'LEAGUE_ROUND_ROBIN', label: 'League', short: 'Everyone plays once' },
  { value: 'SINGLE_ELIMINATION', label: 'Knockout', short: 'Lose once, you’re out' },
  { value: 'GROUP_STAGE_KNOCKOUT', label: 'Groups + KO', short: 'Groups then knockouts' },
];
const MORE_FORMATS: Format[] = ['DOUBLE_ROUND_ROBIN', 'ELITE_CUP', 'UCL_CUP', 'CUSTOM_MANUAL'];
const SIZE_PRESETS = [4, 8, 12, 16, 20] as const;

const formatHints: Record<Format, string> = {
  LEAGUE_ROUND_ROBIN: 'Every player/team plays everyone once. Top of the table wins.',
  DOUBLE_ROUND_ROBIN: 'Home & away league — everyone plays everyone twice.',
  SINGLE_ELIMINATION: 'Direct knockout bracket — lose once and you are out.',
  GROUP_STAGE_KNOCKOUT: 'Teams split into groups first, then top teams play knockouts.',
  ELITE_CUP: 'Curated knockout cup with admin-managed entries.',
  UCL_CUP: 'Champions-style groups followed by knockout rounds.',
  CUSTOM_MANUAL: 'Build your own custom match schedule manually.',
};

type SavedDraft = { settings: Settings; step: number; id?: string; dirty?: boolean; create?: { requestId: string; body: Settings } };
type Envelope<T> = { data: T };
type LeagueChoice = { adminRole: string | null; league: { id: string; name: string; code: string } };

function TournamentStudioPageContent() {
  const router = useRouter();
  const params = useSearchParams();
  const leagueId = params.get('leagueId') || '';
  const draft = params.get('draft') || '';
  const mode = params.get('mode') || '';
  const format = params.get('format') || '';
  const [user, setUser] = useState<CurrentUser>();
  const [adminLeagues, setAdminLeagues] = useState<LeagueChoice[] | null>(null);
  const access = useRecoverableLoad(async signal => {
    const current = await getCurrentUser({ signal });
    setUser(current);
    if (!leagueId) {
      const response = await authenticatedRequest<Envelope<{ leagues: LeagueChoice[] }>>('/leagues/my', { signal });
      const managed = response.data.leagues.filter(item => Boolean(item.adminRole));
      setAdminLeagues(managed);
      if (managed.length === 1) {
        const qs = new URLSearchParams({ leagueId: managed[0].league.id });
        if (draft) qs.set('draft', draft);
        if (mode) qs.set('mode', mode);
        if (format) qs.set('format', format);
        router.replace('/tournaments/studio?' + qs.toString());
      }
    }
  }, leagueId + ':' + draft + ':' + mode + ':' + format);

  let content: ReactNode;
  if (access.error) content = <FcErrorState message={access.error} onRetry={access.retry} />;
  else if (!user || (!leagueId && (!adminLeagues || adminLeagues.length === 1))) content = <FcLoadingScreen label="Opening Tournament Studio…" embedded />;
  else if (!leagueId && adminLeagues) {
    content = (
      <div className={styles.studio}>
        <div className={styles.studioHeader}>
          <Link href="/tournaments">← Cup Center</Link>
          <span>Step 0 · Pick a league</span>
          <h1>Create Tournament</h1>
          <p>{adminLeagues.length ? 'Select which league you want to create this tournament in.' : 'Create or join a league as an admin first to start a tournament.'}</p>
        </div>
        <AdminTournamentGuide compact />
        <section className={styles.studioPanel}>
          {adminLeagues.length ? (
            <div className={styles.formStack}>
              <h2>Your managed leagues</h2>
              <div className="grid gap-2 sm:grid-cols-2">
                {adminLeagues.map(item => (
                  <button
                    key={item.league.id}
                    type="button"
                    className={styles.subButton}
                    onClick={() => {
                      const qs = new URLSearchParams({ leagueId: item.league.id });
                      if (mode) qs.set('mode', mode);
                      if (format) qs.set('format', format);
                      router.push('/tournaments/studio?' + qs.toString());
                    }}
                  >
                    <strong>{item.league.name}</strong> · {item.league.code}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className={styles.formStack}>
              <h2>No managed league yet</h2>
              <p className={styles.muted}>Only league owners and admins can create tournaments. Open Leagues to create your own league in seconds.</p>
              <Link href="/leagues" className={styles.goldButton}>Open Leagues</Link>
            </div>
          )}
        </section>
      </div>
    );
  } else {
    content = (
      <StudioSession key={user.id + ':' + leagueId + ':' + draft + ':' + mode + ':' + format}
        leagueId={leagueId} draftId={draft} userId={user.id} initialMode={mode} initialFormat={format} />
    );
  }
  return <AppShell currentUser={user}>{content}</AppShell>;
}

export default function TournamentStudioPage() {
  return (
    <Suspense fallback={<FcLoadingScreen label="Opening Tournament Studio..." />}>
      <TournamentStudioPageContent />
    </Suspense>
  );
}

function StudioSession({ leagueId, draftId, userId, initialMode, initialFormat }: {
  leagueId: string; draftId: string; userId: string; initialMode: string; initialFormat: string;
}) {
  const router = useRouter();
  const key = ['tournament-studio-v1', userId, leagueId, draftId || (initialMode + ':' + initialFormat)].join(':');
  const [saved, setSaved] = useState<SavedDraft>();
  const [studio, setStudio] = useState<Studio>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [showCustomSize, setShowCustomSize] = useState(false);
  const [storageAvailable, setStorageAvailable] = useState(true);
  const [leagues, setLeagues] = useState<LeagueChoice[]>([]);
  const lock = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const fallback: Settings = {
    name: '', mode: Object.hasOwn(modes, initialMode) ? initialMode as Settings['mode'] : 'SOLO',
    competitionFormat: Object.hasOwn(formats, initialFormat) ? initialFormat as Format : 'LEAGUE_ROUND_ROBIN',
    maxEntries: initialMode === 'DUO' ? 16 : 8, teamSize: 4, registrationMode: 'ADMIN_ONLY', visibility: 'LEAGUE', description: '',
  };

  useEffect(() => {
    let mounted = true;
    void authenticatedRequest<Envelope<{ leagues: LeagueChoice[] }>>('/leagues/my')
      .then(response => { if (mounted) setLeagues(response.data.leagues.filter(item => Boolean(item.adminRole))); })
      .catch(() => { /* Existing tournament access is checked by the API. */ });
    return () => { mounted = false; };
  }, [userId]);

  useEffect(() => {
    const local = readStored<SavedDraft>(key);
    const normalizedStep = local
      ? Math.max(0, Math.min(2, draftId ? (local.step >= 3 ? 2 : local.step >= 2 ? 1 : local.step) : 0))
      : draftId ? 1 : 0;
    const setup: SavedDraft = local
      ? { ...local, step: normalizedStep }
      : { settings: fallback, step: draftId ? 1 : 0, id: draftId || undefined };
    setSaved(setup);
    // This component is keyed by draft identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const id = saved?.id;
  const load = useRecoverableLoad(async signal => {
    if (!id) return;
    const response = await authenticatedRequest<Envelope<Studio>>('/tournaments/' + id + '/studio', { signal });
    if (signal.aborted) return;
    if (response.data.tournament.leagueId !== leagueId) throw new Error('This draft belongs to a different league.');
    setStudio(response.data);
    setSaved(current => current && current.id === id && !current.dirty ? { ...current, settings: {
      name: response.data.tournament.name,
      mode: response.data.tournament.mode,
      competitionFormat: response.data.tournament.competitionFormat,
      maxEntries: response.data.tournament.maxEntries,
      registrationMode: response.data.tournament.registrationMode,
      visibility: response.data.tournament.visibility ?? 'LEAGUE',
      description: response.data.tournament.description ?? '',
      teamSize: response.data.tournament.mode === 'TEAM' ? response.data.tournament.teamSize : 4,
    } } : current);
  }, id);

  useEffect(() => {
    if (saved && !storeLocally(key, saved)) setStorageAvailable(false);
  }, [key, saved]);

  if (!saved || (id && !studio && !load.error)) return <FcLoadingScreen label="Opening your draft…" embedded />;
  const { settings, step } = saved;
  const cupHref = '/tournaments?leagueId=' + leagueId + '&view=UPCOMING';
  const endpoint = '/tournaments/' + id;
  const registrationHref = endpoint + '/registration';
  const existingWizard = endpoint + '/wizard';
  const participantCount = studio?.entries.length ?? 0;
  const editableSetup = !studio || (studio.tournament.status === 'DRAFT' && studio.editable);
  const modeLocked = !editableSetup || participantCount > 0;
  const registrationMode = settings.competitionFormat === 'ELITE_CUP' ? 'ADMIN_ONLY' : settings.registrationMode;
  const selfRegisterOn = registrationMode !== 'ADMIN_ONLY';
  const isCustomFormat = MORE_FORMATS.includes(settings.competitionFormat);
  const isCustomSize = showCustomSize || !SIZE_PRESETS.includes(settings.maxEntries as typeof SIZE_PRESETS[number]);

  function update(patch: Partial<Settings>) {
    setSaved(current => current && ({ ...current, dirty: true, settings: { ...current.settings, ...patch } }));
  }

  function move(next: number) {
    setError('');
    setNotice('');
    setSaved(current => current && ({ ...current, step: Math.max(0, Math.min(2, next)) }));
    window.requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
  }

  async function reload() {
    const response = await authenticatedRequest<Envelope<Studio>>(endpoint + '/studio');
    setStudio(response.data);
    return response.data;
  }

  async function copyInviteLink() {
    if (!id) return;
    const url = `${window.location.origin}/tournaments/${id}/registration`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      setNotice('Registration link copied! Share it on WhatsApp so players can join.');
      window.setTimeout(() => setCopiedLink(false), 3000);
    } catch {
      setNotice(`Share this link: ${url}`);
    }
  }

  async function saveSetup() {
    if (!saved || lock.current) return;
    const invalid = validation(saved.settings);
    if (invalid) { setError(invalid); return; }
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const body = (data: Settings) => {
        const { teamSize: configuredSize, ...setup } = data;
        return {
          ...setup, name: setup.name.trim(),
          ...(setup.mode === 'TEAM' ? { teamSize: configuredSize } : {}),
          groupMode: setup.competitionFormat === 'GROUP_STAGE_KNOCKOUT' ? 'MULTIPLE_GROUPS' : 'SINGLE_GROUP',
        };
      };
      if (!id) {
        const intent = saved.create ?? { requestId: crypto.randomUUID(), body: saved.settings };
        const pending = { ...saved, create: intent };
        storeLocally(key, pending);
        setSaved(pending);
        const created = await authenticatedRequest<Envelope<{ tournament: { id: string } }>>('/leagues/' + leagueId + '/tournament-studio', {
          method: 'POST', body: JSON.stringify({ ...body(intent.body), requestId: intent.requestId }),
        });
        const createdId = created.data.tournament.id;
        storeLocally(['tournament-studio-v1', userId, leagueId, createdId].join(':'), { settings: intent.body, step: 1, id: createdId });
        storeLocally(key, null);
        router.replace('/tournaments/studio?leagueId=' + leagueId + '&draft=' + createdId);
        return;
      }
      if (editableSetup) {
        await authenticatedRequest(endpoint + '/setup', { method: 'PATCH', body: JSON.stringify(
          modeLocked ? { name: settings.name.trim(), maxEntries: settings.maxEntries, registrationMode: settings.registrationMode, visibility: settings.visibility ?? 'LEAGUE', description: settings.description } : body(settings)
        ) });
        await reload();
        setSaved(current => current && ({ ...current, dirty: false }));
      }
      move(1);
    } catch (cause) {
      if (!id) {
        setSaved(current => {
          if (!current) return current;
          const unlocked = { ...current, create: undefined };
          storeLocally(key, unlocked);
          return unlocked;
        });
      }
      setError(cause instanceof Error ? cause.message : 'Unable to save the draft. Try again.');
    } finally { lock.current = false; setBusy(false); }
  }

  async function openRegistration() {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      await authenticatedRequest(endpoint + '/open-registration', { method: 'POST' });
      await reload();
      setNotice('Player registration is open! Copy the invite link below to share.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to open registration.');
    } finally { lock.current = false; setBusy(false); }
  }

  const stepTitle = step === 0
    ? 'Setup your tournament'
    : step === 1
      ? (settings.mode === 'DUO' ? 'Add pairs or spin wheel' : settings.mode === 'TEAM' ? 'Add teams' : 'Add players')
      : 'Ready to start!';

  let panel: ReactNode;
  if (load.error) panel = <FcErrorState message={load.error} onRetry={load.retry} />;
  else if (step === 0) panel = (
    <form onSubmit={event => { event.preventDefault(); void saveSetup(); }}>
      <fieldset disabled={Boolean(saved.create) || !editableSetup} className={styles.formStack}>
        <label>Tournament name
          <input value={settings.name} onChange={event => update({ name: event.target.value })} placeholder="e.g., Sunday Cup" autoComplete="off" maxLength={120} required />
        </label>

        <fieldset disabled={modeLocked}>
          <legend>Who is playing?</legend>
          <div className={styles.modeChoices}>
            {Object.entries(modes).map(([value, mode]) => (
              <label key={value}>
                <input type="radio" name="mode" value={value} checked={settings.mode === value}
                  onChange={() => update({ mode: value as Settings['mode'] })} />
                <FcIcon name={mode.icon} /><strong>{mode.label}</strong><span>{mode.description}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset disabled={modeLocked}>
          <legend>Format</legend>
          <div className={styles.formatChoices}>
            {POPULAR_FORMATS.map(item => (
              <label key={item.value}>
                <input type="radio" name="competitionFormat" value={item.value} checked={settings.competitionFormat === item.value}
                  onChange={() => update({ competitionFormat: item.value })} />
                <strong>{item.label}</strong><span>{item.short}</span>
              </label>
            ))}
          </div>
          <p className={`${styles.muted} mt-2`}>{formatHints[settings.competitionFormat]}</p>
          <details className="mt-2" open={isCustomFormat || undefined}>
            <summary className="text-xs font-semibold">More formats ({MORE_FORMATS.length})</summary>
            <div className="mt-2">
              <label>Choose format
                <select value={settings.competitionFormat} disabled={modeLocked} onChange={event => update({ competitionFormat: event.target.value as Format })}>
                  {Object.entries(formats).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
            </div>
          </details>
        </fieldset>

        <div className={styles.formStack}>
          <span className="text-[0.85rem] font-semibold">
            {settings.mode === 'SOLO' ? 'How many players?' : settings.mode === 'DUO' ? 'How many Duo teams?' : 'How many teams?'}
          </span>
          <div className={styles.sizeChips} role="group" aria-label="Quick participant count">
            {SIZE_PRESETS.map(size => (
              <button
                key={size}
                type="button"
                className={styles.sizeChip}
                aria-pressed={!showCustomSize && settings.maxEntries === size}
                onClick={() => { setShowCustomSize(false); update({ maxEntries: size }); }}
              >
                {size}
              </button>
            ))}
            <button
              type="button"
              className={styles.sizeChip}
              aria-pressed={isCustomSize}
              onClick={() => setShowCustomSize(true)}
            >
              Custom
            </button>
          </div>
          {isCustomSize && (
            <label>{settings.mode === 'DUO' ? 'Duo teams' : 'Entry capacity'}
              <input required type="number" min={2} max={128} value={settings.maxEntries || ''} onChange={event => update({ maxEntries: Number(event.target.value) })} />
            </label>
          )}
          {settings.mode === 'TEAM' && (
            <label>Players per team
              <input required type="number" min={3} max={11} disabled={modeLocked} value={settings.teamSize || ''} onChange={event => update({ teamSize: Number(event.target.value) })} />
            </label>
          )}
          <p className={styles.muted}>
            {settings.mode === 'DUO'
              ? `${settings.maxEntries || 0} Duo teams × 2 = ${(settings.maxEntries || 0) * 2} players. Spin wheel is available in Step 2.`
              : settings.mode === 'TEAM'
                ? `${settings.maxEntries || 0} teams × ${teamSize(settings)} players per squad.`
                : `${settings.maxEntries || 0} solo players. No spin wheel — just tick players in Step 2.`}
          </p>
        </div>

        <fieldset disabled={settings.competitionFormat === 'ELITE_CUP'}>
          <legend>How should players join?</legend>
          <div className={styles.joinChoices}>
            <label>
              <input type="radio" name="joinMode" checked={!selfRegisterOn} onChange={() => update({ registrationMode: 'ADMIN_ONLY' })} />
              <strong>I&apos;ll add them</strong>
              <span>Pick players yourself in Step 2</span>
            </label>
            <label>
              <input type="radio" name="joinMode" checked={selfRegisterOn} onChange={() => update({ registrationMode: 'APPROVAL' })} />
              <strong>Players join</strong>
              <span>Share link so players register</span>
            </label>
          </div>
          {selfRegisterOn && (
            <label className="mt-2 !flex !flex-row items-center gap-2 text-xs font-medium">
              <input
                type="checkbox"
                checked={registrationMode === 'OPEN'}
                onChange={event => update({ registrationMode: event.target.checked ? 'OPEN' : 'APPROVAL' })}
              />
              <span>Auto-approve players (skip manual approval)</span>
            </label>
          )}
        </fieldset>

        <label>Visibility
          <select
            value={settings.visibility ?? 'LEAGUE'}
            onChange={event => {
              const nextVis = event.target.value as 'PRIVATE' | 'LEAGUE' | 'PUBLIC';
              update({
                visibility: nextVis,
                ...(nextVis === 'PRIVATE' ? { registrationMode: 'ADMIN_ONLY' } : {}),
              });
            }}
          >
            <option value="PRIVATE">Private — invite/admin only</option>
            <option value="LEAGUE">League — league members</option>
            <option value="PUBLIC">Public — discoverable</option>
          </select>
          <span className={styles.muted}>
            {settings.visibility === 'PRIVATE'
              ? 'Hidden from ordinary league members and blocks self-registration. Ideal for private or invite-only cups.'
              : settings.visibility === 'PUBLIC'
                ? 'Discoverable outside your league with a shareable public tournament page.'
                : 'Visible only to members of the selected league.'}
          </span>
        </label>

        <details>
          <summary>More options (league &amp; description)</summary>
          <div className={`${styles.formStack} mt-2`}>
            <label>League
              <select value={leagueId} disabled={Boolean(id)} onChange={event => {
                router.push('/tournaments/studio?leagueId=' + encodeURIComponent(event.target.value) +
                  (initialMode ? '&mode=' + encodeURIComponent(initialMode) : '') +
                  (initialFormat ? '&format=' + encodeURIComponent(initialFormat) : ''));
              }}>
                {!leagues.some(item => item.league.id === leagueId) && <option value={leagueId}>Selected league</option>}
                {leagues.map(item => <option key={item.league.id} value={item.league.id}>{item.league.name} · {item.league.code}</option>)}
              </select>
            </label>
            <label>Description (optional)
              <textarea maxLength={3000} value={settings.description} rows={2} placeholder="Rules, prize info, or notes…" onChange={event => update({ description: event.target.value })} />
            </label>
          </div>
        </details>
      </fieldset>
      {saved.create && <p className={styles.muted}>A previous save is pending. Continue to recover it.</p>}
      <div className={styles.footerActions}>
        <button type="submit" className={styles.goldButton} disabled={busy}>
          {busy ? 'Saving…' : 'Continue'} <FcIcon name="chevronRight" />
        </button>
      </div>
    </form>
  );
  else if (step === 1 && studio) panel = <>
    {(studio.tournament.registrationMode !== 'ADMIN_ONLY' || ['DUO', 'TEAM'].includes(studio.tournament.mode)) && (
      <section className={styles.notice} aria-labelledby="invite-players-heading">
        <h3 id="invite-players-heading">
          {studio.tournament.registrationMode !== 'ADMIN_ONLY'
            ? 'Let players register themselves'
            : `Add ${studio.tournament.mode === 'DUO' ? 'Duo pairs' : 'Team squads'}`}
        </h3>
        <p>
          {studio.tournament.registrationMode !== 'ADMIN_ONLY'
            ? 'Open registration and share the invite link on WhatsApp — players join with one tap.'
            : studio.tournament.mode === 'DUO'
              ? 'Use Import pairs, Player wheel, Club wheel, or Manual below.'
              : 'Use Import teams or Add teams below to set up your squads.'}
        </p>
        <div className={styles.inlineActions}>
          {studio.tournament.registrationMode !== 'ADMIN_ONLY' && studio.tournament.status === 'DRAFT' && studio.editable && (
            <button type="button" className={styles.goldButton} disabled={busy} onClick={() => void openRegistration()}>
              Open registration
            </button>
          )}
          {studio.tournament.registrationMode !== 'ADMIN_ONLY' && (
            <button type="button" className={styles.subButton} onClick={() => void copyInviteLink()}>
              {copiedLink ? 'Link copied!' : 'Copy invite link'}
            </button>
          )}
          <Link className={styles.subButton} href={registrationHref}>
            Registrations{studio.entries.some(entry => entry.status === 'PENDING') ? ' · pending' : ''}
          </Link>
        </div>
      </section>
    )}
    <DrawStudio key={studio.tournament.id} studio={studio} endpoint={endpoint} storageKey={key + ':draw'} reload={reload} />
    <div className={styles.footerActions}>
      <button type="button" className={styles.subButton} onClick={() => move(0)}>Back</button>
      <button type="button" className={styles.goldButton} onClick={() => move(2)}>
        Next: Start <FcIcon name="chevronRight" />
      </button>
    </div>
  </>;
  else if (studio) panel = <StudioReview studio={studio} endpoint={endpoint} reload={reload} onBack={() => move(1)} />;

  return (
    <div className={styles.studio}>
      <div className={styles.studioHeader}>
        <Link href={cupHref}>← Cup Center</Link>
        <span role="status">{studio ? studio.tournament.status === 'ACTIVE' ? 'Live' : 'Private draft' : storageAvailable ? 'Autosaved' : 'Browser storage off'}</span>
        <h1>Create Tournament</h1>
        {settings.name && <p>{settings.name}</p>}
      </div>
      <ol className={styles.steps} aria-label="Tournament creation progress">
        {steps.map((label, index) => <li key={label} aria-current={index === step ? 'step' : undefined}>
          <button type="button" disabled={busy || index === step || (!id && index > step)} onClick={() => move(index)}>
            <span>{index + 1}</span>{label}
          </button>
        </li>)}
      </ol>
      <AdminTournamentGuide compact />
      <section className={styles.studioPanel}>
        <div className={styles.stepBody} key={step}>
          <h2 tabIndex={-1} ref={heading}>{stepTitle}</h2>
          {!studio && step === 0 && (
            <p className={styles.muted}>Private until you tap <strong>Start Tournament</strong> in Step 3.</p>
          )}
          {error && <p className={styles.error} role="alert">{error}</p>}
          {notice && <p className={styles.notice} role="status">{notice}</p>}
          {panel}
        </div>
      </section>
      {id && <details className={styles.formatList}>
        <summary>Advanced tournament controls</summary>
        <div className={styles.inlineActions}>
          <Link className={styles.subButton} href={existingWizard + '/setup'}>Full setup</Link>
          <Link className={styles.subButton} href={existingWizard + '/teams'}>Teams and registration</Link>
          <Link className={styles.subButton} href={existingWizard + '/groups'}>Group editor</Link>
          <Link className={styles.subButton} href={existingWizard + '/fixture-settings'}>Fixture settings</Link>
          <Link className={styles.subButton} href={existingWizard + '/qualification'}>Qualification</Link>
        </div>
      </details>}
    </div>
  );
}
