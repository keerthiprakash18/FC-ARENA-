'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { SecondaryFeaturePage } from '@/components/fc/secondary-feature-page';
import { FcFilterBar, FcShowMoreBar } from '@/components/fc/fc-filter-bar';
import { FcCrest, FcEmptyState, FcNotice, FcPanel } from '@/components/fc/fc-ui';
import { FcReveal } from '@/components/fc/fc-motion';
import { authenticatedRequest } from '@/lib/auth-client';
import { copyToClipboard } from '@/lib/clipboard';

interface Club {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  logoUrl: string | null;
  ownerUserId: string;
  myClub: boolean;
  _count: { members: number; entries: number };
}

export default function ClubsPage() {
  const [clubs, setClubs] = useState<Club[]>([]);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [invite, setInvite] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [scope, setScope] = useState<'ALL' | 'MINE'>('ALL');
  const [sortBy, setSortBy] = useState<'MEMBERS' | 'ENTRIES' | 'NAME'>('MEMBERS');
  const [limit, setLimit] = useState(18);

  const visibleClubs = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = clubs.filter((club) => {
      if (scope === 'MINE' && !club.myClub) return false;
      if (!q) return true;
      return [club.name, club.slug, club.description].some((val) => val?.toLowerCase().includes(q));
    });
    return [...list].sort((a, b) => {
      if (sortBy === 'NAME') return a.name.localeCompare(b.name);
      if (sortBy === 'ENTRIES') return b._count.entries - a._count.entries || b._count.members - a._count.members;
      return b._count.members - a._count.members || b._count.entries - a._count.entries;
    });
  }, [clubs, search, scope, sortBy]);

  const load = useCallback(async () => {
    try {
      const response = await authenticatedRequest<{ data: { clubs: Club[] } }>('/clubs');
      setClubs(response.data.clubs);
      setError('');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to load clubs.');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function create(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(''); setNotice(''); setInvite('');
    try {
      const response = await authenticatedRequest<{ data: { club: Club; inviteCode: string } }>('/clubs', {
        method: 'POST', body: JSON.stringify({ name: name.trim(), description: description.trim() }),
      });
      setInvite(response.data.inviteCode);
      setNotice("Club created. Share your invitation privately with trusted teammates.");
      setName(''); setDescription('');
      await load();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to create club.');
    } finally { setBusy(false); }
  }

  async function join(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await authenticatedRequest('/clubs/join', { method: 'POST',
        body: JSON.stringify({ inviteCode: joinCode.trim() }) });
      setJoinCode(''); setNotice("Joined club successfully.");
      await load();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Unable to join this club.');
    } finally { setBusy(false); }
  }

  return <SecondaryFeaturePage title={"FC ARENA Clubs"} eyebrow="Permanent club identity"
    subtitle={"Create a permanent club and link approved DUO / TEAM entries. Historical results are never inferred from a matching name."}
    backHref="/community/teams" backLabel="Tournament Teams">
    {error ? <FcNotice tone="error">{error}</FcNotice> : null}
    {notice ? <FcNotice tone="success">{notice}</FcNotice> : null}
    {invite ? <section aria-label="One-time private club invitation" className="rounded-2xl border border-[var(--theme-primary)] bg-[var(--theme-primary-soft)] p-4">
      <h2 className="text-base font-bold">{"This invitation code is shown only once."}</h2>
      <p className="mt-1 text-sm">{"Copy it now or regenerate a new one from the club profile."}</p>
      <code className="mt-3 block select-all break-all rounded-lg border border-[var(--theme-border)] bg-[var(--theme-surface)] p-3 font-mono text-base">{invite}</code>
      <button type="button" className="theme-secondary-button mt-3 min-h-11 rounded-xl px-4" onClick={() => { void copyToClipboard(invite).then(ok => { if (ok) { setError(''); setNotice('Invitation code copied.'); } else { setError('Unable to copy automatically. Please copy the code manually.'); } }); }}>{"Copy invitation code"}</button>
    </section> : null}
    <div className="grid gap-4 xl:grid-cols-2">
      <FcPanel className="p-5">
        <h2 className="text-xl font-bold">{"Create Club"}</h2>
        <p className="theme-secondary-text mt-1 text-sm">{"Lead your team. Members join by invitation."}</p>
        <form className="mt-4 grid gap-3" onSubmit={event => void create(event)}>
          <label className="grid gap-1 text-sm font-semibold">{"Club name"}
            <input required minLength={3} maxLength={80} value={name} onChange={e => setName(e.target.value)}
              className="theme-input min-h-11 rounded-xl border px-3" placeholder="e.g. Chennai Phantoms FC" />
          </label>
          <label className="grid gap-1 text-sm font-semibold">{"Description (optional)"}
            <textarea maxLength={400} value={description} onChange={e => setDescription(e.target.value)}
              className="theme-input min-h-24 rounded-xl border p-3" placeholder={"What is your club about?"} />
          </label>
          <button disabled={busy} className="theme-primary-button min-h-11 rounded-xl px-4 font-bold disabled:opacity-50">{"Create Club"}</button>
        </form>
      </FcPanel>
      <FcPanel className="p-5">
        <h2 className="text-xl font-bold">{"Join Club"}</h2>
        <p className="theme-secondary-text mt-1 text-sm">{"Ask your captain for the private 24-character invitation code."}</p>
        <form className="mt-4 grid gap-3" onSubmit={event => void join(event)}>
          <label className="grid gap-1 text-sm font-semibold">{"Invitation code"}
            <input value={joinCode} required minLength={24} maxLength={24} onChange={e => setJoinCode(e.target.value)}
              autoCapitalize="off" autoComplete="off" spellCheck={false}
              className="theme-input min-h-11 rounded-xl border px-3 font-mono" placeholder="24-character private code" />
          </label>
          <button disabled={busy} className="theme-secondary-button min-h-11 rounded-xl border px-4 font-bold disabled:opacity-50">{"Join Club"}</button>
        </form>
      </FcPanel>
    </div>
    <section aria-label="Arena clubs" className="space-y-3">
      <h2 className="text-lg font-bold">{"Permanent Clubs"}</h2>
      {clubs.length > 0 ? (
        <FcFilterBar
          search={{
            value: search,
            onChange: (value) => { setSearch(value); setLimit(18); },
            placeholder: 'Search club name or slug...',
            ariaLabel: 'Search clubs',
          }}
          sort={{
            label: 'Sort',
            value: sortBy,
            onChange: (value) => setSortBy(value as 'MEMBERS' | 'ENTRIES' | 'NAME'),
            options: [
              { value: 'MEMBERS', label: 'Most members' },
              { value: 'ENTRIES', label: 'Most entries' },
              { value: 'NAME', label: 'Name (A-Z)' },
            ],
          }}
          chips={{
            ariaLabel: 'Filter clubs by membership',
            value: scope,
            onChange: (value) => { setScope(value as 'ALL' | 'MINE'); setLimit(18); },
            items: [
              { value: 'ALL', label: 'All clubs', count: clubs.length },
              { value: 'MINE', label: 'My clubs', count: clubs.filter((club) => club.myClub).length },
            ],
          }}
          hasActiveFilters={Boolean(search.trim()) || scope !== 'ALL' || sortBy !== 'MEMBERS'}
          onReset={() => { setSearch(''); setScope('ALL'); setSortBy('MEMBERS'); setLimit(18); }}
          resultSummary={`${visibleClubs.length} of ${clubs.length} clubs`}
        />
      ) : null}
      {loading ? <p role="status" className="theme-muted">{"Loading clubs…"}</p> :
        !clubs.length ? <FcEmptyState title={"No clubs yet"} description={"Create the first permanent FC ARENA club."} /> :
        !visibleClubs.length ? <FcEmptyState title={"No matching clubs"} description={"Try another club name or switch back to All clubs."} /> :
        <>
          <FcReveal className="grid gap-3 md:grid-cols-2 xl:grid-cols-3" y={8}>
            {visibleClubs.slice(0, limit).map(club => <Link key={club.id} href={`/clubs/${club.slug}`}
              className="theme-panel flex min-h-28 items-start gap-3 rounded-2xl border p-3.5 transition hover:border-[var(--theme-primary)]">
              <FcCrest name={club.name} imageUrl={club.logoUrl} />
              <span className="min-w-0 flex-1">
                <strong className="block break-words text-base">{club.name}</strong>
                <span className="theme-secondary-text mt-1 block text-xs">{club._count.members} {"members"} · {club._count.entries} {"linked entries"}</span>
                <span className="theme-secondary-text mt-1.5 block line-clamp-2 text-xs">{club.description || 'Competitive FC ARENA club'}</span>
                {club.myClub ? <span className="mt-2 inline-block rounded-full bg-[var(--theme-primary-soft)] px-2 py-0.5 text-xs font-semibold">{"Your club"}</span> : null}
              </span>
            </Link>)}
          </FcReveal>
          <FcShowMoreBar
            shownCount={Math.min(limit, visibleClubs.length)}
            totalCount={visibleClubs.length}
            step={18}
            noun="clubs"
            onShowMore={() => setLimit((prev) => prev + 18)}
            onShowAll={() => setLimit(visibleClubs.length)}
          />
        </>}
    </section>
  </SecondaryFeaturePage>;
}
