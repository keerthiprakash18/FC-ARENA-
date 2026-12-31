'use client';

import { useEffect, useState } from 'react';
import { authenticatedRequest } from '@/lib/auth-client';
import { FcDialog } from '@/components/fc/fc-dialog';
import { FcCrest } from '@/components/fc/fc-ui';

interface Team {
  entryLogoUrl?: string | null;
  members: Array<{
    id: string;
    fullName: string;
    inGameName?: string | null;
    playerCode?: string | null;
  }>;
}

function initials(value: string) {
  const parts = value.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'FC';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

export function FixtureTeamButton({ entry, name, fixtureId, side, stacked = false, reverse = false, size = 'sm' }: {
  entry: Team | null;
  name: string;
  fixtureId?: string;
  side?: 'HOME' | 'AWAY';
  stacked?: boolean;
  reverse?: boolean;
  size?: 'sm' | 'lg';
}) {
  const [open, setOpen] = useState(false);
  const [contacts, setContacts] = useState<Record<string, string | null>>({});
  const [checkingContacts, setCheckingContacts] = useState(false);
  const playerIds = entry?.members.map(player => player.id).join(',') ?? '';
  useEffect(() => {
    if (!open || !fixtureId || !playerIds) return;
    let active = true;
    setCheckingContacts(true);
    setContacts({});
    const ids = playerIds.split(',');
    void Promise.all(ids.map(async id => {
      try {
        const response = await authenticatedRequest<{ data: { available: boolean; url: string | null } }>(
          '/players/' + encodeURIComponent(id) + '/whatsapp?fixtureId=' + encodeURIComponent(fixtureId),
        );
        return [id, response.data.available ? response.data.url : null] as const;
      } catch {
        return [id, null] as const;
      }
    })).then(items => {
      if (active) setContacts(Object.fromEntries(items));
    }).finally(() => { if (active) setCheckingContacts(false); });
    return () => { active = false; };
  }, [open, fixtureId, playerIds]);

  const crest = <span aria-hidden="true"><FcCrest name={name} imageUrl={entry?.entryLogoUrl} size={size} /></span>;
  const sideLabel = side ? <span className="theme-neutral-block theme-text inline-flex w-fit items-center justify-center rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase leading-none tracking-[0.12em]">{side === 'HOME' ? 'Home' : 'Away'}</span> : null;
  const label = <span className={`min-w-0 ${stacked ? 'text-center' : reverse ? 'text-right' : 'text-left'}`}>
    {!stacked ? sideLabel : null}
    <span className={stacked ? 'block break-words text-base font-semibold' : `block truncate text-sm font-black ${side ? 'mt-1' : ''}`}>{name}</span>
  </span>;
  const content = stacked ? <>{sideLabel}{crest}{label}</> : !reverse ? <>{crest}{label}</> : <>{label}{crest}</>;
  const classes = `flex min-h-11 min-w-0 w-full gap-2 rounded-xl p-1 ${stacked ? 'flex-col items-center text-center' : reverse ? 'items-center justify-end text-right' : 'items-center text-left'}`;

  if (!entry) return <div className={classes}>{content}</div>;

  return <>
    <button type="button" aria-description={side ? `${side === 'HOME' ? 'Home' : 'Away'} team` : undefined} aria-haspopup="dialog"
      onClick={() => setOpen(true)}
      className={`${classes} transition hover:bg-[var(--theme-elevated)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500`}>
      {content}<span className="sr-only"> · View players representing {name}</span>
    </button>
    <FcDialog
      open={open}
      title={`${name} — Players`}
      description={entry.members.length ? 'Matchday squad representing this club.' : 'No player account is linked to this team yet. Ask the tournament admin to link the player.'}
      confirmLabel="Close"
      hideCancel
      onConfirm={() => setOpen(false)}
      onCancel={() => setOpen(false)}
    >
      <div className="mt-4 flex items-center gap-3 rounded-2xl border border-sky-500/30 bg-[var(--theme-elevated)] p-3.5 text-[var(--theme-text)] dark:border-[#38bdf8]/30 dark:bg-gradient-to-r dark:from-[#050c14] dark:via-[#081320] dark:to-[#0c1e33] dark:text-slate-100">
        <FcCrest name={name} imageUrl={entry?.entryLogoUrl} size="sm" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {side ? (
              <span className="rounded-full border border-sky-500/40 bg-sky-500/12 px-2 py-0.5 text-[9.5px] font-black uppercase tracking-wider text-sky-800 dark:border-[#38bdf8]/45 dark:bg-[#38bdf8]/15 dark:text-[#bae6fd]">
                {side}
              </span>
            ) : null}
            <span className="rounded-full border border-[var(--theme-border)] bg-[var(--theme-surface)] px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-wider text-[var(--theme-text-secondary)]">
              {entry.members.length} {entry.members.length === 1 ? 'Player' : 'Players'}
            </span>
          </div>
          <p className="mt-1 break-words text-xs font-semibold text-[var(--theme-text-secondary)]">Team / Club: {name}</p>
        </div>
      </div>

      {entry.members.length ? (
        <ul className="mt-3 max-h-[50vh] space-y-2.5 overflow-y-auto pr-0.5">
          {entry.members.map((member, index) => {
            const avatarLabel = member.inGameName || member.fullName || 'Player';
            const roleText = entry.members.length > 1 ? (index === 0 ? 'CAPTAIN' : `PLAYER ${index}`) : null;
            const whatsappUrl = contacts[member.id];
            return (
              <li
                key={member.id}
                className="flex flex-col gap-2.5 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-surface)] px-3.5 py-3 text-[var(--theme-text)] shadow-sm dark:border-[#38bdf8]/20 dark:bg-[#081320]"
              >
                <div className="flex items-start gap-3">
                  <span
                    aria-hidden="true"
                    className={`grid h-10 w-10 shrink-0 place-items-center rounded-full border text-xs font-black tracking-wide ${
                      index === 0 && entry.members.length > 1
                        ? 'border-sky-500/50 bg-sky-500/12 text-sky-800 dark:border-[#7dd3fc]/60 dark:bg-[#38bdf8]/18 dark:text-[#bae6fd]'
                        : 'border-[var(--theme-border)] bg-[var(--theme-elevated)] text-[var(--theme-text)]'
                    }`}
                  >
                    {initials(avatarLabel)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {roleText ? (
                        <span className={`rounded-md border px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider ${
                          index === 0
                            ? 'border-sky-500/40 bg-sky-500/12 text-sky-800 dark:border-[#38bdf8]/45 dark:bg-[#38bdf8]/18 dark:text-[#bae6fd]'
                            : 'border-[var(--theme-border)] bg-[var(--theme-elevated)] text-[var(--theme-text-secondary)]'
                        }`}>
                          {roleText}
                        </span>
                      ) : null}
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--theme-text-secondary)]">Account name</span>
                    </div>
                    <p className="mt-1 break-words text-sm font-extrabold text-[var(--theme-text)]">{member.fullName || 'Not added'}</p>
                    <p className="mt-0.5 break-words text-xs font-medium text-sky-700 dark:text-[#bae6fd]">In-game name: {member.inGameName || 'Not added'}</p>
                    {member.playerCode ? (
                      <p className="mt-0.5 break-all font-mono text-[10.5px] text-[var(--theme-text-secondary)]">Player ID: {member.playerCode}</p>
                    ) : null}
                  </div>
                </div>
                {fixtureId ? (
                  whatsappUrl ? (
                    <a
                      href={whatsappUrl + '?text=' + encodeURIComponent('Hi! I am your FC ARENA opponent. Can we coordinate our match?')}
                      className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-600/40 bg-emerald-500/12 px-3 py-2 text-xs font-extrabold text-emerald-800 transition hover:bg-emerald-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500 dark:border-emerald-400/50 dark:bg-emerald-600/25 dark:text-emerald-200 dark:hover:bg-emerald-600/35"
                      aria-label={'Open WhatsApp chat with ' + avatarLabel}
                      rel="noreferrer"
                    >
                      <span aria-hidden="true">↗</span> Chat on WhatsApp
                    </a>
                  ) : (
                    <p className="rounded-lg border border-[var(--theme-border)] bg-[var(--theme-elevated)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--theme-text-secondary)]" role="status">
                      {checkingContacts ? 'Checking WhatsApp availability…' : 'WhatsApp contact not shared with you'}
                    </p>
                  )
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </FcDialog>
  </>;
}
