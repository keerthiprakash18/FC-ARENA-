"use client";
import { useRouteLeague } from '@/lib/active-league';
import { useAppRefresh } from '@/lib/app-refresh';

/* eslint-disable react-hooks/exhaustive-deps -- Data-loading effects are intentionally keyed by resource identifiers; loader callback identity must not retrigger network work. */

import { TournamentFormatGuide } from '@/components/tournaments/tournament-format-guide';
import { MatchTimeCoordination } from '@/components/matches/match-time-coordination';
import { compressScreenshotForOcr } from '@/lib/compress-image';
import { MatchRoomChat } from '@/components/matches/match-room-chat';
import { MatchPredictionCard } from '@/components/matches/match-prediction-card';
import { DuoAggregateInputs, readDuoAggregateForm, type DuoGame } from '@/components/matches/duo-aggregate-inputs';
import { DuoResultPanel, type DuoProgressContext } from '@/components/matches/duo-result-panel';
import type { TournamentFormatDescription } from '@/lib/tournament-format-guide';
import { useResultDraft } from "@/lib/result-draft";
import { ApiError } from "@/lib/api";
import { confirmAction, promptAction } from "@/components/fc/confirmation-provider";
import { FcCrest, FcEmptyState, FcErrorState, FcLoadingScreen, FcNotice } from "@/components/fc/fc-ui";
import { PremiumPitch } from "@/components/fc/premium-ui";
import dynamic from "next/dynamic";
import { ShareCard } from "@/components/fc/share-card";
import { FcScoreFlip } from "@/components/fc/fc-motion";

const ShareCardModal = dynamic(
  () => import("@/components/share/share-card-modal").then((mod) => mod.ShareCardModal),
  { ssr: false },
);
import { MatchReminder } from "@/components/fc/match-reminder";
import { formatFixtureDateLong } from "@/lib/matchday-dates";
import { PenaltyInputs, readPenaltyScores } from "@/components/matches/penalty-inputs";
import { StandingAdjustmentsPanel } from "@/components/tournaments/standing-adjustments-panel";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";

import { AppShell } from "@/components/app/app-shell";

import {
  authenticatedRequest,
  authenticatedUpload,
  type CurrentUser,
  type RealtimeConnectionState,
  getCurrentUser,
  subscribeAuthenticatedEvents,
} from "@/lib/auth-client";

interface MatchEntry {
  id: string;
  entryName: string | null;
  logoUrl?: string | null;

  members: Array<{
    id: string;
    fullName: string;
    playerCode: string | null;
    inGameName: string | null;
    profileImageUrl?: string | null;
  }>;
}

interface MatchCenter {
  id: string;
  matchCode: string | null;
  status: string;
  isLeagueAdmin: boolean;
  isParticipant: boolean;
  participantSide: "HOME" | "AWAY" | null;
  returnLeg?: {
    canUpload: boolean;
    firstLegMatchId: string | null;
    firstLegFixtureCode: string | null;
    firstLegScore: { homeScore: number; awayScore: number } | null;
    message: string | null;
  } | null;

  readiness: {
    homeReadyAt: string | null;
    awayReadyAt: string | null;
    homeReady: boolean;
    awayReady: boolean;
    bothReady: boolean;
  };

  schedule: {
    scheduledAt: string | null;
    estimatedDeadlineAt: string | null;
    matchDurationMinutes: number;
  };

  tournament: {
    id: string;
    name: string;
    mode: string;
    duoAggregateEnabled: boolean;
    duoGamesPerFixture?: number;
    format: string;
    competitionFormat?: string;
    formatGuide?: TournamentFormatDescription | null;
  };

  league: {
    id: string;
    name: string;
    code: string;
  };

  fixture: {
    id: string;
    fixtureCode: string;
    roundName: string;
    roundNumber: number;
    matchday: number | null;
    scheduledAt: string | null;
    venue: string | null;
    status: string;

    home: MatchEntry | null;
    away: MatchEntry | null;

    homeSource: string | null;
    awaySource: string | null;
  };
}

interface ResultSubmission {
  id: string;
  homeScore: number;
  awayScore: number;
  duoGames?: DuoGame[] | null;
  homePenaltyScore?: number | null;
  awayPenaltyScore?: number | null;
  status: string;
  source?: string;
  rejectionReason: string | null;
  createdAt: string;

  submittedBy: {
    id: string;
    fullName: string;

    player: {
      playerCode: string;

      identity: {
        inGameName: string;
      } | null;
    } | null;
  };

  reviewedBy: {
    id: string;
    fullName: string;
  } | null;
}

interface MatchedOcrUser {
  id: string;
  fullName: string;

  player: {
    playerCode: string;

    identity: {
      inGameName: string;
    } | null;
  } | null;
}

interface OcrExtraction {
  id: string;
  status: "QUEUED" | "PROCESSING" | "COMPLETED" | "FAILED";

  mimeType: string;
  fileSize: number;
  width: number | null;
  height: number | null;

  rawText: string | null;
  ocrConfidence: number | null;

  detectedHomeName: string | null;

  detectedAwayName: string | null;

  detectedHomeScore: number | null;

  detectedAwayScore: number | null;

  homeNameConfidence: number | null;

  awayNameConfidence: number | null;

  scoreConfidence: number | null;

  failureReason: string | null;

  processedAt: string | null;

  createdAt: string;

  homeMatchedUser: MatchedOcrUser | null;

  awayMatchedUser: MatchedOcrUser | null;

  resultSubmission: {
    id: string;
    status: string;
  } | null;
}

interface OfficialMatchScore {
  rawHomeScore: number;
  rawAwayScore: number;
  homeScore: number;
  awayScore: number;
  homeGoalsDelta: number;
  awayGoalsDelta: number;
  homePointsDelta: number;
  awayPointsDelta: number;
  hasGoalAdjustment: boolean;
  hasPointsAdjustment: boolean;
  hasAdjustment: boolean;
  adjustmentCount: number;
  labels: string[];
}

function entryName(entry: MatchEntry | null, source: string | null) {
  if (entry?.entryName) {
    return entry.entryName;
  }

  if (entry) {
    return entry.members
      .map((member) => member.inGameName || member.fullName)
      .join(" + ");
  }

  if (source) {
    return `Winner of ${source}`;
  }

  return "TBD";
}

function duoMemberName(entry: MatchEntry | null, userId: string) {
  const member = entry?.members.find(item => item.id === userId);
  return member?.inGameName || member?.fullName || 'Player';
}

function supportsPenaltyScores(match: MatchCenter) {
  return match.tournament.competitionFormat === 'UCL_CUP' && match.fixture.roundName.startsWith('UCL ') && match.fixture.matchday !== 1;
}

function percentage(confidence: number | null) {
  if (confidence === null) {
    return "—";
  }

  return `${Math.round(confidence * 100)}%`;
}

function confidenceLabel(confidence: number | null) {
  if (confidence === null) {
    return "Unknown";
  }

  if (confidence >= 0.85) {
    return "High Confidence";
  }

  if (confidence >= 0.5) {
    return "Needs Review";
  }

  return "Manual Check Required";
}

function confidenceClass(confidence: number | null) {
  if (confidence === null) {
    return "border-[var(--theme-border)] bg-[var(--theme-elevated)] text-[var(--theme-text-secondary)]";
  }

  if (confidence >= 0.85) {
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  }

  if (confidence >= 0.5) {
    return "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-[#7dd3fc]";
  }

  return "border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300";
}

function realtimeBadgeClass(state: RealtimeConnectionState) {
  if (state === "connected") {
    return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  }

  if (state === "reconnecting" || state === "connecting") {
    return "border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-[#7dd3fc]";
  }

  return "border-[var(--theme-border)] bg-[var(--theme-elevated)] text-[var(--theme-text-secondary)]";
}

function MatchScheduleLabel({ schedule, status }: { schedule: MatchCenter['schedule']; status: string }) {
  if (status === 'COMPLETED') return <>Match completed</>;
  if (status === 'CANCELLED') return <>Match cancelled</>;
  if (!schedule.scheduledAt) return <>Schedule pending</>;
  const date = new Date(schedule.scheduledAt);
  if (Number.isNaN(date.getTime())) return <>Schedule pending</>;
  const now = new Date();
  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (isSameDay) return <>Today&apos;s match</>;
  return <>{formatFixtureDateLong(schedule.scheduledAt) ?? 'Schedule pending'}</>;
}

export default function MatchRoomPage() {
  const params = useParams<{ matchId: string }>();
  return <MatchRoom key={params.matchId} />;
}

function MatchRoom() {
  const params = useParams<{
    matchId: string;
  }>();

  const router = useRouter();

  const [user, setUser] = useState<CurrentUser | null>(null);

  const [match, setMatch] = useState<MatchCenter | null>(null);

  const [submissions, setSubmissions] = useState<ResultSubmission[]>([]);

  const [confirmedId, setConfirmedId] = useState<string | null>(null);
  const [officialScore, setOfficialScore] = useState<OfficialMatchScore | null>(null);
  const [duoContext, setDuoContext] = useState<DuoProgressContext | null>(null);

  const [isLeagueAdmin, setIsLeagueAdmin] = useState(false);

  const [latestOcr, setLatestOcr] = useState<OcrExtraction | null>(null);

  const [uploadProgress, setUploadProgress] = useState(0);

  const draft = useResultDraft(user && match ? `${user.id}:${match.id}` : '',
    match ? `${match.fixture.id}:${match.fixture.home?.id}:${match.fixture.away?.id}` : '');
  const ocrValues = draft.ocr.extractionId === latestOcr?.id ? draft.ocr : {
    homeScore: (latestOcr?.scoreConfidence ?? 0) >= 0.5 && latestOcr?.detectedHomeScore != null ? String(latestOcr.detectedHomeScore) : '',
    awayScore: (latestOcr?.scoreConfidence ?? 0) >= 0.5 && latestOcr?.detectedAwayScore != null ? String(latestOcr.detectedAwayScore) : '',
    homePenaltyScore: '', awayPenaltyScore: '',
  };
  const ocrHomeScore = ocrValues.homeScore, ocrAwayScore = ocrValues.awayScore;
  const setOcrHomeScore = (value: string) => latestOcr && draft.setOcr(latestOcr.id, { ...ocrValues, homeScore: value });
  const setOcrAwayScore = (value: string) => latestOcr && draft.setOcr(latestOcr.id, { ...ocrValues, awayScore: value });
  const hasDraft = Boolean(draft.file || Object.values(draft.manual).some(Boolean) || draft.ocr.extractionId);
  useEffect(() => {
    if (draft.ready && hasDraft && (confirmedId || submissions.some(item => item.status === 'PENDING_VERIFICATION' && item.submittedBy.id === user?.id))) draft.clear();
  }, [draft.ready, hasDraft, confirmedId, submissions, user?.id]);

  const [busy, setBusy] = useState(false);

  const [message, setMessage] = useState("");
  const [showSharePoster, setShowSharePoster] = useState(false);

  const [error, setError] = useState("");

  const [realtimeState, setRealtimeState] =
    useState<RealtimeConnectionState>("connecting");
  const [chatRefreshKey, setChatRefreshKey] = useState(0);

  const [retry, setRetry] = useState(0);
  const readEpoch = useRef({ match: 0, results: 0, ocr: 0 });

  useRouteLeague(user?.id, match?.id === params.matchId ? match.league.id : null);

  async function loadMatch(signal?: AbortSignal) {
    const epoch = ++readEpoch.current.match;
    const response = await authenticatedRequest<{
      success: true;

      data: {
        match: MatchCenter;
      };

      error: null;
    }>(`/matches/${params.matchId}`, signal ? { signal } : {});
    if (signal?.aborted || epoch !== readEpoch.current.match) return;
    setMatch(response.data.match);
  }

  async function loadResults(signal?: AbortSignal) {
    const epoch = ++readEpoch.current.results;
    const response = await authenticatedRequest<{
      success: true;

      data: {
        isLeagueAdmin: boolean;

        canVerifyResult: boolean;

        confirmedResultSubmissionId: string | null;

        officialScore?: OfficialMatchScore | null;

        submissions: ResultSubmission[];
        duoContext?: DuoProgressContext | null;
      };

      error: null;
    }>(`/matches/${params.matchId}/results`, signal ? { signal } : {});
    if (signal?.aborted || epoch !== readEpoch.current.results) return;
    setSubmissions(response.data.submissions);
    setDuoContext(response.data.duoContext ?? null);
    setOfficialScore(response.data.officialScore ?? null);

    setConfirmedId(response.data.confirmedResultSubmissionId);

    setIsLeagueAdmin(
      response.data.canVerifyResult,
    );
  }

  async function loadLatestOcr(signal?: AbortSignal) {
    const epoch = ++readEpoch.current.ocr;
    const response = await authenticatedRequest<{
      success: true;

      data: {
        extraction: OcrExtraction | null;
      };

      error: null;
    }>(`/matches/${params.matchId}/ocr/latest`, signal ? { signal } : {});
    if (signal?.aborted || epoch !== readEpoch.current.ocr) return;
    setLatestOcr(response.data.extraction);
  }

  async function refreshMatchCenter(signal?: AbortSignal) {
    await Promise.all([loadMatch(signal), loadResults(signal), loadLatestOcr(signal)]);
  }
  useAppRefresh(signal => refreshMatchCenter(signal), params.matchId);

  useEffect(() => {
    let active = true, loaded = false;
    const controller = new AbortController();
    async function load() {
      setError('');
      try {
        const [current] = await Promise.all([getCurrentUser({ signal: controller.signal }), refreshMatchCenter(controller.signal)]);
        if (active) { setUser(current); loaded = true; }
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError && err.status === 401) router.replace('/login');
        else setError(err instanceof ApiError ? err.message : 'Unable to load this Match Room. Please retry.');
      }
    }
    void load();
    const recover = () => { if (!loaded) setRetry(value => value + 1); };
    window.addEventListener('online', recover);
    return () => { active = false; controller.abort(); window.removeEventListener('online', recover); };
  }, [params.matchId, router, retry]);

  useEffect(() => {
    if (!user) {
      return;
    }

    let refreshTimer: number | null = null;
    let hasConnected = false;
    const started = Date.now();
    const refresh = () => {
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => {
        void refreshMatchCenter().catch(() => undefined);
        window.dispatchEvent(new Event('fc-arena:notifications-changed'));
      }, 120);
    };

    const stop = subscribeAuthenticatedEvents(
      `/matches/${params.matchId}/events`,
      (event) => {
        const payload = event.data as {
          type?: string;
        } | null;

        if (!payload?.type || payload.type === "connected") {
          return;
        }

        if (payload.type === "chat_message" || payload.type === "chat_message_deleted") {
          setChatRefreshKey((k) => k + 1);
          return;
        }

        refresh();
      },
      state => {
        setRealtimeState(state);
        if (state === 'connected') {
          if (hasConnected || Date.now() - started > 5_000) {
            refresh();
            setChatRefreshKey((k) => k + 1);
          }
          hasConnected = true;
        }
      },
    );

    return () => {
      stop();

      if (refreshTimer !== null) {
        window.clearTimeout(refreshTimer);
      }
    };
  }, [user?.id, params.matchId]);

  useEffect(() => {
    if (!user || realtimeState === 'connected') return;
    const controller = new AbortController(); let pending = false;
    const timer = window.setInterval(() => {
      if (pending || navigator.onLine === false || document.visibilityState === 'hidden') return;
      pending = true;
      setChatRefreshKey((k) => k + 1);
      void refreshMatchCenter(controller.signal).catch(() => {}).finally(() => { pending = false; });
    }, 15_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [user?.id, realtimeState, params.matchId]);

  // Verification happens in another Match Room; listen there to unlock this leg.
  const firstLegMatchId = match?.returnLeg?.firstLegMatchId;
  const returnLegLocked = match?.returnLeg?.canUpload === false;
  useEffect(() => {
    if (!user || !returnLegLocked) return;
    const controller = new AbortController();
    let pending = false;
    const refresh = () => {
      if (pending || navigator.onLine === false || document.visibilityState === 'hidden') return;
      pending = true;
      void loadMatch(controller.signal).catch(() => undefined).finally(() => { pending = false; });
    };
    const stop = firstLegMatchId ? subscribeAuthenticatedEvents(`/matches/${firstLegMatchId}/events`, refresh) : () => {};
    const timer = window.setInterval(refresh, 15_000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => { stop(); controller.abort(); window.clearInterval(timer); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, [user?.id, returnLegLocked, firstLegMatchId, params.matchId]);

  useEffect(() => {
    if (latestOcr?.status !== 'QUEUED' && latestOcr?.status !== 'PROCESSING') return;
    let active = true, pending = false, delay = 2_000;
    let timer: number | undefined;
    const controller = new AbortController();
    const poll = async () => {
      if (!active || pending) return;
      if (navigator.onLine !== false && document.visibilityState !== 'hidden') {
        pending = true;
        try { await loadLatestOcr(controller.signal); delay = 2_000; }
        catch { delay = Math.min(delay * 2, 10_000); }
        finally { pending = false; }
      }
      if (active) timer = window.setTimeout(poll, delay);
    };
    const resume = () => {
      if (document.visibilityState === 'hidden' || navigator.onLine === false) return;
      if (timer !== undefined) window.clearTimeout(timer);
      void poll();
    };
    timer = window.setTimeout(poll, delay);
    window.addEventListener('online', resume); document.addEventListener('visibilitychange', resume);
    return () => { active = false; controller.abort(); if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener('online', resume); document.removeEventListener('visibilitychange', resume); };
  }, [latestOcr?.status, params.matchId]);

  async function setReady(
    side: "HOME" | "AWAY" | undefined,
    ready: boolean,
  ) {
    setBusy(true);
    setMessage("");
    setError("");

    try {
      const response = await authenticatedRequest<{
        success: true;
        data: {
          message: string;
        };
        error: null;
      }>(`/matches/${params.matchId}/ready`, {
        method: "POST",
        body: JSON.stringify({
          ready,
          ...(side ? { side } : {}),
        }),
      });

      setMessage(response.data.message);

      await loadMatch();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to update Ready status.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function submitManualResult(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const formElement = event.currentTarget;

    const data = new FormData(formElement);

    setBusy(true);
    setMessage("");
    setError("");

    try {
      const payload = match?.tournament.duoAggregateEnabled
        ? readDuoAggregateForm(data, match.fixture.home, match.fixture.away, 'manual', match.tournament.duoGamesPerFixture)
        : { homeScore: Number(data.get('homeScore')), awayScore: Number(data.get('awayScore')) };
      const response = await authenticatedRequest<{
        success: true;

        data: {
          message: string;

          submission: {
            id: string;
          };
        };

        error: null;
      }>(`/matches/${params.matchId}/results`, {
        method: "POST",

        body: JSON.stringify({ ...payload, ...readPenaltyScores(data) }),
      });

      if (isLeagueAdmin) {
        const confirmedResponse = await authenticatedRequest<{
          success: true;

          data: {
            message: string;
          };

          error: null;
        }>(`/results/${response.data.submission.id}/confirm`, {
          method: "POST",
        });

        draft.clear();
        setMessage(
          `${confirmedResponse.data.message} Player career stats and standings are now updated.`,
        );

        formElement.reset();

        await refreshMatchCenter();
      } else {
        draft.clear();
        setMessage(response.data.message);

        formElement.reset();

        await loadResults();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to submit result.");
      await loadResults().catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  async function uploadScreenshot(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const formElement = event.currentTarget;

    const screenshot = draft.file;

    if (!(screenshot instanceof File) || screenshot.size === 0) {
      setError("Select a result screenshot.");

      return;
    }

    const allowed = new Set(["image/jpeg", "image/png", "image/webp"]);

    if (!allowed.has(screenshot.type)) {
      setError("Only JPG, PNG and WEBP screenshots are allowed.");

      return;
    }

    if (screenshot.size > 10 * 1024 * 1024) {
      setError("Screenshot must be 10 MB or smaller.");

      return;
    }

    setBusy(true);
    setMessage("");
    setError("");
    setUploadProgress(0);

    try {
      const prepared = await compressScreenshotForOcr(screenshot);
      const uploadBody = new FormData();
      uploadBody.append("screenshot", prepared);

      const response = await authenticatedUpload<{
        success: true;

        data: {
          message: string;

          extraction: {
            id: string;
            status: string;
          };
        };

        error: null;
      }>(`/matches/${params.matchId}/ocr`, uploadBody, (progress) =>
        setUploadProgress(progress),
      );

      draft.setFile(null);
      setUploadProgress(100);

      const savedPct =
        prepared.size < screenshot.size
          ? ` (optimized ${Math.round((1 - prepared.size / screenshot.size) * 100)}% smaller)`
          : "";
      setMessage(`${response.data.message}${savedPct}`);

      formElement.reset();

      await loadLatestOcr();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Screenshot upload failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function submitOcrResult(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const penaltyScores = readPenaltyScores(new FormData(event.currentTarget));

    if (!latestOcr) {
      return;
    }

    if (ocrHomeScore === "" || ocrAwayScore === "") {
      setError("Enter both scores before submitting.");

      return;
    }

    setBusy(true);
    setMessage("");
    setError("");

    try {
      const response = await authenticatedRequest<{
        success: true;

        data: {
          message: string;

          submission: {
            id: string;
          };
        };

        error: null;
      }>(`/ocr/${latestOcr.id}/submit-result`, {
        method: "POST",

        body: JSON.stringify({
          homeScore: Number(ocrHomeScore),

          awayScore: Number(ocrAwayScore),
          ...penaltyScores,
        }),
      });

      if (isLeagueAdmin) {
        const confirmedResponse = await authenticatedRequest<{
          success: true;

          data: {
            message: string;
          };

          error: null;
        }>(`/results/${response.data.submission.id}/confirm`, {
          method: "POST",
        });

        draft.clear();
        setMessage(
          `${confirmedResponse.data.message} The reviewed scores are now reflected in standings and player career statistics.`,
        );

        await refreshMatchCenter();
      } else {
        draft.clear();
        setMessage(response.data.message);

        await Promise.all([loadLatestOcr(), loadResults()]);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to submit OCR result.",
      );
      await loadResults().catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  async function confirmResult(submissionId: string) {
    if (
      !(await confirmAction(
        { title: 'Confirm result?', description: 'Confirm this result? Player statistics and tournament standings will be updated.', confirmLabel: 'Confirm result' },
      ))
    ) {
      return;
    }

    setBusy(true);
    setMessage("");
    setError("");

    try {
      const response = await authenticatedRequest<{
        success: true;

        data: {
          message: string;
        };

        error: null;
      }>(`/results/${submissionId}/confirm`, {
        method: "POST",
      });

      setMessage(response.data.message);

      await refreshMatchCenter();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to confirm result.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function rejectResult(submissionId: string) {
    const reason = await promptAction({ title: 'Reject result?', description: 'Reject this submitted result? You can add a reason to explain the decision.', label: 'Rejection reason', confirmLabel: 'Reject result', destructive: true });

    if (reason === null) {
      return;
    }

    setBusy(true);
    setMessage("");
    setError("");

    try {
      const response = await authenticatedRequest<{
        success: true;

        data: {
          message: string;
        };

        error: null;
      }>(`/results/${submissionId}/reject`, {
        method: "POST",

        body: JSON.stringify({
          reason: reason || undefined,
        }),
      });

      setMessage(response.data.message);

      await loadResults();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to reject result.");
    } finally {
      setBusy(false);
    }
  }

  async function correctResult(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const data = new FormData(event.currentTarget);

    let duoPayload: ReturnType<typeof readDuoAggregateForm> | undefined;
    if (match?.tournament.duoAggregateEnabled) {
      try { duoPayload = readDuoAggregateForm(data, match.fixture.home, match.fixture.away, 'corrected', match.tournament.duoGamesPerFixture); }
      catch (cause) { setError(cause instanceof Error ? cause.message : 'Complete all Duo games.'); return; }
    }

    const homeScore = duoPayload?.homeScore ?? Number(data.get("correctedHomeScore"));

    const awayScore = duoPayload?.awayScore ?? Number(data.get("correctedAwayScore"));

    const reason = String(data.get("correctionReason") ?? "").trim();

    if (reason.length < 3) {
      setError("Correction reason must contain at least 3 characters.");

      return;
    }

    if (
      !(await confirmAction({ title: 'Correct result?', description: `Replace the confirmed score with ${homeScore}-${awayScore}? Player statistics and tournament standings will be recalculated.`, confirmLabel: 'Correct result' }))
    ) {
      return;
    }

    setBusy(true);
    setMessage("");
    setError("");

    try {
      const response = await authenticatedRequest<{
        success: true;

        data: {
          message: string;
        };

        error: null;
      }>(`/matches/${params.matchId}/results/correct`, {
        method: "POST",

        body: JSON.stringify({
          homeScore,
          awayScore,
          ...(duoPayload ? { duoGames: duoPayload.duoGames } : {}),
          reason,
          ...readPenaltyScores(data, 'corrected'),
        }),
      });

      setMessage(response.data.message);

      await refreshMatchCenter();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to correct result.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function reverseConfirmedResult() {
    const reason = await promptAction({ title: 'Reverse confirmed result?', description: 'Reversing this result removes its statistics and updates the tournament standings. Explain why this result needs to be reversed.', label: 'Reversal reason', required: true, confirmLabel: 'Continue', destructive: true, validate: value => value.trim().length < 3 ? 'Reversal reason must contain at least 3 characters.' : undefined });

    if (reason === null) {
      return;
    }

    if (reason.trim().length < 3) {
      setError("Reversal reason must contain at least 3 characters.");

      return;
    }

    if (
      !(await confirmAction(
        { title: 'Reverse confirmed result?', description: 'Reverse this confirmed result and remove its contribution to player statistics and tournament standings?', confirmLabel: 'Reverse result', destructive: true },
      ))
    ) {
      return;
    }

    setBusy(true);
    setMessage("");
    setError("");

    try {
      const response = await authenticatedRequest<{
        success: true;

        data: {
          message: string;
        };

        error: null;
      }>(`/matches/${params.matchId}/results/reverse`, {
        method: "POST",

        body: JSON.stringify({
          reason: reason.trim(),
        }),
      });

      setMessage(response.data.message);

      await refreshMatchCenter();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to reverse result.",
      );
    } finally {
      setBusy(false);
    }
  }

  if ((!user || !match) && error)
    return (
      <AppShell>
        <FcErrorState message={error} onRetry={() => setRetry(value => value + 1)} />
      </AppShell>
    );

  if (!user || !match) {
    return (
      <FcLoadingScreen label="Loading Match Room..." />
    );
  }

  const home = entryName(match.fixture.home, match.fixture.homeSource);

  const away = entryName(match.fixture.away, match.fixture.awaySource);

  const confirmed = submissions.find(
    (submission) => submission.id === confirmedId,
  );
  const displayHomeScore = confirmed ? (officialScore?.hasGoalAdjustment ? officialScore.homeScore : confirmed.homeScore) : null;
  const displayAwayScore = confirmed ? (officialScore?.hasGoalAdjustment ? officialScore.awayScore : confirmed.awayScore) : null;

  const canSubmit =
    !confirmedId &&
    (match.isParticipant || isLeagueAdmin) &&
    !submissions.some(item => item.status === 'PENDING_VERIFICATION') &&
    !returnLegLocked &&
    (match.status === "UNSCHEDULED" ||
      match.status === "SCHEDULED" ||
      match.status === "LIVE");

  const ocrProcessing =
    latestOcr?.status === "QUEUED" || latestOcr?.status === "PROCESSING";

  const canSubmitOcr =
    canSubmit &&
    !match.tournament.duoAggregateEnabled &&
    latestOcr?.status === "COMPLETED" &&
    !latestOcr.resultSubmission &&
    !confirmedId;

  const awaitingReview =
    !confirmed &&
    submissions.some(
      (item) => item.status === "PENDING_VERIFICATION",
    );

  const showReadiness = !confirmed && ['UNSCHEDULED', 'SCHEDULED', 'LIVE'].includes(match.status);
  const roomState = confirmed ? 'verified' : match.status === 'CANCELLED' ? 'cancelled' : returnLegLocked ? 'locked' : awaitingReview ? 'review' : confirmedId || match.status === 'COMPLETED' ? 'completed' : match.readiness.bothReady ? 'ready' : 'scheduled';
  const roomTitle = roomState === 'verified' ? 'Verified result · Match Room locked'
    : roomState === 'cancelled' ? 'Match cancelled'
    : roomState === 'locked' ? 'First-leg verification required'
    : roomState === 'review' ? 'Result submitted · awaiting verification'
    : roomState === 'completed' ? 'Match completed'
    : roomState === 'ready' ? 'Both sides Ready · play the match'
    : canSubmit ? 'Match Room active' : 'Match details';
  const roomHint = roomState === 'verified' ? 'The confirmed score is the official result for this match.'
    : roomState === 'cancelled' ? 'This fixture is no longer scheduled for play.'
    : roomState === 'locked' ? 'Open the first leg above to check its verification.'
    : roomState === 'review' ? 'Submitted scores are provisional until verified.'
    : roomState === 'completed' ? 'See the result verification section for the available record.'
    : roomState === 'ready' ? 'When play is finished, submit the result for verification.'
    : 'Check the scheduled time and readiness before playing.';
  const participantReady =
    match.participantSide === "HOME"
      ? match.readiness.homeReady
      : match.participantSide === "AWAY"
        ? match.readiness.awayReady
        : false;

  return (
    <AppShell currentUser={user} playerName={user.player?.identity?.inGameName}>
      <div className="premium-match-center space-y-6">
        <TournamentFormatGuide guide={match.tournament.formatGuide} compact />
        {!returnLegLocked ? (
          <MatchTimeCoordination
            matchId={match.id}
            isParticipant={match.isParticipant}
            status={match.status}
          />
        ) : null}
        {match.isParticipant || match.isLeagueAdmin ? (
          <MatchRoomChat
            matchId={match.id}
            enabled={Boolean(match.isParticipant || match.isLeagueAdmin)}
            refreshKey={chatRefreshKey}
          />
        ) : null}
        {returnLegLocked ? (
          <section className="theme-card rounded-2xl border p-5" role="status" aria-label="Second leg locked">
            <h2 className="theme-text font-bold">Second leg locked · first-leg verification required</h2>
            <p className="theme-muted mt-2 text-sm">{match.returnLeg?.message}</p>
            {firstLegMatchId ? <Link className="theme-primary-button mt-3 inline-flex rounded-xl px-4 py-3 text-sm" href={`/matches/${firstLegMatchId}`}>Open first leg {match.returnLeg?.firstLegFixtureCode}</Link> : null}
          </section>
        ) : match.returnLeg?.firstLegScore ? (
          <p className="theme-muted text-sm" role="status">Verified first leg: {home} {match.returnLeg.firstLegScore.homeScore} – {match.returnLeg.firstLegScore.awayScore} {away}. The aggregate of both legs decides the winner.</p>
        ) : null}
        <div className="premium-match-links flex flex-wrap gap-4">
          <Link
            href="/fixtures"
            className="theme-text-link inline-flex min-h-11 items-center text-sm font-semibold"
          >
            ← Back to Fixtures
          </Link>

          <Link
            href={`/tournaments/${match.tournament.id}`}
            className="theme-text-link inline-flex min-h-11 items-center text-sm font-semibold"
          >
            ← Back to Tournament
          </Link>

          <Link
            href={`/tournaments/${match.tournament.id}/standings`}
            className="theme-text-link inline-flex min-h-11 items-center text-sm font-semibold"
          >
            View Standings →
          </Link>
        </div>

        <section className="premium-hero premium-scoreboard fc-scoreboard-enter fc-signature-matchboard" data-match-state={roomState} aria-label="Match scoreboard">
          <PremiumPitch />

          <div className="relative flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="premium-eyebrow">
                Match Center
              </p>

              <h1 className="mt-3 break-words text-xl font-semibold md:text-3xl">
                {match.tournament.name}
              </h1>

              <div className="premium-match-context"><span>{match.fixture.roundName}</span><span key={match.status} className="fc-match-status-enter" role="status">{match.status.replaceAll("_", " ")}</span><span>{match.matchCode || match.fixture.fixtureCode}</span></div>
            </div>

            <div className="premium-countdown rounded-2xl border px-4 py-3 text-right">
              <p className="text-[9px] font-black uppercase tracking-[0.14em] theme-muted">
                Match schedule
              </p>
              <p className="mt-1 text-sm font-black text-sky-300">
                <MatchScheduleLabel schedule={match.schedule} status={match.status} />
              </p>
            </div>
          </div>

          <div className="fc-match-room-score-grid relative mt-9 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 sm:gap-5" aria-label={confirmed ? `Verified score: ${home} ${displayHomeScore}, ${away} ${displayAwayScore}` : "Teams and readiness"}>
            <div className="min-w-0 text-center">
              <p className="theme-secondary-text mb-2 text-[10px] font-semibold uppercase tracking-wider">Home</p>
              <FcCrest name={home} imageUrl={match.fixture.home?.logoUrl ?? match.fixture.home?.members?.[0]?.profileImageUrl ?? null} size="lg" />
              <p className="break-words text-lg font-black md:text-3xl">
                {home}
              </p>

              {showReadiness ? <p
                className={
                  match.readiness.homeReady
                    ? "mt-3 text-[10px] font-black uppercase tracking-wider text-emerald-300"
                    : "mt-3 text-[10px] font-black uppercase tracking-wider theme-muted"
                }
              >
                {match.readiness.homeReady ? "✓ Ready" : "Not Ready"}
              </p> : null}

              {confirmed ? (
                <p key={`home-${confirmed.id}-${displayHomeScore}`} className="mt-5 fc-signature-score text-5xl font-black text-sky-400 md:text-6xl">
                  <FcScoreFlip value={displayHomeScore ?? 0} />
                </p>
              ) : null}
            </div>

            <div className="text-center">
              <div className="fc-match-versus rounded-full border px-4 py-3 font-semibold">
                {confirmed ? "FT" : "VS"}
              </div>

            </div>

            <div className="min-w-0 text-center">
              <p className="theme-secondary-text mb-2 text-[10px] font-semibold uppercase tracking-wider">Away</p>
              <FcCrest name={away} imageUrl={match.fixture.away?.logoUrl ?? match.fixture.away?.members?.[0]?.profileImageUrl ?? null} size="lg" />
              <p className="break-words text-lg font-black md:text-3xl">
                {away}
              </p>

              {showReadiness ? <p
                className={
                  match.readiness.awayReady
                    ? "mt-3 text-[10px] font-black uppercase tracking-wider text-emerald-300"
                    : "mt-3 text-[10px] font-black uppercase tracking-wider theme-muted"
                }
              >
                {match.readiness.awayReady ? "✓ Ready" : "Not Ready"}
              </p> : null}

              {confirmed ? (
                <p key={`away-${confirmed.id}-${displayAwayScore}`} className="mt-5 fc-signature-score text-5xl font-black text-sky-400 md:text-6xl">
                  <FcScoreFlip value={displayAwayScore ?? 0} />
                </p>
              ) : null}
            </div>
          </div>

          {confirmed && officialScore?.hasAdjustment ? (
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2 text-center" role="status">
              <span className="rounded-full border border-sky-500/35 bg-sky-500/12 px-3 py-1 text-xs font-bold text-sky-700 dark:text-[#bae6fd]">
                {officialScore.hasGoalAdjustment
                  ? `Official score · On-pitch ${officialScore.rawHomeScore}–${officialScore.rawAwayScore}`
                  : 'Match penalty active'}
              </span>
              {officialScore.labels.map(label => (
                <span key={label} className="rounded-full border border-sky-500/25 bg-sky-500/10 px-2.5 py-1 text-[11px] font-semibold text-sky-700 dark:text-[#7dd3fc]">
                  {label}
                </span>
              ))}
            </div>
          ) : null}

          {(() => {
            const soloHomeCode =
              match.tournament.mode === 'SOLO' ? match.fixture.home?.members[0]?.playerCode : null;
            const soloAwayCode =
              match.tournament.mode === 'SOLO' ? match.fixture.away?.members[0]?.playerCode : null;
            const canOpenH2h = Boolean(
              soloHomeCode &&
                soloAwayCode &&
                !/^DEL-/i.test(soloHomeCode) &&
                !/^DEL-/i.test(soloAwayCode),
            );
            if (!confirmed && !canOpenH2h) return null;
            return (
              <div className="mt-4 flex flex-wrap justify-center gap-2.5">
                {canOpenH2h ? (
                  <Link
                    href={`/public/h2h/${encodeURIComponent(soloHomeCode!)}/${encodeURIComponent(soloAwayCode!)}`}
                    className="inline-flex min-h-10 items-center rounded-xl border border-emerald-400/40 bg-emerald-500/12 px-4 text-xs font-bold uppercase tracking-[0.1em] text-emerald-700 transition hover:bg-emerald-500/20 dark:text-emerald-300"
                  >
                    Compare Head-to-Head
                  </Link>
                ) : null}
                {confirmed ? (
                  <button
                    type="button"
                    onClick={() => setShowSharePoster(true)}
                    className="min-h-10 rounded-xl border border-[#38bdf8]/45 bg-[#38bdf8]/12 px-4 text-xs font-bold uppercase tracking-[0.1em] text-[#0369a1] transition hover:bg-[#38bdf8]/20 dark:text-[#bae6fd]"
                  >
                    Share Result Story Card
                  </button>
                ) : null}
              </div>
            );
          })()}

          {showSharePoster && confirmed ? (
            <ShareCardModal
              filename={`fc-arena-${(match.matchCode || match.fixture.fixtureCode).toLowerCase()}`}
              onClose={() => setShowSharePoster(false)}
              spec={{
                kind: 'MATCH_RESULT',
                title: match.tournament.name,
                subtitle: `${match.fixture.roundName} · ${match.matchCode || match.fixture.fixtureCode}`,
                homeName: home,
                awayName: away,
                homeScore: displayHomeScore ?? 0,
                awayScore: displayAwayScore ?? 0,
                badge: 'VERIFIED RESULT',
                shareUrl: `https://fcarena.in/matches/${encodeURIComponent(match.id)}`,
              }}
            />
          ) : null}

          {showReadiness && match.readiness.bothReady ? (
            <p className="fc-signature-ready-summary text-center text-xs font-semibold text-[var(--theme-matchday-accent)]">
              Both Ready
            </p>
          ) : null}

          {!confirmed &&
          (match.isParticipant || match.isLeagueAdmin) &&
          ["UNSCHEDULED", "SCHEDULED"].includes(match.status) ? (
            <div className="premium-readiness relative mt-8 rounded-xl border p-4">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <p className="text-sm font-black text-slate-200">
                    Ready to Play
                  </p>
                  <p className="mt-1 text-xs leading-5 text-[var(--theme-text-secondary)]">
                    Mark Ready when your side is available. Both players can see the status instantly.
                  </p>
                </div>

                {match.isParticipant && match.participantSide ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void setReady(
                        undefined,
                        !participantReady,
                      )
                    }
                    className={
                      participantReady
                        ? "min-h-11 rounded-xl border border-white/10 px-5 text-sm font-black text-[var(--theme-text-secondary)] disabled:opacity-40"
                        : "min-h-11 rounded-xl bg-emerald-400 px-5 text-sm font-black text-[#04130d] disabled:opacity-40"
                    }
                  >
                    {participantReady ? "Set Not Ready" : "✓ I’m Ready"}
                  </button>
                ) : match.isLeagueAdmin ? (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void setReady(
                          "HOME",
                          !match.readiness.homeReady,
                        )
                      }
                      className="min-h-10 rounded-xl border border-white/10 px-4 text-xs font-black text-slate-300 disabled:opacity-40"
                    >
                      HOME · {match.readiness.homeReady ? "Clear Ready" : "Set Ready"}
                    </button>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void setReady(
                          "AWAY",
                          !match.readiness.awayReady,
                        )
                      }
                      className="min-h-10 rounded-xl border border-white/10 px-4 text-xs font-black text-slate-300 disabled:opacity-40"
                    >
                      AWAY · {match.readiness.awayReady ? "Clear Ready" : "Set Ready"}
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </section>

        <section className="premium-match-task fc-signature-match-task" data-match-state={roomState} aria-label="Match actions">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full border px-3 py-1 text-[10px] font-black uppercase tracking-[0.12em] ${realtimeBadgeClass(realtimeState)}`}>
                  {realtimeState === "connected" ? "● LIVE SYNC" : realtimeState === "reconnecting" ? "● RECONNECTING" : realtimeState === "connecting" ? "● CONNECTING" : "● OFFLINE"}
                </span>
                <span className="rounded-full border border-[var(--theme-border)] bg-[var(--theme-elevated)] px-3 py-1 text-[10px] font-black uppercase tracking-[0.12em] text-[var(--theme-text-secondary)]">{match.status.replaceAll("_", " ")}</span>
              </div>
              <p className="fc-match-task-title mt-3 text-sm font-semibold" role="status">{roomTitle}</p>
              <p className="theme-secondary-text mt-1 text-sm">{roomHint}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {!confirmed && (awaitingReview || canSubmit) ? <a className="theme-primary-button rounded-xl px-4 py-3 text-sm" href={awaitingReview ? "#result-verification" : "#result-entry"}>{awaitingReview ? "Review submissions" : "Enter score"}</a> : null}
              {confirmed?.homePenaltyScore != null && confirmed.awayPenaltyScore != null ? <p className="mt-3 text-sm font-bold text-sky-700 dark:text-sky-300">Penalties {confirmed.homePenaltyScore}–{confirmed.awayPenaltyScore} · {confirmed.homePenaltyScore > confirmed.awayPenaltyScore ? home : away} win</p> : null}
              {confirmed ? <ShareCard label="Share result card" filename="fc-arena-result" eyebrow="MATCH RESULT" aspect="square" accent="cyan" shareUrl={`https://fcarena.in/matches/${params.matchId}`} title={`${home} ${displayHomeScore} – ${displayAwayScore} ${away}`} lines={[match.tournament.name, officialScore?.hasGoalAdjustment ? `Official (on-pitch ${officialScore.rawHomeScore}–${officialScore.rawAwayScore})` : confirmed.homePenaltyScore != null ? `Penalties ${confirmed.homePenaltyScore}–${confirmed.awayPenaltyScore}` : "Verified result", match.matchCode || "FC ARENA Match"]} /> : null}
              <MatchReminder title={`${home} vs ${away}`} scheduledAt={match.fixture.scheduledAt} matchId={String(params.matchId)} />
            </div>
          </div>
        </section>
        <FcNotice>{message}</FcNotice>
        <FcNotice tone="error">{error}</FcNotice>
        <MatchPredictionCard matchId={match.id} refreshKey={confirmed ? 1 : 0} />

        {canSubmit && !match.tournament.duoAggregateEnabled ? <div className="theme-card flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4" aria-label="Result draft">
          <p className="theme-muted text-sm" role="status">{draft.status || 'Scores and screenshots are saved on this device for 7 days.'}</p>
          {hasDraft ? <button type="button" disabled={busy} className="theme-text min-h-11 px-3 text-sm font-bold" onClick={async () => {
            if (await confirmAction({ title: 'Discard saved draft?', description: 'Remove the scores and selected screenshot saved on this device?', confirmLabel: 'Discard draft' })) draft.clear();
          }}>Discard draft</button> : null}
        </div> : null}
        <details className="fc-help-disclosure"><summary>Schedule, round &amp; venue</summary>
        <section className="fc-match-room-meta mt-3 grid grid-cols-1 gap-3 md:grid-cols-4" aria-label="Match metadata">
          <article className="theme-panel rounded-2xl border border-[var(--theme-border)] p-5">
            <p className="theme-muted text-xs font-medium">Round</p>

            <p className="theme-text mt-2 font-black">{match.fixture.roundName}</p>
          </article>

          <article className="theme-panel rounded-2xl border border-[var(--theme-border)] p-5">
            <p className="theme-muted text-xs font-medium">Matchday</p>

            <p className="theme-text mt-2 font-black tabular-nums">{match.fixture.matchday ?? "—"}</p>
          </article>

          <article className="theme-panel rounded-2xl border border-[var(--theme-border)] p-5">
            <p className="theme-muted text-xs font-medium">Date &amp; Time</p>

            <p className="theme-text mt-2 font-black tabular-nums">
              {match.fixture.scheduledAt
                ? new Date(match.fixture.scheduledAt).toLocaleString()
                : "Not scheduled"}
            </p>
          </article>

          <article className="theme-panel rounded-2xl border border-[var(--theme-border)] p-5">
            <p className="theme-muted text-xs font-medium">Venue</p>

            <p className="theme-text mt-2 font-black">{match.fixture.venue || "—"}</p>
          </article>
        </section>
        </details>

        {canSubmit && !match.tournament.duoAggregateEnabled ? (
          <details
            id="result-update"
            className="fc-result-evidence scroll-mt-24"
          >
            <summary className="cursor-pointer text-lg font-semibold">Upload a screenshot instead</summary>
            <p className="theme-secondary-text mt-3 max-w-3xl text-sm leading-6">
              Upload the FC Mobile result screenshot. FC ARENA scans the score
              and in-game names, matches them only against the players
              registered in this Match, and prepares the result for
              verification. Once confirmed, standings and each matched player&apos;s
              career statistics update automatically.
            </p>

            <form onSubmit={uploadScreenshot} className="mt-6 grid gap-4">
              <input
                name="screenshot"
                key={draft.file?.name ?? 'empty-screenshot'}
                aria-label="Match result screenshot"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                required={!draft.file}
                disabled={!draft.ready || busy}
                onChange={event => {
                  const file = event.target.files?.[0] ?? null;
                  if (file && (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024)) {
                    setError('Choose a JPG, PNG or WEBP screenshot, 10 MB or smaller.'); event.target.value = ''; return;
                  }
                  draft.setFile(file);
                }}
                className="theme-input rounded-xl border border-dashed p-4 text-sm"
              />

              {draft.file ? <p className="theme-muted break-words text-sm">Selected screenshot: {draft.file.name} · {(draft.file.size / 1024).toFixed(0)} KB</p> : null}
              {uploadProgress > 0 ? (
                <div>
                  <div className="mb-2 flex justify-between text-xs text-[var(--theme-text-secondary)]">
                    <span>Upload</span>

                    <span>{uploadProgress}%</span>
                  </div>

                  <progress className="fc-upload-progress w-full" value={uploadProgress} max={100} aria-label="Screenshot upload progress" />
                </div>
              ) : null}

              <button
                disabled={busy || ocrProcessing || !draft.ready}
                className="theme-primary-button rounded-xl px-5 py-3 font-semibold disabled:opacity-50"
              >
                {ocrProcessing
                  ? "Processing Match Result..."
                  : "Upload & Scan Screenshot"}
              </button>
            </form>
          </details>
        ) : null}

        {latestOcr ? (
          <section className="fc-result-evidence">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-black uppercase tracking-[0.2em] text-sky-400">
                  OCR Verification
                </p>

                <h2 className="mt-2 text-2xl font-black">
                  Screenshot Analysis
                </h2>
              </div>

              <span className="rounded-full border border-white/10 bg-white/5 px-4 py-2 text-xs font-black">
                {latestOcr.status.replaceAll("_", " ")}
              </span>
            </div>

            {ocrProcessing ? (
              <div className="mt-6 rounded-2xl border border-sky-500/30 bg-sky-400/5 p-6 text-center dark:border-sky-400/20">
                <p className="font-black text-sky-700 dark:text-sky-300">
                  Processing Match Result...
                </p>

                <p className="mt-2 text-sm text-[var(--theme-text-secondary)]">
                  OCR worker is analysing the screenshot.
                </p>
              </div>
            ) : null}

            {latestOcr.status === "FAILED" ? (
              <div className="mt-6 rounded-2xl border border-red-500/30 bg-red-400/5 p-5 text-red-700 dark:border-red-400/20 dark:text-red-300">
                <p className="font-black">OCR processing failed</p>

                <p className="mt-2 text-sm">
                  {latestOcr.failureReason || "Unknown OCR error."}
                </p>
              </div>
            ) : null}

            {latestOcr.status === "COMPLETED" ? (
              <div className="mt-6 space-y-5">
                <div className="grid gap-4 lg:grid-cols-3">
                  <article
                    className={`rounded-2xl border p-5 ${confidenceClass(
                      latestOcr.homeNameConfidence,
                    )}`}
                  >
                    <p className="text-xs font-black uppercase">Home Name</p>

                    <p className="mt-3 font-mono text-sm">
                      {latestOcr.detectedHomeName || "Not detected"}
                    </p>

                    <p className="mt-3 text-lg font-black">
                      {latestOcr.homeMatchedUser?.player?.identity
                        ?.inGameName ||
                        latestOcr.homeMatchedUser?.fullName ||
                        "Manual verification"}
                    </p>

                    <p className="mt-2 text-xs">
                      {confidenceLabel(latestOcr.homeNameConfidence)} •{" "}
                      {percentage(latestOcr.homeNameConfidence)}
                    </p>
                  </article>

                  <article
                    className={`rounded-2xl border p-5 ${confidenceClass(
                      latestOcr.scoreConfidence,
                    )}`}
                  >
                    <p className="text-xs font-black uppercase">
                      Score Detection
                    </p>

                    <p className="mt-5 text-center text-4xl font-black">
                      {latestOcr.detectedHomeScore ?? "?"}
                      {" - "}
                      {latestOcr.detectedAwayScore ?? "?"}
                    </p>

                    <p className="mt-4 text-center text-xs">
                      {confidenceLabel(latestOcr.scoreConfidence)} •{" "}
                      {percentage(latestOcr.scoreConfidence)}
                    </p>
                  </article>

                  <article
                    className={`rounded-2xl border p-5 ${confidenceClass(
                      latestOcr.awayNameConfidence,
                    )}`}
                  >
                    <p className="text-xs font-black uppercase">Away Name</p>

                    <p className="mt-3 font-mono text-sm">
                      {latestOcr.detectedAwayName || "Not detected"}
                    </p>

                    <p className="mt-3 text-lg font-black">
                      {latestOcr.awayMatchedUser?.player?.identity
                        ?.inGameName ||
                        latestOcr.awayMatchedUser?.fullName ||
                        "Manual verification"}
                    </p>

                    <p className="mt-2 text-xs">
                      {confidenceLabel(latestOcr.awayNameConfidence)} •{" "}
                      {percentage(latestOcr.awayNameConfidence)}
                    </p>
                  </article>
                </div>

                {(latestOcr.scoreConfidence ?? 0) < 0.5 ? (
                  <div className="rounded-2xl border border-sky-400/20 bg-sky-400/5 p-4 text-sm text-[var(--theme-primary)]">
                    The score or home/away order could not be verified reliably.
                    Check the screenshot and enter each team&apos;s score below.
                  </div>
                ) : (latestOcr.scoreConfidence ?? 0) < 0.85 ? (
                  <div className="rounded-2xl border border-sky-400/20 bg-sky-400/5 p-4 text-sm text-[var(--theme-primary)]">
                    OCR confidence is moderate. Verify the score carefully
                    before submitting.
                  </div>
                ) : (
                  <div className="rounded-2xl border border-emerald-500/30 bg-emerald-400/5 p-4 text-sm text-emerald-700 dark:border-emerald-400/20 dark:text-emerald-300">
                    OCR confidence is high. Human confirmation is still
                    required.
                  </div>
                )}

                {canSubmitOcr ? (
                  <form
                    onSubmit={submitOcrResult}
                    className="rounded-2xl border border-white/10 bg-black/10 p-5"
                  >
                    <p className="text-xs font-black uppercase tracking-[0.18em] text-[var(--theme-text-secondary)]">
                      Verify Detected Result
                    </p>

                    {(latestOcr.scoreConfidence ?? 0) < 0.5 &&
                      latestOcr.detectedHomeScore !== null && latestOcr.detectedAwayScore !== null ? (
                      <div className="mt-4 grid gap-2" role="group" aria-label="Choose detected score order">
                        <p className="text-sm text-[var(--theme-text-secondary)]">Choose the correct team order, then review the scores below.</p>
                        {([false, true] as const).map((swapped) => {
                          const homeScore = swapped ? latestOcr.detectedAwayScore! : latestOcr.detectedHomeScore!;
                          const awayScore = swapped ? latestOcr.detectedHomeScore! : latestOcr.detectedAwayScore!;
                          if (swapped && homeScore === awayScore) return null;
                          return (
                            <button key={String(swapped)} type="button" disabled={busy}
                              onClick={() => { draft.setOcr(latestOcr.id, { ...ocrValues, homeScore: String(homeScore), awayScore: String(awayScore) }); }}
                              className="min-h-11 break-words rounded-xl border border-sky-500/30 px-3 py-3 text-sm font-bold text-sky-700 disabled:opacity-50 dark:border-sky-400/20 dark:text-sky-300">
                              Use {home} {homeScore} – {awayScore} {away}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}

                    <div className="mt-5 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-3">
                      <label className="grid min-w-0 gap-2 break-words text-sm font-bold">
                        <span><span className="block text-xs text-[var(--theme-text-secondary)]">Home</span>{home}</span>

                        <input
                          value={ocrHomeScore}
                          disabled={!draft.ready || busy}
                          onChange={(event) =>
                            setOcrHomeScore(event.target.value)
                          }
                          type="number"
                          min="0"
                          max="99"
                          required
                          inputMode="numeric"
                          className="theme-input min-w-0 w-full rounded-xl border px-3 py-3 text-center text-2xl font-semibold tabular-nums"
                        />
                      </label>

                      <span className="pb-4 font-black theme-muted">-</span>

                      <label className="grid min-w-0 gap-2 break-words text-sm font-bold">
                        <span><span className="block text-xs text-[var(--theme-text-secondary)]">Away</span>{away}</span>

                        <input
                          value={ocrAwayScore}
                          disabled={!draft.ready || busy}
                          onChange={(event) =>
                            setOcrAwayScore(event.target.value)
                          }
                          type="number"
                          min="0"
                          max="99"
                          required
                          inputMode="numeric"
                          className="theme-input min-w-0 w-full rounded-xl border px-3 py-3 text-center text-2xl font-semibold tabular-nums"
                        />
                      </label>
                    </div>

                    {supportsPenaltyScores(match) ? <PenaltyInputs home={home} away={away} values={ocrValues} onChange={(field, value) => draft.setOcr(latestOcr!.id, { ...ocrValues, [field]: value })} /> : null}
                    <button
                      disabled={busy || !draft.ready}
                      className="mt-5 w-full rounded-xl theme-primary-button px-5 py-3 font-black disabled:opacity-50"
                    >
                      {isLeagueAdmin
                        ? "Confirm OCR Result & Update Stats"
                        : "Submit OCR Result for Admin Verification"}
                    </button>
                  </form>
                ) : null}

                {latestOcr.resultSubmission ? (
                  <div className="rounded-2xl border border-sky-500/30 bg-sky-400/5 p-4 text-sm text-sky-700 dark:border-sky-400/20 dark:text-sky-300">
                    OCR result has been submitted. Status:{" "}
                    <strong>
                      {latestOcr.resultSubmission.status.replaceAll("_", " ")}
                    </strong>
                  </div>
                ) : null}

                <details className="rounded-2xl border border-white/10 bg-black/10 p-5">
                  <summary className="cursor-pointer text-sm font-black text-[var(--theme-text-secondary)]">
                    OCR Raw Text
                  </summary>

                  <pre className="mt-4 whitespace-pre-wrap text-xs leading-6 text-[var(--theme-text-secondary)]">
                    {latestOcr.rawText || "No OCR text extracted."}
                  </pre>
                </details>
              </div>
            ) : null}
          </section>
        ) : null}

        {canSubmit ? (
          <section id="result-entry" className="fc-result-evidence scroll-mt-24">
            <h2 className="theme-text text-2xl font-semibold">Enter Result Manually</h2>

            {match.tournament.duoAggregateEnabled && duoContext ? (
              <div className="mt-5"><DuoResultPanel key={match.id} matchId={match.id} context={duoContext} canVerify={isLeagueAdmin}
                disabled={busy} allowPenalties={supportsPenaltyScores(match)} homeName={home} awayName={away} onCompleted={refreshMatchCenter} /></div>
            ) : <form
              onSubmit={submitManualResult}
              className="mt-5 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-3 sm:gap-4"
            >
              {match.tournament.duoAggregateEnabled ? (
                <DuoAggregateInputs home={match.fixture.home} away={match.fixture.away} prefix="manual" gameCount={match.tournament.duoGamesPerFixture} disabled={busy || !draft.ready} />
              ) : (<>
              <label className="grid gap-2 text-sm font-bold">
                {home}

                <input
                  name="homeScore"
                  value={draft.manual.homeScore}
                  onChange={event => draft.setManual("homeScore", event.target.value)}
                  disabled={!draft.ready || busy}
                  inputMode="numeric"
                  type="number"
                  min="0"
                  max="99"
                  required
                  className="theme-input min-w-0 w-full rounded-xl border px-3 py-3 text-center text-2xl font-semibold tabular-nums"
                />
              </label>

              <span className="theme-secondary-text pb-4 font-semibold" aria-hidden="true">–</span>

              <label className="grid gap-2 text-sm font-bold">
                {away}

                <input
                  name="awayScore"
                  value={draft.manual.awayScore}
                  onChange={event => draft.setManual("awayScore", event.target.value)}
                  disabled={!draft.ready || busy}
                  inputMode="numeric"
                  type="number"
                  min="0"
                  max="99"
                  required
                  className="theme-input min-w-0 w-full rounded-xl border px-3 py-3 text-center text-2xl font-semibold tabular-nums"
                />
              </label>

              </>)}
              {supportsPenaltyScores(match) ? <PenaltyInputs home={home} away={away} values={draft.manual} onChange={draft.setManual} /> : null}
              <button
                disabled={busy || !draft.ready}
                className="col-span-3 rounded-xl theme-primary-button border px-5 py-3 font-black disabled:opacity-50"
              >
                {isLeagueAdmin
                  ? "Save Result & Update Stats"
                  : "Submit Manual Result"}
              </button>
            </form>}
          </section>
        ) : null}

        {confirmed && isLeagueAdmin ? (
          <details className="rounded-[24px] border border-sky-400/20 bg-sky-400/[0.03] p-6">
            <summary className="cursor-pointer font-semibold">Manage verified result</summary>
            <p className="text-xs font-black uppercase tracking-[0.18em] text-[var(--theme-primary)]">
              Admin Result Integrity
            </p>

            <h2 className="mt-2 text-2xl font-black">
              Correct Confirmed Result
            </h2>

            <form onSubmit={correctResult} className="mt-6 grid gap-4">
              {match.tournament.duoAggregateEnabled ? (
                <DuoAggregateInputs home={match.fixture.home} away={match.fixture.away} prefix="corrected" gameCount={match.tournament.duoGamesPerFixture}
                  initial={confirmed.duoGames} disabled={busy} />
              ) : (<div key={`${confirmed.id}-${confirmed.homeScore}-${confirmed.awayScore}`} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-3">
                <label className="grid gap-2 text-sm font-bold">
                  {home}

                  <input
                    name="correctedHomeScore"
                    type="number"
                    min="0"
                    max="99"
                    defaultValue={confirmed.homeScore}
                    required
                    className="theme-input min-w-0 w-full rounded-xl border px-3 py-3 text-center text-2xl font-semibold tabular-nums"
                  />
                </label>

                <span className="pb-4 font-black theme-muted">-</span>

                <label className="grid gap-2 text-sm font-bold">
                  {away}

                  <input
                    name="correctedAwayScore"
                    type="number"
                    min="0"
                    max="99"
                    defaultValue={confirmed.awayScore}
                    required
                    className="theme-input min-w-0 w-full rounded-xl border px-3 py-3 text-center text-2xl font-semibold tabular-nums"
                  />
                </label>
              </div>)}

              {supportsPenaltyScores(match) ? <PenaltyInputs home={home} away={away} prefix="corrected" homeScore={confirmed.homePenaltyScore} awayScore={confirmed.awayPenaltyScore} /> : null}
              <label className="fc-field-label">Correction reason <span className="theme-muted">Required · at least 3 characters</span>
              <textarea
                name="correctionReason"
                rows={3}
                minLength={3}
                required
                placeholder="Correction reason"
                className="theme-input w-full rounded-xl border p-4"
              />
              </label>

              <div className="flex flex-wrap gap-3">
                <button
                  disabled={busy}
                  className="rounded-xl theme-primary-button px-5 py-3 font-black disabled:opacity-50"
                >
                  Correct Result
                </button>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void reverseConfirmedResult()}
                  className="rounded-xl border border-red-500/35 px-5 py-3 font-black text-red-700 dark:border-red-400/30 dark:text-red-300"
                >
                  Reverse Result Completely
                </button>
              </div>
            </form>
          </details>
        ) : null}

        {match.fixture.home && match.fixture.away ? (
          <StandingAdjustmentsPanel
            tournamentId={match.tournament.id}
            matchId={match.id}
            matchLabel={match.matchCode || match.fixture.fixtureCode}
            matchScore={confirmed ? { homeScore: displayHomeScore!, awayScore: displayAwayScore!, homeRegistrationId: match.fixture.home.id, awayRegistrationId: match.fixture.away.id } : undefined}
            entries={[
              { registrationId: match.fixture.home.id, entryName: home },
              { registrationId: match.fixture.away.id, entryName: away },
            ]}
            onChanged={() => refreshMatchCenter()}
          />
        ) : null}

        <section id="result-verification" className="theme-panel scroll-mt-24 rounded-[24px] border border-[var(--theme-border)] p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-2xl font-black">Result Verification</h2>

            <Link
              href={"/matches/" + params.matchId + "/dispute"}
              className="theme-secondary-button inline-flex min-h-11 items-center justify-center rounded-xl border px-4 py-2 text-sm font-semibold"
            >
              Dispute Center
            </Link>
          </div>

          <div className="mt-5 space-y-3">
            {submissions.map((submission) => {
              const active = submission.id === confirmedId;

              return (
                <article
                  key={submission.id}
                  className={`rounded-2xl border p-5 ${
                    active
                      ? "border-emerald-500/35 bg-emerald-500/[0.06]"
                      : "border-[var(--theme-border)] bg-[var(--theme-elevated)]"
                  }`}
                >
                  <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-2xl font-black">
                          {submission.homeScore}
                          {" - "}
                          {submission.awayScore}
                        </p>

                        <span className="rounded-full bg-white/5 px-3 py-1 text-[10px] font-black text-[var(--theme-text-secondary)]">
                          {submission.status.replaceAll("_", " ")}
                        </span>

                        {submission.source ? (
                          <span className="rounded-full border border-sky-500/30 px-3 py-1 text-[10px] font-black text-sky-700 dark:border-sky-400/20 dark:text-sky-300">
                            {submission.source}
                          </span>
                        ) : null}

                        {active ? (
                          <span className="rounded-full bg-emerald-400/10 px-3 py-1 text-[10px] font-black text-[var(--theme-text)]">
                            ACTIVE RESULT
                          </span>
                        ) : null}
                      </div>

                      <p className="mt-2 text-sm text-[var(--theme-text-secondary)]">
                        Submitted by{" "}
                        {submission.submittedBy.player?.identity?.inGameName ||
                          submission.submittedBy.fullName}
                      </p>

                      {Boolean(submission.duoGames?.length) && (
                        <div className="mt-3 rounded-xl border border-sky-400/20 bg-sky-400/[.05] p-3">
                          <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[var(--theme-primary)]">Verified {match.tournament.mode === 'TEAM' ? 'Team' : 'Duo'} game breakdown</p>
                          <ol className="grid gap-2">
                            {submission.duoGames?.map((game, index) => {
                              const homeCode = match.fixture.home?.members.find((m) => m.id === game.homePlayerId)?.playerCode;
                              const awayCode = match.fixture.away?.members.find((m) => m.id === game.awayPlayerId)?.playerCode;
                              const pairCanH2h = Boolean(
                                homeCode && awayCode && !/^DEL-/i.test(homeCode) && !/^DEL-/i.test(awayCode),
                              );
                              return (
                                <li key={index} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                                  <span className="break-words">{duoMemberName(match.fixture.home, game.homePlayerId)} vs {duoMemberName(match.fixture.away, game.awayPlayerId)}</span>
                                  <span className="flex items-center gap-2">
                                    <strong className="tabular-nums">{game.homeGoals} – {game.awayGoals}</strong>
                                    {pairCanH2h ? (
                                      <Link
                                        href={`/public/h2h/${encodeURIComponent(homeCode!)}/${encodeURIComponent(awayCode!)}`}
                                        className="rounded-lg border border-sky-400/35 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-sky-700 hover:bg-sky-400/15 dark:text-[#bae6fd]"
                                      >
                                        H2H
                                      </Link>
                                    ) : null}
                                  </span>
                                </li>
                              );
                            })}
                          </ol>
                        </div>
                      )}

                      {submission.rejectionReason ? (
                        <p className="mt-2 text-sm text-red-700 dark:text-red-300">
                          {submission.rejectionReason}
                        </p>
                      ) : null}
                    </div>

                    {isLeagueAdmin &&
                    submission.status === "PENDING_VERIFICATION" ? (
                      <div className="flex gap-2">
                        <button
                          disabled={busy}
                          onClick={() => void confirmResult(submission.id)}
                          className="min-h-10 rounded-xl theme-primary-button px-4 py-2 text-sm font-black disabled:opacity-50"
                        >
                          Confirm
                        </button>

                        <button
                          disabled={busy}
                          onClick={() => void rejectResult(submission.id)}
                          className="min-h-10 rounded-xl border border-red-500/35 px-4 py-2 text-sm font-black text-red-700 hover:bg-red-500/10 disabled:opacity-50 dark:border-red-400/25 dark:text-red-300"
                        >
                          Reject
                        </button>
                      </div>
                    ) : null}
                  </div>
                </article>
              );
            })}

            {submissions.length === 0 ? (
              <FcEmptyState title="No result submissions" description="Submitted results will appear here for verification." icon="fixtures" />
            ) : null}
          </div>
        </section>
      </div>
    </AppShell>
  );
}
