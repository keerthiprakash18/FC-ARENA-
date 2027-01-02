'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { PremiumHero } from '@/components/fc/premium-ui';
import { FcCrest, FcStatusBadge } from '@/components/fc/fc-ui';
import { FcIcon } from '@/components/fc/fc-icons';
import { apiRequest } from '@/lib/api';

interface Fixture {
  id: string; fixtureCode: string; roundName: string; status: string;
  scheduledAt: string | null; home: string; away: string;
  result: { homeScore: number; awayScore: number } | null;
}
interface Tournament {
  tournament: { id: string; code: string; name: string; visibility?: string;
    league: {name:string}; status: string; logoUrl:string|null };
  fixtures: Fixture[];
}
export default function PublicMatchdayPage() {
  const { code } = useParams<{code:string}>();
  const [data,setData]=useState<Tournament|null>(null);
  const [error,setError]=useState('');
  const [lastRefresh,setLastRefresh]=useState<number|null>(null);
  const [offline,setOffline]=useState(false);
  const manualAbortRef = useRef<AbortController | null>(null);
  const refresh=useCallback(async (signal?: AbortSignal)=>{
    const controller = signal ? null : new AbortController();
    if (controller) {
      manualAbortRef.current?.abort();
      manualAbortRef.current = controller;
    }
    const activeSignal = signal ?? controller?.signal;
    try {
      const response=await apiRequest<{data:Tournament}>('/public/tournaments/'+encodeURIComponent(code),{signal:activeSignal});
      if(activeSignal?.aborted)return;
      setData(response.data);setError('');setLastRefresh(Date.now());
    }catch(err){
      if(activeSignal?.aborted)return;
      setError(err instanceof Error?err.message:'Unable to load public matchday.');
    } finally {
      if (controller && manualAbortRef.current === controller) manualAbortRef.current = null;
    }
  },[code]);
  useEffect(()=>{
    const c=new AbortController();
    const check=()=>{setOffline(!navigator.onLine);if(navigator.onLine && document.visibilityState==='visible')void refresh(c.signal);};
    check();
    const timer=window.setInterval(check,20_000);
    window.addEventListener('focus',check);
    window.addEventListener('online',check);
    window.addEventListener('offline',check);
    document.addEventListener('visibilitychange',check);
    return ()=>{c.abort();manualAbortRef.current?.abort();window.clearInterval(timer);window.removeEventListener('focus',check);
      window.removeEventListener('online',check);window.removeEventListener('offline',check);
      document.removeEventListener('visibilitychange',check);};
  },[refresh]);
  const live=useMemo(()=>data?.fixtures.filter(f=>f.status==='LIVE' && !f.result)??[],[data]);
  const parseTime = (value: string | null, fallback: number) => {
    if (!value) return fallback;
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : fallback;
  };
  const upcoming=useMemo(()=>data?.fixtures.filter(f=>!f.result && f.status!=='CANCELLED' && f.status!=='LIVE')
    .slice().sort((a,b)=>parseTime(a.scheduledAt, Number.POSITIVE_INFINITY)-parseTime(b.scheduledAt, Number.POSITIVE_INFINITY)).slice(0,20)??[],[data]);
  const results=useMemo(()=>data?.fixtures.filter(f=>f.result).slice().sort((a,b)=>
    parseTime(b.scheduledAt, Number.NEGATIVE_INFINITY)-parseTime(a.scheduledAt, Number.NEGATIVE_INFINITY)).slice(0,20)??[],[data]);
  return <main className="fc-public-page min-h-screen bg-[var(--theme-background)] text-[var(--theme-text)]">
    <header className="border-b border-[var(--theme-border)] bg-[var(--theme-surface)]">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4">
        <Link className="font-black text-lg" href="/">FC ARENA <span className="text-[var(--theme-primary)]">/ MATCHDAY</span></Link>
        <nav className="flex flex-wrap items-center gap-3 text-sm font-semibold">
          <Link href={`/public/tournaments/${encodeURIComponent(code)}`} className="theme-secondary-button inline-flex min-h-11 items-center rounded-xl border px-3">{"Full Tournament"}</Link>
          <Link href="/login" className="theme-primary-button inline-flex min-h-11 items-center rounded-xl px-3">Play FC ARENA</Link>
        </nav>
      </div>
    </header>
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
      {data ? <PremiumHero eyebrow={data.tournament.league.name} title={data.tournament.name}
        description={"Public fixture schedule and verified scores. Live status does not imply real-time goals."}
        crest={data.tournament.name}
        imageUrl={data.tournament.logoUrl} /> : <h1 className="text-2xl font-bold">FC ARENA {"Spectator Match Center"}</h1>}
      <aside aria-label="Scoreboard refresh status" className="theme-panel flex flex-wrap items-center justify-between gap-3 rounded-2xl border p-4">
        <p className="theme-secondary-text text-sm" role="status">{offline ? "Offline — last loaded scoreboard" :
          error ? "Connection issue — showing previous results" : "Public verified matchday data"}
          {lastRefresh ? ' · Checked '+new Date(lastRefresh).toLocaleTimeString() : ''}</p>
        <button type="button" onClick={()=>void refresh()} className="theme-secondary-button min-h-11 rounded-xl border px-4 text-sm font-semibold">{"Refresh"}</button>
      </aside>
      {error && !data ? <section role="alert" className="theme-panel rounded-2xl border p-5">
        <h2 className="text-lg font-bold">{"Match center unavailable"}</h2>
        <p className="theme-secondary-text mt-2 text-sm">{error}</p>
        <p className="mt-2 text-sm">{"Only explicitly public tournaments can be viewed without a player account."}</p>
      </section> : null}
      {data ? <>
        <section aria-label="Live fixture status" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-xl font-black">
              <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
                {live.length ? <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-75" /> : null}
                <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${live.length ? 'bg-red-500' : 'bg-[var(--theme-text-muted)]'}`} />
              </span>
              <span>{"Live Fixtures"}</span>
            </h2>
            <FcStatusBadge label={live.length ? live.length+' active' : 'None active'} />
          </div>
          {live.length ? <div className="grid gap-3 sm:grid-cols-2">{live.map(f=><article key={f.id} className="overflow-hidden rounded-2xl border border-[#38bdf8]/30 bg-[#050c14] p-4 text-[#f1f5f9] shadow-lg">
            <div className="flex items-center justify-between gap-2"><span className="text-xs font-medium text-[#94a3b8]">{f.roundName}</span><span className="inline-flex items-center gap-1.5 rounded-full border border-red-400/40 bg-red-500/15 px-2.5 py-0.5 text-[11px] font-bold text-[#FCA5A5]"><span className="h-1.5 w-1.5 rounded-full bg-red-400" aria-hidden="true" />LIVE</span></div>
            <div className="mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-3 text-center">
              <div className="flex flex-col items-center gap-2"><FcCrest name={f.home} size="sm" /><strong className="break-words text-sm text-[#f1f5f9]">{f.home}</strong></div>
              <span className="rounded-xl border border-[#38bdf8]/30 bg-[#081320] px-3 py-1.5 text-sm font-black tracking-widest text-[#7dd3fc]">VS</span>
              <div className="flex flex-col items-center gap-2"><FcCrest name={f.away} size="sm" /><strong className="break-words text-sm text-[#f1f5f9]">{f.away}</strong></div>
            </div>
            <p className="mt-4 text-center text-xs text-[#94a3b8]">{"Awaiting verified result. Scores are not published until approval."}</p>
          </article>)}</div> : <p className="theme-secondary-text text-sm">{"No live fixtures"}</p>}
        </section>
        <section aria-label="Upcoming match schedule" className="space-y-3">
          <h2 className="flex items-center gap-2 text-xl font-black">
            <FcIcon name="calendar" size={19} className="text-[var(--theme-primary)]" />
            <span>{"Upcoming"}</span>
          </h2>
          {upcoming.length ? <div className="grid gap-3 sm:grid-cols-2">
            {upcoming.map(f=><article key={f.id} className="theme-panel rounded-2xl border p-4">
              <div className="theme-secondary-text flex items-center justify-between gap-3 text-xs"><span>{f.roundName}</span><span>{f.scheduledAt?new Date(f.scheduledAt).toLocaleString():"Kickoff pending"}</span></div>
              <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-3 font-bold">
                <div className="flex min-w-0 items-center gap-2"><FcCrest name={f.home} size="sm" /><span className="break-words">{f.home}</span></div>
                <span className="text-xs font-black tracking-wider text-[var(--theme-primary)]">VS</span>
                <div className="flex min-w-0 items-center justify-end gap-2"><span className="break-words text-right">{f.away}</span><FcCrest name={f.away} size="sm" /></div>
              </div>
            </article>)}
          </div> : <p className="theme-secondary-text text-sm">{"No upcoming fixtures"}</p>}
        </section>
        <section aria-label="Verified match results" className="space-y-3">
          <h2 className="flex items-center gap-2 text-xl font-black">
            <FcIcon name="trophy" size={19} className="text-[var(--theme-primary)]" />
            <span>{"Verified Results"}</span>
          </h2>
          {results.length ? <div className="grid gap-3 sm:grid-cols-2">
            {results.map(f=><article key={f.id} className="overflow-hidden rounded-2xl border border-[#38bdf8]/25 bg-[#081320] p-4 text-[#f1f5f9]">
              <p className="text-xs font-medium text-[#94a3b8]">{f.roundName} · {"Verified score"}</p>
              <div className="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
                <div className="flex min-w-0 items-center gap-2"><FcCrest name={f.home} size="sm" /><strong className="break-words text-sm text-[#f1f5f9]">{f.home}</strong></div>
                <span className="rounded-xl border border-[#38bdf8]/35 bg-[#050c14] px-3 py-1.5 text-lg font-black tabular-nums text-[#bae6fd]">
                  {f.result!.homeScore} – {f.result!.awayScore}</span>
                <div className="flex min-w-0 items-center justify-end gap-2"><strong className="break-words text-right text-sm text-[#f1f5f9]">{f.away}</strong><FcCrest name={f.away} size="sm" /></div>
              </div>
            </article>)}
          </div> : <p className="theme-secondary-text text-sm">{"No verified results"}</p>}
        </section>
      </> : null}
    </div>
  </main>;
}
