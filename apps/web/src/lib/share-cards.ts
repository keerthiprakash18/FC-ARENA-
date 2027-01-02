import QRCode from 'qrcode';

export type ShareCardAspect = 'STORY' | 'SQUARE';

export interface ShareCardTheme {
  id: string;
  accent: string;
  accentDeep: string;
  bgStops: readonly [string, string, string];
  glowPrimary: string;
  glowSecondary: string;
  panel: string;
  line: string;
  badgeFill: string;
  badgeBorder: string;
  frameOuter: string | null;
  frameInner: string | null;
  sheen: boolean;
}

const DEFAULT_SHARE_THEME: ShareCardTheme = {
  id: 'CLASSIC',
  accent: '#7DD3FC',
  accentDeep: '#0EA5E9',
  bgStops: ['#040B13', '#0B1A2B', '#071220'],
  glowPrimary: 'rgba(56, 189, 248, 0.26)',
  glowSecondary: 'rgba(56, 189, 248, 0.18)',
  panel: 'rgba(10, 22, 36, 0.88)',
  line: 'rgba(125, 211, 252, 0.28)',
  badgeFill: 'rgba(125, 211, 252, 0.14)',
  badgeBorder: 'rgba(125, 211, 252, 0.55)',
  frameOuter: null,
  frameInner: null,
  sheen: false,
};

const SHARE_CARD_THEMES: Record<string, ShareCardTheme> = {
  SHARE_EMERALD_GLOW: {
    id: 'SHARE_EMERALD_GLOW',
    accent: '#6EE7B7',
    accentDeep: '#059669',
    bgStops: ['#03110C', '#0D3326', '#051711'],
    glowPrimary: 'rgba(52, 211, 153, 0.28)',
    glowSecondary: 'rgba(16, 185, 129, 0.2)',
    panel: 'rgba(7, 25, 19, 0.9)',
    line: 'rgba(110, 231, 183, 0.34)',
    badgeFill: 'rgba(16, 185, 129, 0.16)',
    badgeBorder: 'rgba(110, 231, 183, 0.6)',
    frameOuter: 'rgba(110, 231, 183, 0.68)',
    frameInner: 'rgba(52, 211, 153, 0.28)',
    sheen: false,
  },
  SHARE_CARBON_NIGHT: {
    id: 'SHARE_CARBON_NIGHT',
    accent: '#E2E8F0',
    accentDeep: '#64748B',
    bgStops: ['#080A0E', '#1C222B', '#0B0E14'],
    glowPrimary: 'rgba(203, 213, 225, 0.2)',
    glowSecondary: 'rgba(148, 163, 184, 0.14)',
    panel: 'rgba(15, 19, 26, 0.92)',
    line: 'rgba(203, 213, 225, 0.3)',
    badgeFill: 'rgba(226, 232, 240, 0.12)',
    badgeBorder: 'rgba(203, 213, 225, 0.52)',
    frameOuter: 'rgba(203, 213, 225, 0.56)',
    frameInner: 'rgba(148, 163, 184, 0.26)',
    sheen: false,
  },
  SHARE_GOLD_FOIL: {
    id: 'SHARE_GOLD_FOIL',
    accent: '#F6CE7A',
    accentDeep: '#B45309',
    bgStops: ['#0E0A04', '#33240C', '#140E05'],
    glowPrimary: 'rgba(246, 206, 122, 0.3)',
    glowSecondary: 'rgba(217, 155, 38, 0.18)',
    panel: 'rgba(22, 16, 7, 0.92)',
    line: 'rgba(246, 206, 122, 0.38)',
    badgeFill: 'rgba(246, 206, 122, 0.16)',
    badgeBorder: 'rgba(246, 206, 122, 0.68)',
    frameOuter: 'rgba(246, 206, 122, 0.82)',
    frameInner: 'rgba(217, 185, 119, 0.38)',
    sheen: true,
  },
  PRESTIGE_GOLD: {
    id: 'PRESTIGE_GOLD',
    accent: '#F6D272',
    accentDeep: '#A16207',
    bgStops: ['#120C04', '#402E0E', '#140E05'],
    glowPrimary: 'rgba(246, 210, 114, 0.38)',
    glowSecondary: 'rgba(255, 240, 190, 0.18)',
    panel: 'rgba(24, 17, 6, 0.94)',
    line: 'rgba(246, 210, 114, 0.48)',
    badgeFill: 'rgba(246, 210, 114, 0.2)',
    badgeBorder: 'rgba(255, 232, 156, 0.8)',
    frameOuter: '#F6D272',
    frameInner: 'rgba(255, 240, 190, 0.48)',
    sheen: true,
  },
};

export function resolveShareCardTheme(shareThemeId?: string | null): ShareCardTheme {
  if (!shareThemeId) return DEFAULT_SHARE_THEME;
  return SHARE_CARD_THEMES[shareThemeId] ?? DEFAULT_SHARE_THEME;
}

interface ShareCardBase {
  shareUrl: string;
  shareThemeId?: string | null;
}

export type ShareCardSpec =
  | (ShareCardBase & {
      kind: 'MATCH_RESULT';
      title: string;
      subtitle: string;
      homeName: string;
      awayName: string;
      homeScore: number;
      awayScore: number;
      badge?: string;
    })
  | (ShareCardBase & {
      kind: 'PLAYER_CARD';
      displayName: string;
      playerCode: string;
      verified?: boolean;
      matches: number;
      wins: number;
      goalsFor: number;
      winRate: number;
      tournaments: number;
      trophies: number;
      form: string[];
    })
  | (ShareCardBase & {
      kind: 'LEADERBOARD';
      title: string;
      subtitle: string;
      metricLabel: string;
      rows: Array<{ position: number; name: string; primary: string; secondary?: string }>;
    })
  | (ShareCardBase & {
      kind: 'H2H';
      playerAName: string;
      playerBName: string;
      playerACode?: string;
      playerBCode?: string;
      playerAAvatar?: string | null;
      playerBAvatar?: string | null;
      playerAVerified?: boolean;
      playerBVerified?: boolean;
      playerAWins: number;
      playerBWins: number;
      draws: number;
      playerAGoals: number;
      playerBGoals: number;
      totalMatches: number;
      cleanSheetsA?: number;
      cleanSheetsB?: number;
      biggestWinA?: string | null;
      biggestWinB?: string | null;
      biggestWinMarginA?: number;
      biggestWinMarginB?: number;
      streakLabel?: string | null;
      form?: Array<'A' | 'B' | 'D'>;
      recentMeetings?: Array<{ label: string; scoreA: number; scoreB: number }>;
    });

const INK = '#F8FAFC';
const MUTED = '#A8B8CA';

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function splitGraphemes(text: string): string[] {
  if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
    return Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text), (part) => part.segment);
  }
  return Array.from(text);
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const graphemes = splitGraphemes(text);
  while (graphemes.length > 2 && ctx.measureText(`${graphemes.join('')}…`).width > maxWidth) {
    graphemes.pop();
  }
  return `${graphemes.join('')}…`;
}

function initialsForCanvas(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'FC';
  if (words.length === 1) return splitGraphemes(words[0]).slice(0, 2).join('').toUpperCase();
  return `${splitGraphemes(words[0])[0] ?? ''}${splitGraphemes(words[1])[0] ?? ''}`.toUpperCase();
}

async function loadAvatarImage(url: string | null | undefined): Promise<HTMLImageElement | null> {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  try {
    return await new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      const timer = window.setTimeout(() => resolve(null), 2500);
      img.onload = () => {
        window.clearTimeout(timer);
        resolve(img);
      };
      img.onerror = () => {
        window.clearTimeout(timer);
        resolve(null);
      };
      img.src = url;
    });
  } catch {
    return null;
  }
}

function drawPlayerPortrait(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  name: string,
  image: HTMLImageElement | null,
  accent: string,
  accentSoft: string,
  isLeader: boolean,
) {
  ctx.save();
  if (isLeader) {
    const aura = ctx.createRadialGradient(cx, cy, radius * 0.7, cx, cy, radius * 1.48);
    aura.addColorStop(0, accentSoft);
    aura.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 1.48, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.beginPath();
  ctx.arc(cx, cy, radius + 6, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(5, 12, 20, 0.92)';
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.lineWidth = isLeader ? 5 : 3;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.clip();

  if (image) {
    const scale = Math.max((radius * 2) / image.width, (radius * 2) / image.height);
    const drawW = image.width * scale;
    const drawH = image.height * scale;
    ctx.drawImage(image, cx - drawW / 2, cy - drawH / 2, drawW, drawH);
  } else {
    const bg = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
    bg.addColorStop(0, accentSoft);
    bg.addColorStop(1, '#091829');
    ctx.fillStyle = bg;
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);

    ctx.fillStyle = INK;
    ctx.font = `900 ${Math.round(radius * 0.72)}px system-ui, -apple-system, Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(initialsForCanvas(name), cx, cy + 3);
  }
  ctx.restore();
}

function drawSplitComparisonRow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  label: string,
  leftDisplay: string,
  rightDisplay: string,
  leftVal: number,
  rightVal: number,
  compact: boolean,
) {
  const rowH = compact ? 52 : 60;
  const barY = y + (compact ? 36 : 40);
  const barH = compact ? 8 : 9;
  const total = Math.max(leftVal + rightVal, 0);
  const leftFrac = total > 0 ? leftVal / total : 0.5;
  const leftW = Math.max(6, Math.round((width - 4) * leftFrac));
  const rightW = Math.max(6, width - 4 - leftW);

  ctx.textBaseline = 'alphabetic';
  ctx.font = `900 ${compact ? 25 : 29}px system-ui, -apple-system, Arial, sans-serif`;
  ctx.fillStyle = leftVal > rightVal ? '#34D399' : INK;
  ctx.textAlign = 'left';
  ctx.fillText(leftDisplay, x, y + (compact ? 24 : 26));

  ctx.fillStyle = rightVal > leftVal ? '#38BDF8' : INK;
  ctx.textAlign = 'right';
  ctx.fillText(rightDisplay, x + width, y + (compact ? 24 : 26));

  ctx.fillStyle = MUTED;
  ctx.font = `800 ${compact ? 15 : 16}px system-ui, -apple-system, Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText(label, x + width / 2, y + (compact ? 22 : 24));

  drawRoundedRect(ctx, x, barY, leftW, barH, barH / 2);
  ctx.fillStyle = leftVal >= rightVal && total > 0 ? '#34D399' : 'rgba(52, 211, 153, 0.35)';
  ctx.fill();

  drawRoundedRect(ctx, x + leftW + 4, barY, rightW, barH, barH / 2);
  ctx.fillStyle = rightVal >= leftVal && total > 0 ? '#38BDF8' : 'rgba(56, 189, 248, 0.35)';
  ctx.fill();

  return y + rowH + (compact ? 8 : 12);
}

function drawBackground(ctx: CanvasRenderingContext2D, w: number, h: number, theme: ShareCardTheme) {
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, theme.bgStops[0]);
  grad.addColorStop(0.5, theme.bgStops[1]);
  grad.addColorStop(1, theme.bgStops[2]);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const glow1 = ctx.createRadialGradient(w * 0.85, h * 0.14, 10, w * 0.85, h * 0.14, w * 0.65);
  glow1.addColorStop(0, theme.glowPrimary);
  glow1.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow1;
  ctx.fillRect(0, 0, w, h);

  const glow2 = ctx.createRadialGradient(w * 0.12, h * 0.88, 10, w * 0.12, h * 0.88, w * 0.58);
  glow2.addColorStop(0, theme.glowSecondary);
  glow2.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = theme.sheen ? 'rgba(246, 206, 122, 0.055)' : 'rgba(255, 255, 255, 0.04)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= w; x += 90) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 0; y <= h; y += 90) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  if (theme.frameOuter) {
    ctx.save();
    drawRoundedRect(ctx, 26, 26, w - 52, h - 52, 34);
    ctx.strokeStyle = theme.frameOuter;
    ctx.lineWidth = theme.id === 'PRESTIGE_GOLD' ? 5 : 3.5;
    ctx.stroke();
    if (theme.frameInner) {
      drawRoundedRect(ctx, 40, 40, w - 80, h - 80, 26);
      ctx.strokeStyle = theme.frameInner;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawBrandHeader(
  ctx: CanvasRenderingContext2D,
  w: number,
  padX: number,
  topY: number,
  badgeText: string,
  theme: ShareCardTheme,
) {
  drawRoundedRect(ctx, padX, topY, 72, 72, 18);
  const logoGrad = ctx.createLinearGradient(padX, topY, padX + 72, topY + 72);
  logoGrad.addColorStop(0, theme.accent);
  logoGrad.addColorStop(1, theme.accentDeep);
  ctx.fillStyle = logoGrad;
  ctx.fill();

  ctx.fillStyle = '#050C14';
  ctx.font = '900 30px system-ui, -apple-system, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('FC', padX + 36, topY + 38);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = theme.accent;
  ctx.font = '800 30px system-ui, -apple-system, Arial, sans-serif';
  ctx.fillText('FC ARENA', padX + 94, topY + 34);
  ctx.fillStyle = MUTED;
  ctx.font = '600 18px system-ui, -apple-system, Arial, sans-serif';
  ctx.fillText('EA FC MOBILE ESPORTS', padX + 94, topY + 61);

  ctx.font = '800 18px system-ui, -apple-system, Arial, sans-serif';
  const pillW = Math.min(ctx.measureText(badgeText).width + 44, 340);
  const pillX = w - padX - pillW;
  drawRoundedRect(ctx, pillX, topY + 12, pillW, 48, 24);
  ctx.fillStyle = theme.badgeFill;
  ctx.fill();
  ctx.strokeStyle = theme.badgeBorder;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = theme.accent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, pillX + pillW / 2, topY + 37);
  ctx.textBaseline = 'alphabetic';
}

async function drawFooterWithQr(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  padX: number,
  shareUrl: string,
  theme: ShareCardTheme,
) {
  const footerY = h - 185;
  ctx.strokeStyle = theme.frameInner ?? 'rgba(148, 163, 184, 0.24)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, footerY);
  ctx.lineTo(w - padX, footerY);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = theme.accent;
  ctx.font = '800 26px system-ui, -apple-system, Arial, sans-serif';
  ctx.fillText('Play. Compete. Belong.', padX, footerY + 66);

  ctx.fillStyle = MUTED;
  ctx.font = '600 22px system-ui, -apple-system, Arial, sans-serif';
  const cleanUrl = shareUrl.replace(/^https?:\/\//, '');
  ctx.fillText(truncateText(ctx, cleanUrl, w - padX * 2 - 150), padX, footerY + 108);

  ctx.fillStyle = '#CBD5E1';
  ctx.font = '600 18px system-ui, -apple-system, Arial, sans-serif';
  ctx.fillText('Scan QR or visit fcarena.in', padX, footerY + 142);

  try {
    const qrDataUrl = await QRCode.toDataURL(shareUrl, {
      margin: 1,
      width: 120,
      color: { dark: '#050C14', light: '#F8FAFC' },
    });
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = qrDataUrl;
    });
    const qrSize = 112;
    const qrX = w - padX - qrSize;
    const qrY = footerY + 34;
    drawRoundedRect(ctx, qrX - 8, qrY - 8, qrSize + 16, qrSize + 16, 16);
    ctx.fillStyle = '#F8FAFC';
    ctx.fill();
    ctx.drawImage(img, qrX, qrY, qrSize, qrSize);
  } catch {
    // QR is progressive enhancement; card still renders cleanly without it.
  }
}

export async function renderShareCardBlob(
  spec: ShareCardSpec,
  aspect: ShareCardAspect = 'STORY',
  options?: { shareThemeId?: string | null },
): Promise<Blob> {
  const w = 1080;
  const h = aspect === 'STORY' ? 1920 : 1080;
  const padX = 76;
  const topY = aspect === 'STORY' ? 96 : 64;

  const theme = resolveShareCardTheme(options?.shareThemeId ?? spec.shareThemeId ?? null);
  const GOLD = theme.accent;
  const PANEL = theme.panel;
  const LINE = theme.line;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas rendering is unavailable in this browser.');

  drawBackground(ctx, w, h, theme);

  const badgeText =
    spec.kind === 'MATCH_RESULT'
      ? (spec.badge ?? 'FINAL RESULT')
      : spec.kind === 'PLAYER_CARD'
        ? 'PLAYER CARD'
        : spec.kind === 'H2H'
          ? 'HEAD TO HEAD'
          : 'LEADERBOARD';

  drawBrandHeader(ctx, w, padX, topY, badgeText, theme);

  const contentCenterY = aspect === 'STORY' ? 910 : 500;

  if (spec.kind === 'MATCH_RESULT') {
    ctx.textAlign = 'center';
    ctx.fillStyle = GOLD;
    ctx.font = '800 26px system-ui, -apple-system, Arial, sans-serif';
    ctx.fillText(truncateText(ctx, spec.title.toUpperCase(), w - padX * 2), w / 2, contentCenterY - 235);
    ctx.fillStyle = MUTED;
    ctx.font = '600 24px system-ui, -apple-system, Arial, sans-serif';
    ctx.fillText(truncateText(ctx, spec.subtitle, w - padX * 2), w / 2, contentCenterY - 190);

    const cardH = 340;
    const cardY = contentCenterY - cardH / 2 + 20;
    drawRoundedRect(ctx, padX, cardY, w - padX * 2, cardH, 34);
    ctx.fillStyle = PANEL;
    ctx.fill();
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = INK;
    ctx.font = '800 42px system-ui, -apple-system, Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(truncateText(ctx, spec.homeName, 310), padX + 190, cardY + 145);
    ctx.fillText(truncateText(ctx, spec.awayName, 310), w - padX - 190, cardY + 145);

    ctx.fillStyle = MUTED;
    ctx.font = '700 18px system-ui, -apple-system, Arial, sans-serif';
    ctx.fillText('HOME', padX + 190, cardY + 192);
    ctx.fillText('AWAY', w - padX - 190, cardY + 192);

    drawRoundedRect(ctx, w / 2 - 135, cardY + 86, 270, 148, 28);
    ctx.fillStyle = theme.badgeFill;
    ctx.fill();
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = GOLD;
    ctx.font = '900 84px system-ui, -apple-system, Arial, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${spec.homeScore} - ${spec.awayScore}`, w / 2, cardY + 163);
    ctx.textBaseline = 'alphabetic';

    ctx.fillStyle = '#34D399';
    ctx.font = '700 22px system-ui, -apple-system, Arial, sans-serif';
    ctx.fillText('VERIFIED ON FC ARENA', w / 2, cardY + 292);
  } else if (spec.kind === 'PLAYER_CARD') {
    const cardH = aspect === 'STORY' ? 760 : 540;
    const cardY = contentCenterY - cardH / 2;
    drawRoundedRect(ctx, padX, cardY, w - padX * 2, cardH, 36);
    ctx.fillStyle = PANEL;
    ctx.fill();
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = GOLD;
    ctx.font = '800 22px system-ui, -apple-system, Arial, sans-serif';
    ctx.fillText(spec.verified ? `${spec.playerCode} · VERIFIED` : spec.playerCode, w / 2, cardY + 88);

    ctx.fillStyle = INK;
    ctx.font = '900 62px system-ui, -apple-system, Arial, sans-serif';
    ctx.fillText(truncateText(ctx, spec.displayName, w - padX * 2 - 80), w / 2, cardY + 166);

    const stats = [
      ['MATCHES', String(spec.matches)],
      ['WINS', String(spec.wins)],
      ['WIN RATE', `${spec.winRate}%`],
      ['GOALS', String(spec.goalsFor)],
      ['TOURNAMENTS', String(spec.tournaments)],
      ['TROPHIES', String(spec.trophies)],
    ];

    const gridTop = cardY + (aspect === 'STORY' ? 245 : 225);
    const cols = 3;
    const cellW = (w - padX * 2 - 96 - 32) / cols;
    const cellH = aspect === 'STORY' ? 165 : 118;

    stats.forEach(([label, val], idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = padX + 48 + col * (cellW + 16);
      const y = gridTop + row * (cellH + 18);
      drawRoundedRect(ctx, x, y, cellW, cellH, 22);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = GOLD;
      ctx.font = `900 ${aspect === 'STORY' ? 54 : 44}px system-ui, -apple-system, Arial, sans-serif`;
      ctx.fillText(val, x + cellW / 2, y + (aspect === 'STORY' ? 92 : 64));
      ctx.fillStyle = MUTED;
      ctx.font = '700 18px system-ui, -apple-system, Arial, sans-serif';
      ctx.fillText(label, x + cellW / 2, y + (aspect === 'STORY' ? 132 : 98));
    });

    if (spec.form.length > 0) {
      const formY = cardY + cardH - (aspect === 'STORY' ? 88 : 54);
      const pillSize = 48;
      const gap = 14;
      const totalW = spec.form.length * pillSize + (spec.form.length - 1) * gap;
      let startX = w / 2 - totalW / 2;
      for (const outcome of spec.form.slice(0, 5)) {
        drawRoundedRect(ctx, startX, formY - pillSize / 2, pillSize, pillSize, 12);
        ctx.fillStyle =
          outcome === 'W'
            ? 'rgba(16, 185, 129, 0.25)'
            : outcome === 'L'
              ? 'rgba(244, 63, 94, 0.25)'
              : 'rgba(148, 163, 184, 0.25)';
        ctx.fill();
        ctx.fillStyle = outcome === 'W' ? '#34D399' : outcome === 'L' ? '#FB7185' : '#CBD5E1';
        ctx.font = '800 22px system-ui, -apple-system, Arial, sans-serif';
        ctx.textBaseline = 'middle';
        ctx.fillText(outcome, startX + pillSize / 2, formY + 1);
        ctx.textBaseline = 'alphabetic';
        startX += pillSize + gap;
      }
    }
  } else if (spec.kind === 'H2H') {
    const isStory = aspect === 'STORY';
    const [avatarA, avatarB] = await Promise.all([
      loadAvatarImage(spec.playerAAvatar),
      loadAvatarImage(spec.playerBAvatar),
    ]);

    // Rivalry dual stadium spotlight overlay
    const leftSpot = ctx.createRadialGradient(w * 0.2, h * 0.3, 18, w * 0.2, h * 0.3, w * 0.62);
    leftSpot.addColorStop(0, 'rgba(16, 185, 129, 0.24)');
    leftSpot.addColorStop(1, 'rgba(16, 185, 129, 0)');
    ctx.fillStyle = leftSpot;
    ctx.fillRect(0, 0, w, h);

    const rightSpot = ctx.createRadialGradient(w * 0.8, h * 0.3, 18, w * 0.8, h * 0.3, w * 0.62);
    rightSpot.addColorStop(0, 'rgba(56, 189, 248, 0.26)');
    rightSpot.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = rightSpot;
    ctx.fillRect(0, 0, w, h);

    // Subtle stadium center pitch circle watermark
    ctx.save();
    ctx.strokeStyle = theme.frameInner ?? 'rgba(125, 211, 252, 0.08)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(w / 2, isStory ? 590 : 340, isStory ? 185 : 130, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    const matches = Math.max(spec.totalMatches, 0);
    const winPctA = matches > 0 ? Math.round((spec.playerAWins / matches) * 100) : 0;
    const winPctB = matches > 0 ? Math.round((spec.playerBWins / matches) * 100) : 0;
    const drawPct = matches > 0 ? Math.max(0, 100 - winPctA - winPctB) : 0;
    const avgA = matches > 0 ? (spec.playerAGoals / matches).toFixed(1) : '0.0';
    const avgB = matches > 0 ? (spec.playerBGoals / matches).toFixed(1) : '0.0';
    const aLeads = spec.playerAWins > spec.playerBWins;
    const bLeads = spec.playerBWins > spec.playerAWins;

    const topMetaY = isStory ? 236 : 154;
    const metaLabel = `${matches} VERIFIED CAREER ${matches === 1 ? 'MEETING' : 'MEETINGS'}`;
    ctx.font = '800 20px system-ui, -apple-system, Arial, sans-serif';
    const metaW = Math.min(ctx.measureText(metaLabel).width + 64, w - padX * 2);
    drawRoundedRect(ctx, w / 2 - metaW / 2, topMetaY - 22, metaW, 44, 22);
    ctx.fillStyle = 'rgba(8, 22, 38, 0.9)';
    ctx.fill();
    ctx.strokeStyle = theme.line;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#BAE6FD';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(metaLabel, w / 2, topMetaY);
    ctx.textBaseline = 'alphabetic';

    // Hero Main Broadcast Container
    const cardY = isStory ? 290 : 186;
    const cardH = isStory ? 1370 : 684;
    drawRoundedRect(ctx, padX, cardY, w - padX * 2, cardH, 38);
    const panelGrad = ctx.createLinearGradient(padX, cardY, padX, cardY + cardH);
    panelGrad.addColorStop(0, 'rgba(10, 24, 42, 0.92)');
    panelGrad.addColorStop(1, 'rgba(5, 13, 24, 0.96)');
    ctx.fillStyle = panelGrad;
    ctx.fill();
    ctx.strokeStyle = theme.line;
    ctx.lineWidth = 3;
    ctx.stroke();

    // Accent split top stroke (emerald left, sky right)
    ctx.save();
    drawRoundedRect(ctx, padX + 4, cardY + 2, w - padX * 2 - 8, 8, 4);
    const topStroke = ctx.createLinearGradient(padX, cardY, w - padX, cardY);
    topStroke.addColorStop(0, '#34D399');
    topStroke.addColorStop(0.5, '#7DD3FC');
    topStroke.addColorStop(1, '#38BDF8');
    ctx.fillStyle = topStroke;
    ctx.fill();
    ctx.restore();

    // Player Portraits & VS Shield
    const avatarR = isStory ? 76 : 48;
    const avatarY = cardY + (isStory ? 148 : 88);
    const leftCX = padX + (isStory ? 200 : 195);
    const rightCX = w - padX - (isStory ? 200 : 195);

    drawPlayerPortrait(ctx, leftCX, avatarY, avatarR, spec.playerAName, avatarA, '#34D399', 'rgba(16, 185, 129, 0.36)', aLeads);
    drawPlayerPortrait(ctx, rightCX, avatarY, avatarR, spec.playerBName, avatarB, '#38BDF8', 'rgba(56, 189, 248, 0.36)', bLeads);

    // Leader / Level Badge
    if (aLeads || bLeads) {
      const leadCX = aLeads ? leftCX : rightCX;
      const leadColor = aLeads ? '#34D399' : '#38BDF8';
      drawRoundedRect(ctx, leadCX - 66, avatarY - avatarR - 30, 132, 32, 16);
      ctx.fillStyle = leadColor;
      ctx.fill();
      ctx.fillStyle = '#04121B';
      ctx.font = '900 15px system-ui, -apple-system, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('LEADING', leadCX, avatarY - avatarR - 14);
      ctx.textBaseline = 'alphabetic';
    } else if (matches > 0) {
      drawRoundedRect(ctx, w / 2 - 76, avatarY - (isStory ? 102 : 76), 152, 32, 16);
      ctx.fillStyle = theme.badgeFill;
      ctx.fill();
      ctx.strokeStyle = theme.badgeBorder;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#BAE6FD';
      ctx.font = '900 15px system-ui, -apple-system, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('ALL SQUARE', w / 2, avatarY - (isStory ? 86 : 60));
      ctx.textBaseline = 'alphabetic';
    }

    // Center VS diamond shield
    const vsSize = isStory ? 44 : 34;
    ctx.save();
    ctx.translate(w / 2, avatarY);
    ctx.rotate(Math.PI / 4);
    drawRoundedRect(ctx, -vsSize, -vsSize, vsSize * 2, vsSize * 2, 16);
    const vsGrad = ctx.createLinearGradient(-vsSize, -vsSize, vsSize, vsSize);
    vsGrad.addColorStop(0, '#0C2438');
    vsGrad.addColorStop(1, '#071525');
    ctx.fillStyle = vsGrad;
    ctx.fill();
    ctx.strokeStyle = GOLD;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = '#BAE6FD';
    ctx.font = `900 ${isStory ? 30 : 24}px system-ui, -apple-system, Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('VS', w / 2, avatarY + 2);
    ctx.textBaseline = 'alphabetic';

    // Names & Codes
    const nameY = avatarY + avatarR + (isStory ? 54 : 34);
    ctx.fillStyle = INK;
    ctx.font = `900 ${isStory ? 36 : 28}px system-ui, -apple-system, Arial, sans-serif`;
    ctx.fillText(truncateText(ctx, spec.playerAName, 310), leftCX, nameY);
    ctx.fillText(truncateText(ctx, spec.playerBName, 310), rightCX, nameY);

    ctx.fillStyle = MUTED;
    ctx.font = `700 ${isStory ? 18 : 15}px ui-monospace, SFMono-Regular, monospace`;
    const codeALabel = `${spec.playerACode ?? 'PLAYER A'}${spec.playerAVerified ? ' ✓' : ''}`;
    const codeBLabel = `${spec.playerBCode ?? 'PLAYER B'}${spec.playerBVerified ? ' ✓' : ''}`;
    ctx.fillText(codeALabel, leftCX, nameY + (isStory ? 30 : 24));
    ctx.fillText(codeBLabel, rightCX, nameY + (isStory ? 30 : 24));

    // Scoreboard W-D-W Glass Trio
    const triY = nameY + (isStory ? 66 : 40);
    const triH = isStory ? 174 : 112;
    const innerPad = 48;
    const triGap = 20;
    const triW = (w - padX * 2 - innerPad * 2 - triGap * 2) / 3;
    const triItems = [
      { value: spec.playerAWins, label: 'WINS', color: '#34D399', border: 'rgba(52, 211, 153, 0.45)', bg: 'rgba(16, 185, 129, 0.12)' },
      { value: spec.draws, label: 'DRAWS', color: '#E2E8F0', border: 'rgba(148, 163, 184, 0.30)', bg: 'rgba(148, 163, 184, 0.08)' },
      { value: spec.playerBWins, label: 'WINS', color: '#38BDF8', border: 'rgba(56, 189, 248, 0.45)', bg: 'rgba(56, 189, 248, 0.12)' },
    ];
    triItems.forEach((item, idx) => {
      const tx = padX + innerPad + idx * (triW + triGap);
      drawRoundedRect(ctx, tx, triY, triW, triH, 24);
      ctx.fillStyle = item.bg;
      ctx.fill();
      ctx.strokeStyle = item.border;
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.fillStyle = item.color;
      ctx.font = `900 ${isStory ? 84 : 58}px system-ui, -apple-system, Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(String(item.value), tx + triW / 2, triY + (isStory ? 104 : 72));
      ctx.fillStyle = '#CBD5E1';
      ctx.font = `800 ${isStory ? 18 : 15}px system-ui, -apple-system, Arial, sans-serif`;
      ctx.fillText(item.label, tx + triW / 2, triY + (isStory ? 142 : 98));
    });

    // Proportional Dominance Bar
    const barX = padX + innerPad;
    const barFullW = w - padX * 2 - innerPad * 2;
    const domY = triY + triH + (isStory ? 44 : 22);
    const domH = isStory ? 22 : 16;
    drawRoundedRect(ctx, barX, domY, barFullW, domH, domH / 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.fill();
    if (matches > 0) {
      let curX = barX;
      const segs: Array<[number, string]> = [
        [spec.playerAWins / matches, '#34D399'],
        [spec.draws / matches, '#94A3B8'],
        [spec.playerBWins / matches, '#38BDF8'],
      ];
      segs.forEach(([frac, color]) => {
        if (frac <= 0) return;
        const sw = Math.max(10, Math.round(barFullW * frac));
        drawRoundedRect(ctx, curX, domY, Math.min(sw, barX + barFullW - curX), domH, domH / 2);
        ctx.fillStyle = color;
        ctx.fill();
        curX += sw;
      });
    }
    ctx.font = `800 ${isStory ? 18 : 15}px system-ui, -apple-system, Arial, sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#6EE7B7';
    ctx.fillText(`${winPctA}% WIN`, barX, domY + domH + (isStory ? 28 : 22));
    ctx.textAlign = 'center';
    ctx.fillStyle = '#CBD5E1';
    ctx.fillText(`${drawPct}% DRAW`, w / 2, domY + domH + (isStory ? 28 : 22));
    ctx.textAlign = 'right';
    ctx.fillStyle = '#7DD3FC';
    ctx.fillText(`${winPctB}% WIN`, barX + barFullW, domY + domH + (isStory ? 28 : 22));

    // Opta-Style Split Comparison Stats
    let rowY = domY + domH + (isStory ? 70 : 42);
    rowY = drawSplitComparisonRow(ctx, barX, rowY, barFullW, 'GOALS SCORED', String(spec.playerAGoals), String(spec.playerBGoals), spec.playerAGoals, spec.playerBGoals, !isStory);
    rowY = drawSplitComparisonRow(ctx, barX, rowY, barFullW, 'AVG GOALS / MATCH', avgA, avgB, Number(avgA), Number(avgB), !isStory);
    if (isStory) {
      if (spec.cleanSheetsA !== undefined && spec.cleanSheetsB !== undefined) {
        rowY = drawSplitComparisonRow(ctx, barX, rowY, barFullW, 'CLEAN SHEETS', String(spec.cleanSheetsA), String(spec.cleanSheetsB), spec.cleanSheetsA, spec.cleanSheetsB, false);
      }
      if (spec.biggestWinA || spec.biggestWinB) {
        rowY = drawSplitComparisonRow(
          ctx,
          barX,
          rowY,
          barFullW,
          'BIGGEST WIN',
          spec.biggestWinA ?? '—',
          spec.biggestWinB ?? '—',
          spec.biggestWinMarginA ?? (spec.biggestWinA ? 1 : 0),
          spec.biggestWinMarginB ?? (spec.biggestWinB ? 1 : 0),
          false,
        );
      }
    }

    // Recent Form Strip
    if (spec.form && spec.form.length > 0) {
      const formTop = rowY + (isStory ? 26 : 8);
      ctx.textAlign = 'center';
      ctx.fillStyle = MUTED;
      ctx.font = `800 ${isStory ? 17 : 14}px system-ui, -apple-system, Arial, sans-serif`;
      const headerLabel = spec.streakLabel ? `RECENT FORM  ·  ${spec.streakLabel.toUpperCase()}` : 'RECENT FORM (LATEST FIRST)';
      ctx.fillText(headerLabel, w / 2, formTop + 14);

      const pillSize = isStory ? 50 : 34;
      const gap = 14;
      const shown = spec.form.slice(0, 5);
      const totalFormW = shown.length * pillSize + (shown.length - 1) * gap;
      let fx = w / 2 - totalFormW / 2;
      const fy = formTop + (isStory ? 34 : 24);
      shown.forEach((outcome) => {
        drawRoundedRect(ctx, fx, fy, pillSize, pillSize, 12);
        ctx.fillStyle =
          outcome === 'A'
            ? 'rgba(16, 185, 129, 0.24)'
            : outcome === 'B'
              ? 'rgba(56, 189, 248, 0.24)'
              : 'rgba(148, 163, 184, 0.24)';
        ctx.fill();
        ctx.strokeStyle =
          outcome === 'A' ? '#34D399' : outcome === 'B' ? '#38BDF8' : '#94A3B8';
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.fillStyle = outcome === 'A' ? '#6EE7B7' : outcome === 'B' ? '#BAE6FD' : '#E2E8F0';
        ctx.font = `900 ${isStory ? 22 : 18}px system-ui, -apple-system, Arial, sans-serif`;
        ctx.textBaseline = 'middle';
        ctx.fillText(outcome === 'D' ? 'D' : outcome === 'A' ? 'A' : 'B', fx + pillSize / 2, fy + pillSize / 2 + 1);
        ctx.textBaseline = 'alphabetic';
        fx += pillSize + gap;
      });
      rowY = fy + pillSize + 24;
    }

    // Story Bonus: Latest Verified Meetings List
    if (isStory && spec.recentMeetings && spec.recentMeetings.length > 0 && rowY + 170 < cardY + cardH) {
      const mTop = rowY + 14;
      ctx.textAlign = 'left';
      ctx.fillStyle = GOLD;
      ctx.font = '800 17px system-ui, -apple-system, Arial, sans-serif';
      ctx.fillText('LATEST VERIFIED MEETINGS', barX, mTop);

      spec.recentMeetings.slice(0, 3).forEach((meeting, idx) => {
        const my = mTop + 18 + idx * 66;
        if (my + 54 > cardY + cardH - 52) return;
        drawRoundedRect(ctx, barX, my, barFullW, 54, 15);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.textAlign = 'left';
        ctx.fillStyle = '#CBD5E1';
        ctx.font = '700 21px system-ui, -apple-system, Arial, sans-serif';
        ctx.textBaseline = 'middle';
        ctx.fillText(truncateText(ctx, meeting.label, barFullW - 190), barX + 24, my + 28);

        const scoreColor =
          meeting.scoreA > meeting.scoreB
            ? '#34D399'
            : meeting.scoreB > meeting.scoreA
              ? '#38BDF8'
              : '#E2E8F0';
        ctx.textAlign = 'right';
        ctx.fillStyle = scoreColor;
        ctx.font = '900 26px ui-monospace, SFMono-Regular, monospace';
        ctx.fillText(`${meeting.scoreA} – ${meeting.scoreB}`, barX + barFullW - 24, my + 28);
        ctx.textBaseline = 'alphabetic';
      });
    }

    // Verified ribbon bottom of main card
    ctx.textAlign = 'center';
    ctx.fillStyle = '#34D399';
    ctx.font = `800 ${isStory ? 18 : 14}px system-ui, -apple-system, Arial, sans-serif`;
    ctx.fillText('● VERIFIED HEAD-TO-HEAD RECORD · FC ARENA', w / 2, cardY + cardH - (isStory ? 34 : 18));
  } else {
    ctx.textAlign = 'center';
    ctx.fillStyle = GOLD;
    ctx.font = '800 26px system-ui, -apple-system, Arial, sans-serif';
    ctx.fillText(truncateText(ctx, spec.title.toUpperCase(), w - padX * 2), w / 2, contentCenterY - (aspect === 'STORY' ? 350 : 275));
    ctx.fillStyle = MUTED;
    ctx.font = '600 24px system-ui, -apple-system, Arial, sans-serif';
    ctx.fillText(truncateText(ctx, spec.subtitle, w - padX * 2), w / 2, contentCenterY - (aspect === 'STORY' ? 305 : 235));

    const visibleRows = spec.rows.slice(0, 5);
    const rowH = aspect === 'STORY' ? 116 : 86;
    const gap = 16;
    const listTop = contentCenterY - (aspect === 'STORY' ? 245 : 195);

    visibleRows.forEach((row, index) => {
      const y = listTop + index * (rowH + gap);
      drawRoundedRect(ctx, padX, y, w - padX * 2, rowH, 24);
      ctx.fillStyle = index === 0 ? theme.badgeFill : PANEL;
      ctx.fill();
      ctx.strokeStyle = index === 0 ? GOLD : 'rgba(148, 163, 184, 0.22)';
      ctx.lineWidth = index === 0 ? 3 : 2;
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.fillStyle = index === 0 ? GOLD : '#CBD5E1';
      ctx.font = '900 34px system-ui, -apple-system, Arial, sans-serif';
      ctx.fillText(`#${row.position}`, padX + 34, y + rowH / 2 + 11);

      ctx.fillStyle = INK;
      ctx.font = '800 32px system-ui, -apple-system, Arial, sans-serif';
      ctx.fillText(truncateText(ctx, row.name, 520), padX + 128, y + rowH / 2 + (row.secondary ? 0 : 11));

      if (row.secondary) {
        ctx.fillStyle = MUTED;
        ctx.font = '600 20px system-ui, -apple-system, Arial, sans-serif';
        ctx.fillText(truncateText(ctx, row.secondary, 520), padX + 128, y + rowH / 2 + 30);
      }

      ctx.textAlign = 'right';
      ctx.fillStyle = GOLD;
      ctx.font = '900 30px system-ui, -apple-system, Arial, sans-serif';
      ctx.fillText(row.primary, w - padX - 34, y + rowH / 2 + 11);
    });
  }

  await drawFooterWithQr(ctx, w, h, padX, spec.shareUrl, theme);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Could not export share image.'));
      },
      'image/png',
      1,
    );
  });
}
