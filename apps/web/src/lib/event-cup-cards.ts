import { create as createQr } from 'qrcode';
import {
  formatIstShort,
  graphemeInitials,
  resolveEventTheme,
  type EventCupThemeKey,
} from '@/components/event-cup/event-cup-theme';

export type EventCupCardKind = 'ENTRY_PASS' | 'SEMI_FINAL' | 'CHAMPION';

export interface EventCupCardData {
  kind: EventCupCardKind;
  theme: EventCupThemeKey;
  editionLabel: string;
  tournamentName: string;
  displayName: string;
  playerCode: string;
  isVerified?: boolean;
  slotNumber?: number | null;
  waitlistOrder?: number | null;
  slotCap?: number;
  slotsFilled?: number;
  groupName?: string | null;
  maskedGameUid?: string | null;
  record?: { played: number; wins: number; draws: number; losses: number };
  watchUrl?: string;
  startAt?: string | null;
  finalScoreLabel?: string | null;
  prizeLabel?: string | null;
  prizeRefId?: string | null;
  prizeDeliveredAt?: string | null;
  proofVerified?: boolean;
  disclaimerText: string;
  shareUrl: string;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function segmentGraphemes(input: string): string[] {
  const SegmenterCtor = (
    Intl as unknown as {
      Segmenter?: new (
        locales?: string | string[],
        options?: { granularity: 'grapheme' },
      ) => { segment: (input: string) => Iterable<{ segment: string }> };
    }
  ).Segmenter;
  return SegmenterCtor
    ? [...new SegmenterCtor(undefined, { granularity: 'grapheme' }).segment(input)].map((p) => p.segment)
    : [...input];
}

function wrapGraphemes(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const lines: string[] = [];
  let current = '';

  const pushChunk = (word: string) => {
    const next = current ? `${current} ${word}` : word;
    if (ctx.measureText(next).width <= maxWidth) {
      current = next;
      return;
    }
    if (current) lines.push(current);
    // Split oversized single Tamil/English word by grapheme cluster
    const units = segmentGraphemes(word);
    if (ctx.measureText(word).width <= maxWidth) {
      current = word;
      return;
    }
    let slice = '';
    for (const u of units) {
      if (ctx.measureText(slice + u).width <= maxWidth) {
        slice += u;
      } else {
        if (slice) lines.push(slice);
        if (lines.length >= maxLines) break;
        slice = u;
      }
    }
    current = slice;
  };

  for (const word of words) {
    if (lines.length >= maxLines) break;
    pushChunk(word);
  }
  if (current && lines.length < maxLines) lines.push(current);

  if (lines.length === maxLines) {
    const units = segmentGraphemes(lines[maxLines - 1]);
    let last = lines[maxLines - 1];
    while (ctx.measureText(`${last}…`).width > maxWidth && units.length > 2) {
      units.pop();
      last = units.join('').trimEnd();
    }
    if (last !== lines[maxLines - 1]) lines[maxLines - 1] = `${last}…`;
  }
  return lines.slice(0, maxLines);
}

function drawQr(ctx: CanvasRenderingContext2D, url: string, x: number, y: number, size: number) {
  const qr = createQr(url, { errorCorrectionLevel: 'M' });
  const count = qr.modules.size;
  const quiet = 2;
  const cell = Math.floor(size / (count + quiet * 2));
  const drawSize = cell * count;
  const ox = x + Math.floor((size - drawSize) / 2);
  const oy = y + Math.floor((size - drawSize) / 2);

  drawRoundedRect(ctx, x, y, size, size, 18);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();

  ctx.fillStyle = '#0C1722';
  for (let r = 0; r < count; r += 1) {
    for (let c = 0; c < count; c += 1) {
      if (qr.modules.get(r, c)) {
        ctx.fillRect(ox + c * cell, oy + r * cell, cell, cell);
      }
    }
  }
}

/**
 * Renders a 4:5 (1080×1350) Monthly Event Cup PNG card strictly from committed server state.
 * Never embeds email, phone, DOB, or full Game UID.
 */
export async function renderEventCupCardBlob(card: EventCupCardData): Promise<Blob> {
  const W = 1080;
  const H = 1350;
  const pad = 68;
  const innerW = W - pad * 2;
  const theme = resolveEventTheme(card.theme);

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas rendering is unavailable on this device.');

  // Obsidian layered backdrop
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, theme.bg1);
  bg.addColorStop(0.55, theme.bg2);
  bg.addColorStop(1, '#060B12');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const glowTop = ctx.createRadialGradient(W * 0.82, H * 0.16, 12, W * 0.82, H * 0.16, 620);
  glowTop.addColorStop(0, theme.glow);
  glowTop.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glowTop;
  ctx.fillRect(0, 0, W, H);

  const glowBot = ctx.createRadialGradient(W * 0.16, H * 0.82, 12, W * 0.16, H * 0.82, 560);
  glowBot.addColorStop(0, theme.accentSoft);
  glowBot.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glowBot;
  ctx.fillRect(0, 0, W, H);

  // Pitch grid & center circle watermark
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
  ctx.lineWidth = 2;
  for (let x = 0; x <= W; x += 90) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(W / 2, H * 0.44, 180, 0, Math.PI * 2);
  ctx.stroke();

  // Outer metallic card frame
  drawRoundedRect(ctx, 28, 28, W - 56, H - 56, 36);
  ctx.strokeStyle = 'rgba(217, 185, 119, 0.34)';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Header brand lockup (exact "FC ARENA" label)
  drawRoundedRect(ctx, pad, 76, 72, 72, 18);
  const logoGrad = ctx.createLinearGradient(pad, 76, pad + 72, 148);
  logoGrad.addColorStop(0, '#F0D696');
  logoGrad.addColorStop(1, theme.gold);
  ctx.fillStyle = logoGrad;
  ctx.fill();

  ctx.fillStyle = '#0C1722';
  ctx.font = '900 30px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('FC', pad + 36, 114);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = theme.gold;
  ctx.font = '900 30px system-ui, -apple-system, sans-serif';
  ctx.fillText('FC ARENA', pad + 92, 108);
  ctx.fillStyle = '#B9C7D5';
  ctx.font = '700 17px system-ui, -apple-system, sans-serif';
  ctx.fillText('MONTHLY EVENT CUP', pad + 92, 134);

  const badgeText =
    card.kind === 'CHAMPION'
      ? 'PROOF VERIFIED'
      : card.kind === 'SEMI_FINAL'
        ? 'KNOCKOUT HYPE'
        : 'VERIFIED ENTRY';
  ctx.font = '800 17px system-ui, -apple-system, sans-serif';
  const pillW = Math.min(ctx.measureText(badgeText).width + 44, 280);
  drawRoundedRect(ctx, W - pad - pillW, 90, pillW, 44, 22);
  ctx.fillStyle = theme.accentSoft;
  ctx.fill();
  ctx.strokeStyle = theme.accent;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#F8FAFC';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, W - pad - pillW / 2, 113);
  ctx.textBaseline = 'alphabetic';

  // Edition pill
  const edition = `${card.tournamentName.toUpperCase()} · ${card.editionLabel.toUpperCase()}`;
  ctx.font = '800 19px system-ui, -apple-system, sans-serif';
  const edW = Math.min(innerW, ctx.measureText(edition).width + 52);
  drawRoundedRect(ctx, W / 2 - edW / 2, 198, edW, 44, 22);
  ctx.fillStyle = 'rgba(217, 185, 119, 0.14)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(217, 185, 119, 0.42)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = theme.gold;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(edition, W / 2, 221, edW - 28);
  ctx.textBaseline = 'alphabetic';

  // Main center panel
  const panelY = 278;
  const panelH = 740;
  drawRoundedRect(ctx, pad, panelY, innerW, panelH, 34);
  ctx.fillStyle = 'rgba(10, 21, 34, 0.88)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(217, 185, 119, 0.25)';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Grapheme-safe avatar crest (safe for Tamil names!)
  const cx = W / 2;
  const cy = panelY + 148;
  const r = 84;
  ctx.beginPath();
  ctx.arc(cx, cy, r + 10, 0, Math.PI * 2);
  ctx.strokeStyle = theme.gold;
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = theme.accentSoft;
  ctx.fill();
  ctx.strokeStyle = theme.accent;
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '900 58px system-ui, -apple-system, "Nirmala UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    card.kind === 'CHAMPION' ? '🏆' : graphemeInitials(card.displayName),
    cx,
    cy + 3,
  );
  ctx.textBaseline = 'alphabetic';

  // Wrap-safe display name (Tamil + long English safe!)
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '900 52px system-ui, -apple-system, "Nirmala UI", sans-serif';
  const nameLines = wrapGraphemes(ctx, card.displayName, innerW - 96, 2);
  let yCursor = cy + r + 76;
  nameLines.forEach((line) => {
    ctx.fillText(line, cx, yCursor, innerW - 96);
    yCursor += 62;
  });

  // Hero highlight pill based on variant
  yCursor += 10;
  const highlightText =
    card.kind === 'CHAMPION'
      ? `FINAL SCORE  ${card.finalScoreLabel || 'CHAMPION'}`
      : card.kind === 'SEMI_FINAL'
        ? `${card.record?.wins ?? 0}W – ${card.record?.draws ?? 0}D – ${card.record?.losses ?? 0}L`
        : card.slotNumber
          ? `SLOT #${card.slotNumber} / ${card.slotCap ?? 64}`
          : card.waitlistOrder
            ? `WAITLIST #${card.waitlistOrder}`
            : `FREE ENTRY · ${card.slotCap ?? 64} SLOTS`;

  ctx.font = '900 36px system-ui, -apple-system, sans-serif';
  const hlW = Math.min(innerW - 120, Math.max(360, ctx.measureText(highlightText).width + 80));
  drawRoundedRect(ctx, cx - hlW / 2, yCursor, hlW, 74, 20);
  const hlGrad = ctx.createLinearGradient(cx - hlW / 2, yCursor, cx + hlW / 2, yCursor + 74);
  hlGrad.addColorStop(0, '#F0D696');
  hlGrad.addColorStop(1, '#B88E3F');
  ctx.fillStyle = hlGrad;
  ctx.fill();
  ctx.fillStyle = '#0C1722';
  ctx.textBaseline = 'middle';
  ctx.fillText(highlightText, cx, yCursor + 38, hlW - 36);
  ctx.textBaseline = 'alphabetic';
  yCursor += 112;

  // Detail chips row (masked UID only — ZERO PII!)
  if (card.kind === 'CHAMPION') {
    drawRoundedRect(ctx, pad + 56, yCursor, innerW - 112, 118, 22);
    ctx.fillStyle = 'rgba(16, 185, 129, 0.14)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.45)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#6EE7B7';
    ctx.font = '800 22px system-ui, -apple-system, sans-serif';
    ctx.fillText(`Prize Delivered: ${card.prizeLabel || 'Star Pass'}`, cx, yCursor + 44, innerW - 148);

    ctx.fillStyle = '#E2E8F0';
    ctx.font = '700 22px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(
      `REF: ${card.prizeRefId || 'PENDING'}${card.proofVerified ? ' · VERIFIED ✓' : ''}`,
      cx,
      yCursor + 84,
      innerW - 148,
    );
  } else if (card.kind === 'SEMI_FINAL') {
    ctx.fillStyle = '#BAE6FD';
    ctx.font = '800 26px system-ui, -apple-system, sans-serif';
    ctx.fillText('WATCH LIVE MATCHDAY', cx, yCursor + 20);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 24px ui-monospace, SFMono-Regular, monospace';
    const shortWatch = (card.watchUrl || 'https://fcarena.in').replace(/^https?:\/\//, '');
    ctx.fillText(shortWatch, cx, yCursor + 64, innerW - 100);
  } else {
    const chips = [
      card.groupName ? card.groupName.toUpperCase() : 'SOLO CUP',
      `UID ${card.maskedGameUid || '••••'}`,
      'FREE ENTRY',
    ];
    const chipGap = 16;
    const cw = (innerW - 96 - chipGap * 2) / 3;
    chips.forEach((chip, i) => {
      const chx = pad + 48 + i * (cw + chipGap);
      drawRoundedRect(ctx, chx, yCursor, cw, 56, 16);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#E2E8F0';
      ctx.font = '800 19px ui-monospace, SFMono-Regular, monospace';
      ctx.textBaseline = 'middle';
      ctx.fillText(chip, chx + cw / 2, yCursor + 29, cw - 16);
      ctx.textBaseline = 'alphabetic';
    });
    ctx.fillStyle = '#B9C7D5';
    ctx.font = '600 20px system-ui, -apple-system, sans-serif';
    const subMeta = card.startAt
      ? `Starts ${formatIstShort(card.startAt)} · Verified OCR`
      : '24h Match Window (7 AM IST) · Verified OCR';
    ctx.fillText(subMeta, cx, yCursor + 98, innerW - 80);
  }

  // Footer with QR & disclaimer
  const qrSize = 152;
  const footerY = 1072;
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(pad, footerY - 22);
  ctx.lineTo(W - pad, footerY - 22);
  ctx.stroke();

  try {
    const safeUrl = /^https?:\/\//i.test(card.shareUrl) ? card.shareUrl : 'https://fcarena.in/event-cup';
    drawQr(ctx, safeUrl, W - pad - qrSize, footerY, qrSize);
  } catch {
    // Graceful text-only footer if QR fails
  }

  ctx.textAlign = 'left';
  ctx.fillStyle = theme.gold;
  ctx.font = '900 24px system-ui, -apple-system, sans-serif';
  ctx.fillText(card.kind === 'SEMI_FINAL' ? 'SCAN TO WATCH LIVE' : 'SCAN TO JOIN FREE', pad, footerY + 46);

  ctx.fillStyle = '#F8FAFC';
  ctx.font = '800 24px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(card.playerCode, pad, footerY + 90);

  ctx.fillStyle = '#9FB1C2';
  ctx.font = '600 17px system-ui, -apple-system, sans-serif';
  const discLines = wrapGraphemes(ctx, card.disclaimerText, innerW - qrSize - 40, 2);
  discLines.forEach((line, idx) => {
    ctx.fillText(line, pad, footerY + 128 + idx * 24, innerW - qrSize - 40);
  });

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Could not export 4:5 PNG card.'))),
      'image/png',
      1,
    );
  });
}
