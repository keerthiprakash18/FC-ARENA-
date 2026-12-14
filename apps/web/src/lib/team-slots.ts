export function squadSlotLabel(slotIndex: number, mode = 'TEAM'): string {
  if (mode === 'DUO') return slotIndex === 0 ? 'Captain' : 'Partner';
  return slotIndex === 0 ? 'Captain' : `Player ${slotIndex}`;
}

export function squadMatchupLabel(slotIndex: number, mode = 'TEAM'): string {
  const role = squadSlotLabel(slotIndex, mode);
  return `${role} vs ${role}`;
}
