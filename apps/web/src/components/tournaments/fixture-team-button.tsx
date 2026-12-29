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

  const anyPrivate = Boolean(fixtureId && !checkingContacts && entry.members.some(m => !contacts[m.id]));

  return <>
    <button type="button" aria-description={side ? `${side === 'HOME' ? 'Home' : 'Away'} team` : undefined} aria-haspopup="dialog"
      onClick={() => setOpen(true)}
      className={`${classes} transition hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400`}>
      {content}<span className="sr-only"> · View players representing {name}</span>
    </button>
    <FcDialog
      open={open}
      title={`${name}`}
      description={entry.members.length ? 'Matchday squad representing this club.' : 'No player account is linked to this team yet. Ask the tournament admin to link the player.'}
      confirmLabel="Close"
      hideCancel
      onConfirm={() => setOpen(false)}
      onCancel={() => setOpen(false)}
    >
      <div className="mt-4 flex items-center gap-3 rounded-2xl border border-sky-400/30 bg-gradient-to-r from-[#0b1930] via-[#102448] to-[#0a1428] p-3.5 text-slate-100">
        <FcCrest name={name} imageUrl={entry?.entryLogoUrl} size="sm" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {side ? (
              <span className="rounded-full border border-sky-400/45 bg-sky-500/20 px-2 py-0.5 text-[9.5px] font-black uppercase tracking-wider text-sky-200">
                {side}
              </span>
            ) : null}
            <span className="rounded-full border border-white/15 bg-white/10 px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-wider text-slate-200">
              {entry.members.length} {entry.members.length === 1 ? 'Player' : 'Players'}
            </span>
          </div>
          <p className="mt-1 truncate text-sm font-black text-white">{name}</p>
        </div>
      </div>

      {entry.members.length ? (
        <ul className="mt-3 max-h-[50vh] space-y-2.5 overflow-y-auto pr-0.5">
          {entry.members.map((member, index) => {
            const primaryName = member.inGameName || member.fullName || 'Player';
            const secondaryName = member.inGameName && member.fullName && member.inGameName.toLowerCase() !== member.fullName.toLowerCase()
              ? member.fullName
              : null;
            const roleText = entry.members.length > 1 ? (index === 0 ? 'CAPTAIN' : `PLAYER ${index}`) : null;
            const whatsappUrl = contacts[member.id];
            return (
              <li
                key={member.id}
                className="flex items-center gap-3 rounded-2xl border border-slate-700/60 bg-gradient-to-br from-[#0e1b33] to-[#091222] px-3.5 py-3 text-slate-100"
              >
                <span
                  aria-hidden="true"
                  className={`grid h-10 w-10 shrink-0 place-items-center rounded-full border text-xs font-black tracking-wide ${
                    index === 0 && entry.members.length > 1
                      ? 'border-sky-300/65 bg-sky-500/20 text-sky-100'
                      : 'border-slate-500/45 bg-slate-800/80 text-slate-200'
                  }`}
                >
                  {initials(primaryName)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {roleText ? (
                      <span className={`rounded-md px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wider ${
                        index === 0
                          ? 'bg-blue-600/35 text-blue-200 border border-blue-400/45'
                          : 'bg-slate-700/55 text-slate-300 border border-slate-500/35'
                      }`}>
                        {roleText}
                      </span>
                    ) : null}
                    {member.playerCode ? (
                      <span className="font-mono text-[10px] font-semibold text-slate-400">{member.playerCode}</span>
                    ) : null}
                  </div>
                  <p className="mt-1 truncate text-sm font-extrabold text-white">{primaryName}</p>
                  {secondaryName ? (
                    <p className="truncate text-[11px] text-slate-400">{secondaryName}</p>
                  ) : null}
                </div>
                {fixtureId ? (
                  whatsappUrl ? (
                    <a
                      href={whatsappUrl + '?text=' + encodeURIComponent('Hi! I am your FC ARENA opponent. Can we coordinate our match?')}
                      className="inline-flex min-h-10 shrink-0 items-center justify-center gap-1 rounded-xl border border-emerald-400/55 bg-emerald-600/25 px-3 py-1.5 text-xs font-extrabold text-emerald-200 transition hover:bg-emerald-600/35 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
                      aria-label={'Open WhatsApp chat with ' + primaryName}
                      rel="noreferrer"
                    >
                      <span aria-hidden="true">↗</span> WhatsApp
                    </a>
                  ) : (
                    <span className="shrink-0 rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[10px] font-semibold text-slate-400">
                      {checkingContacts ? '…' : 'Private'}
                    </span>
                  )
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {anyPrivate ? (
        <p className="theme-secondary-text mt-3 text-[11px]" role="status">
          Players marked Private have not shared their WhatsApp number.
        </p>
      ) : null}
    </FcDialog>
  </>;
}
