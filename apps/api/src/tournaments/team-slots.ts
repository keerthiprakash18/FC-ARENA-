export const SQUAD_SLOT_STEP_MS = 10_000;

export function squadSlotLabel(slotIndex: number, mode = 'TEAM'): string {
  if (mode === 'DUO') return slotIndex === 0 ? 'Captain' : 'Partner';
  return slotIndex === 0 ? 'Captain' : `Player ${slotIndex}`;
}

export function memberSlotTimestamp(registrationCreatedAt: Date, slotIndex: number): Date {
  return new Date(registrationCreatedAt.getTime() + slotIndex * SQUAD_SLOT_STEP_MS);
}

export function resolveSquadSlots<T extends { userId: string; createdAt?: Date | null }>(
  members: readonly T[],
  registrationCreatedAt?: Date | null,
  registeredByUserId?: string | null,
  teamSize?: number,
): Array<{ member: T; slotIndex: number }> {
  if (!members.length) return [];
  const limit = Math.max(teamSize ?? members.length, members.length);

  if (registrationCreatedAt && members.every((member) => member.createdAt instanceof Date)) {
    const baseMs = registrationCreatedAt.getTime();
    const deltas = members.map((member) =>
      Math.round((member.createdAt!.getTime() - baseMs) / SQUAD_SLOT_STEP_MS),
    );
    const valid =
      deltas.every((delta) => delta >= 0 && delta < limit) &&
      new Set(deltas).size === deltas.length;
    if (valid) {
      return members
        .map((member, idx) => ({ member, slotIndex: deltas[idx]! }))
        .sort((a, b) => a.slotIndex - b.slotIndex);
    }
  }

  const ordered = [...members].sort((a, b) => {
    const aCaptain = registeredByUserId && a.userId === registeredByUserId ? 0 : 1;
    const bCaptain = registeredByUserId && b.userId === registeredByUserId ? 0 : 1;
    if (aCaptain !== bCaptain) return aCaptain - bCaptain;
    const aTime = a.createdAt instanceof Date ? a.createdAt.getTime() : 0;
    const bTime = b.createdAt instanceof Date ? b.createdAt.getTime() : 0;
    if (aTime !== bTime) return aTime - bTime;
    return a.userId.localeCompare(b.userId);
  });

  return ordered.map((member, slotIndex) => ({ member, slotIndex }));
}

export function orderSquadMembers<T extends { userId: string; createdAt?: Date | null }>(
  members: readonly T[],
  registrationCreatedAt?: Date | null,
  registeredByUserId?: string | null,
  teamSize?: number,
): T[] {
  return resolveSquadSlots(members, registrationCreatedAt, registeredByUserId, teamSize).map(
    (entry) => entry.member,
  );
}
