'use client';

import { useRef, useState } from 'react';
import { FcDialog } from '@/components/fc/fc-dialog';
import { authenticatedRequest } from '@/lib/auth-client';
import { squadSlotLabel } from '@/lib/team-slots';

interface Member {
  slotIndex?: number;
  slotLabel?: string;
  user: {
    id: string;
    fullName: string;
    player: { playerCode: string; identity: { inGameName: string } | null } | null;
  };
}
interface Preview {
  entry: { id: string; name: string | null; groupName: string | null };
  outgoing: { id: string; name: string; playerCode: string | null; slotIndex?: number; slotLabel?: string };
  replacement: { id: string; name: string; playerCode: string };
  fixtureCount: number;
  confirmedMatchCount: number;
  liveSavedGameCount?: number;
}

type DialogMode = 'REPLACE' | 'SWAP';

function memberDisplayName(member: Member | undefined) {
  if (!member) return 'Player';
  return member.user.player?.identity?.inGameName || member.user.fullName;
}

function memberSlotText(member: Member, index: number, mode: string) {
  const slotIdx = member.slotIndex ?? index;
  const label = member.slotLabel ?? squadSlotLabel(slotIdx, mode);
  return `${label} (Slot ${slotIdx + 1})`;
}

export function ReplaceTournamentPlayer({
  tournamentId,
  mode = 'TEAM',
  entry,
  onReplaced,
}: {
  tournamentId: string;
  mode?: string;
  entry: { id: string; entryName: string | null; members: Member[] };
  onReplaced: (message: string) => Promise<void>;
}) {
  const canSwap = entry.members.length >= 2;
  const [open, setOpen] = useState(false);
  const [dialogMode, setDialogMode] = useState<DialogMode>('REPLACE');
  const [outgoingUserId, setOutgoingUserId] = useState('');
  const [playerCode, setPlayerCode] = useState('');
  const [reason, setReason] = useState('Player unavailable');
  const [firstUserId, setFirstUserId] = useState('');
  const [secondUserId, setSecondUserId] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef(false);
  const [committed, setCommitted] = useState('');
  const basePath = `/tournaments/${tournamentId}/entries/${entry.id}`;

  const firstMemberIndex = entry.members.findIndex((m) => m.user.id === firstUserId);
  const secondMemberIndex = entry.members.findIndex((m) => m.user.id === secondUserId);
  const firstMember = firstMemberIndex >= 0 ? entry.members[firstMemberIndex] : undefined;
  const secondMember = secondMemberIndex >= 0 ? entry.members[secondMemberIndex] : undefined;

  async function submit() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      if (committed) {
        await onReplaced(committed);
        setOpen(false);
      } else if (dialogMode === 'SWAP') {
        const response = await authenticatedRequest<{ data: { message: string } }>(`${basePath}/swap-slots`, {
          method: 'POST',
          body: JSON.stringify({
            firstUserId,
            secondUserId,
            reason: reason.trim() || 'Teammate slot swap',
          }),
        });
        setCommitted(response.data.message);
        await onReplaced(response.data.message);
        setOpen(false);
      } else if (!preview) {
        const response = await authenticatedRequest<{ data: Preview }>(`${basePath}/replacement-preview`, {
          method: 'POST',
          body: JSON.stringify({ outgoingUserId, replacementPlayerCode: playerCode.trim() }),
        });
        setPreview(response.data);
      } else {
        const response = await authenticatedRequest<{ data: { message: string } }>(`${basePath}/replace-player`, {
          method: 'POST',
          body: JSON.stringify({
            outgoingUserId: preview.outgoing.id,
            replacementPlayerCode: preview.replacement.playerCode,
            reason: reason.trim(),
          }),
        });
        setCommitted(response.data.message);
        await onReplaced(response.data.message);
        setOpen(false);
      }
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : dialogMode === 'SWAP'
            ? 'Unable to swap teammate slots.'
            : 'Unable to replace this player.',
      );
      if (dialogMode === 'REPLACE') setPreview(null);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const confirmLabel = committed
    ? 'Refresh teams'
    : dialogMode === 'SWAP'
      ? 'Swap teammate slots'
      : preview
        ? 'Confirm replacement'
        : 'Preview replacement';

  const confirmDisabled =
    !committed &&
    (dialogMode === 'SWAP'
      ? !firstUserId || !secondUserId || firstUserId === secondUserId
      : !preview && (!outgoingUserId || !playerCode.trim()));

  return (
    <>
      <button
        type="button"
        className="theme-secondary-button mt-4 min-h-11 w-full rounded-xl border px-3 text-sm font-semibold"
        onClick={() => {
          setDialogMode('REPLACE');
          setOutgoingUserId(entry.members[0]?.user.id ?? '');
          setFirstUserId(entry.members[0]?.user.id ?? '');
          setSecondUserId(entry.members[1]?.user.id ?? '');
          setPlayerCode('');
          setReason('Player unavailable');
          setPreview(null);
          setError('');
          setCommitted('');
          setOpen(true);
        }}
      >
        {canSwap ? 'Replace / swap players' : 'Replace player'}
      </button>
      <FcDialog
        open={open}
        title={dialogMode === 'SWAP' ? 'Swap teammate slots' : 'Replace tournament player'}
        description={
          dialogMode === 'SWAP'
            ? `Reorder two teammates in ${entry.entryName || 'this entry'} without touching completed match stats.`
            : `Replace a player in ${entry.entryName || 'this entry'} while keeping the exact same slot, group, fixtures and team points.`
        }
        busy={busy}
        confirmLabel={confirmLabel}
        confirmDisabled={confirmDisabled}
        onConfirm={() => void submit()}
        onCancel={() => setOpen(false)}
        className="w-[calc(100%-2rem)] max-w-lg"
      >
        <div className="mt-4 space-y-4">
          {!committed && canSwap ? (
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Player update action">
              <button
                type="button"
                aria-pressed={dialogMode === 'REPLACE'}
                disabled={busy}
                onClick={() => {
                  setDialogMode('REPLACE');
                  setPreview(null);
                  setError('');
                  setReason((prev) => (prev === 'Category / slot reorder' ? '' : prev));
                }}
                className={`min-h-10 rounded-xl border px-3 text-xs font-bold ${
                  dialogMode === 'REPLACE' ? 'theme-primary-button' : 'theme-secondary-button'
                }`}
              >
                Replace player
              </button>
              <button
                type="button"
                aria-pressed={dialogMode === 'SWAP'}
                disabled={busy}
                onClick={() => {
                  setDialogMode('SWAP');
                  setPreview(null);
                  setError('');
                  setReason('Category / slot reorder');
                }}
                className={`min-h-10 rounded-xl border px-3 text-xs font-bold ${
                  dialogMode === 'SWAP' ? 'theme-primary-button' : 'theme-secondary-button'
                }`}
              >
                Swap teammate slots
              </button>
            </div>
          ) : null}

          {committed ? (
            <p role="status" className="theme-secondary-text text-sm">
              {committed}
            </p>
          ) : dialogMode === 'SWAP' ? (
            <>
              <label className="grid gap-2 text-sm font-semibold">
                First teammate
                <select
                  data-initial-focus
                  value={firstUserId}
                  onChange={(event) => {
                    const next = event.target.value;
                    setFirstUserId(next);
                    if (next === secondUserId) {
                      const other = entry.members.find((m) => m.user.id !== next);
                      setSecondUserId(other?.user.id ?? '');
                    }
                  }}
                  disabled={busy}
                  className="theme-input min-h-11 w-full min-w-0 rounded-xl border px-3 text-sm"
                >
                  {entry.members.map((member, index) => (
                    <option key={member.user.id} value={member.user.id}>
                      {memberSlotText(member, index, mode)} · {memberDisplayName(member)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-2 text-sm font-semibold">
                Swap with teammate
                <select
                  value={secondUserId}
                  onChange={(event) => setSecondUserId(event.target.value)}
                  disabled={busy}
                  className="theme-input min-h-11 w-full min-w-0 rounded-xl border px-3 text-sm"
                >
                  {entry.members
                    .filter((member) => member.user.id !== firstUserId)
                    .map((member) => {
                      const idx = entry.members.findIndex((m) => m.user.id === member.user.id);
                      return (
                        <option key={member.user.id} value={member.user.id}>
                          {memberSlotText(member, idx, mode)} · {memberDisplayName(member)}
                        </option>
                      );
                    })}
                </select>
              </label>
              {firstMember && secondMember ? (
                <div className="theme-panel space-y-1.5 rounded-xl border p-3.5 text-sm" aria-label="Swap preview">
                  <p>
                    <strong>{memberDisplayName(firstMember)}</strong>{' '}
                    <span className="theme-muted">moves to</span>{' '}
                    <strong>{memberSlotText(secondMember, secondMemberIndex, mode)}</strong>
                  </p>
                  <p>
                    <strong>{memberDisplayName(secondMember)}</strong>{' '}
                    <span className="theme-muted">moves to</span>{' '}
                    <strong>{memberSlotText(firstMember, firstMemberIndex, mode)}</strong>
                  </p>
                </div>
              ) : null}
              <p className="theme-secondary-text text-xs leading-5">
                {mode === 'DUO'
                  ? 'Updates Captain/Partner order in the team list. Individual Duo match pairings can still be toggled inside each unstarted match.'
                  : 'Upcoming unstarted matches will use these new category/slot matchups. Completed matches and already-saved games stay strictly with the players who played them.'}
              </p>
            </>
          ) : preview ? (
            <>
              <div className="theme-panel space-y-2 rounded-xl border p-4 text-sm" aria-label="Replacement preview">
                <p>
                  <span className="theme-muted">Slot kept:</span>{' '}
                  <strong>
                    {preview.outgoing.slotLabel ?? 'Assigned slot'}
                    {typeof preview.outgoing.slotIndex === 'number' ? ` (Slot ${preview.outgoing.slotIndex + 1})` : ''}
                  </strong>
                </p>
                <p>
                  <span className="theme-muted">Replacing:</span> <strong>{preview.outgoing.name}</strong> ·{' '}
                  {preview.outgoing.playerCode}
                </p>
                <p>
                  <span className="theme-muted">With:</span> <strong>{preview.replacement.name}</strong> ·{' '}
                  {preview.replacement.playerCode}
                </p>
                <p>
                  {preview.entry.groupName || 'Same tournament entry'} · {preview.fixtureCount} fixtures kept ·{' '}
                  {preview.confirmedMatchCount} confirmed results kept
                </p>
                {preview.liveSavedGameCount && preview.liveSavedGameCount > 0 ? (
                  <p className="text-xs text-[var(--theme-primary)]">
                    {preview.liveSavedGameCount} in-progress saved game(s) stay attributed to {preview.outgoing.name}.
                  </p>
                ) : null}
              </div>
              <p className="theme-secondary-text text-sm leading-6">
                {preview.replacement.name} takes this exact slot for upcoming matches. Completed match statistics stay
                with the players who played them.
              </p>
              <label className="grid gap-2 text-sm font-semibold">
                Reason (optional)
                <input
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  maxLength={500}
                  disabled={busy}
                  className="theme-input min-h-11 w-full min-w-0 rounded-xl border px-3 text-sm"
                />
              </label>
              <button
                type="button"
                disabled={busy}
                onClick={() => setPreview(null)}
                className="theme-secondary-button min-h-11 rounded-xl border px-3 text-sm"
              >
                Change player
              </button>
            </>
          ) : (
            <>
              <label className="grid gap-2 text-sm font-semibold">
                Player &amp; slot to replace
                <select
                  data-initial-focus
                  value={outgoingUserId}
                  onChange={(event) => setOutgoingUserId(event.target.value)}
                  disabled={busy}
                  className="theme-input min-h-11 w-full min-w-0 rounded-xl border px-3 text-sm"
                >
                  {entry.members.map((member, index) => (
                    <option key={member.user.id} value={member.user.id}>
                      {memberSlotText(member, index, mode)} · {memberDisplayName(member)} ·{' '}
                      {member.user.player?.playerCode || 'Player'}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-2 text-sm font-semibold">
                Replacement FC ARENA Player ID
                <input
                  value={playerCode}
                  onChange={(event) => setPlayerCode(event.target.value)}
                  maxLength={64}
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={busy}
                  placeholder="FCA-P-000001"
                  className="theme-input min-h-11 w-full min-w-0 rounded-xl border px-3 text-sm"
                />
              </label>
              <p className="theme-secondary-text text-sm leading-6">
                Pick an outside player who joined this league and has no entry in this tournament. To switch two existing
                teammates between categories/slots, use <strong>Swap teammate slots</strong> above.
              </p>
            </>
          )}
          {error ? (
            <p role="alert" className="theme-tone-error rounded-xl border p-3 text-sm">
              {error}
            </p>
          ) : null}
        </div>
      </FcDialog>
    </>
  );
}
