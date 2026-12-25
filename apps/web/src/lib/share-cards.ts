import QRCode from 'qrcode';

export type ShareCardAspect = 'STORY' | 'SQUARE';

export type ShareCardSpec =
  | {
      kind: 'MATCH_RESULT';
      title: string;
      subtitle: string;
      homeName: string;
      awayName: string;
      homeScore: number;
      awayScore: number;
      badge?: string;
      shareUrl: string;
    }
  | {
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
      shareUrl: string;
    }
  | {
      kind: 'LEADERBOARD';
      title: string;
      subtitle: string;
      metricLabel: string;
      rows: Array<{ position: number; name: string; primary: string; secondary?: string }>;
      shareUrl: string;
    }
  | {
      kind: 'H2H';
      playerAName: string;
      playerBName: string;
      playerAWins: number;
      playerBWins: number;
      draws: number;
      playerAGoals: number;
      playerBGoals: number;
      totalMatches: number;
      shareUrl: string;
    };

const GOLD = '#F5D77A';
const GOLD_DEEP = '#C99B2E';
const INK = '#F8FAFC';
const MUTED = '#A8B8CA';
const PANEL = 'rgba(10, 22, 36, 0.88)';
const LINE = 'rgba(245, 215, 122, 0.28)';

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

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let clipped = text;
  while (clipped.length > 2 && ctx.measureText(`${clipped}…`).width > maxWidth) {
    clipped = clipped.slice(0, -1);
  }
  return `${clipped}…`;
}

function drawBackground(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#040B13');
  grad.addColorStop(0.5, '#0B1A2B');
  grad.addColorStop(1, '#071220');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const glow1 = ctx.createRadialGradient(w * 0.85, h * 0.14, 10, w * 0.85, h * 0.14, w * 0.65);
  glow1.addColorStop(0, 'rgba(212, 175, 55, 0.28)');
  glow1.addColorStop(1, 'rgba(212, 175, 55, 0)');
  ctx.fillStyle = glow1;
  ctx.fillRect(0, 0, w, h);

  const glow2 = ctx.createRadialGradient(w * 0.12, h * 0.88, 10, w * 0.12, h * 0.88, w * 0.58);
  glow2.addColorStop(0, 'rgba(56, 189, 248, 0.18)');
  glow2.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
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
}

function drawBrandHeader(ctx: CanvasRenderingContext2D, w: number, padX: number, topY: number, badgeText: string) {
  drawRoundedRect(ctx, padX, topY, 72, 72, 18);
  const logoGrad = ctx.createLinearGradient(padX, topY, padX + 72, topY + 72);
  logoGrad.addColorStop(0, GOLD);
  logoGrad.addColorStop(1, GOLD_DEEP);
  ctx.fillStyle = logoGrad;
  ctx.fill();

  ctx.fillStyle = '#050C14';
  ctx.font = '900 30px system-ui, -apple-system, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('FC', padX + 36, topY + 38);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = GOLD;
  ctx.font = '800 30px system-ui, -apple-system, Arial, sans-serif';
  ctx.fillText('FC ARENA', padX + 94, topY + 34);
  ctx.fillStyle = MUTED;
  ctx.font = '600 18px system-ui, -apple-system, Arial, sans-serif';
  ctx.fillText('EA FC MOBILE ESPORTS', padX + 94, topY + 61);

  ctx.font = '800 18px system-ui, -apple-system, Arial, sans-serif';
  const pillW = Math.min(ctx.measureText(badgeText).width + 44, 340);
  const pillX = w - padX - pillW;
  drawRoundedRect(ctx, pillX, topY + 12, pillW, 48, 24);
  ctx.fillStyle = 'rgba(245, 215, 122, 0.14)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(245, 215, 122, 0.55)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = GOLD;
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
) {
  const footerY = h - 185;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.24)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, footerY);
  ctx.lineTo(w - padX, footerY);
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = GOLD;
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
): Promise<Blob> {
  const w = 1080;
  const h = aspect === 'STORY' ? 1920 : 1080;
  const padX = 76;
  const topY = aspect === 'STORY' ? 96 : 64;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas rendering is unavailable in this browser.');

  drawBackground(ctx, w, h);

  const badgeText =
    spec.kind === 'MATCH_RESULT'
      ? (spec.badge ?? 'FINAL RESULT')
      : spec.kind === 'PLAYER_CARD'
        ? 'PLAYER CARD'
        : spec.kind === 'H2H'
          ? 'HEAD TO HEAD'
          : 'LEADERBOARD';

  drawBrandHeader(ctx, w, padX, topY, badgeText);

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
    ctx.fillStyle = 'rgba(245, 215, 122, 0.14)';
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
    const cardH = aspect === 'STORY' ? 680 : 510;
    const cardY = contentCenterY - cardH / 2;
    drawRoundedRect(ctx, padX, cardY, w - padX * 2, cardH, 36);
    ctx.fillStyle = PANEL;
    ctx.fill();
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = MUTED;
    ctx.font = '700 24px system-ui, -apple-system, Arial, sans-serif';
    ctx.fillText(`${spec.totalMatches} VERIFIED MEETINGS`, w / 2, cardY + 76);

    ctx.fillStyle = INK;
    ctx.font = '900 44px system-ui, -apple-system, Arial, sans-serif';
    ctx.fillText(truncateText(ctx, spec.playerAName, 340), padX + 225, cardY + 168);
    ctx.fillText(truncateText(ctx, spec.playerBName, 340), w - padX - 225, cardY + 168);

    ctx.fillStyle = GOLD;
    ctx.font = '900 32px system-ui, -apple-system, Arial, sans-serif';
    ctx.fillText('VS', w / 2, cardY + 168);

    const scoreY = cardY + (aspect === 'STORY' ? 350 : 290);
    ctx.fillStyle = '#34D399';
    ctx.font = '900 108px system-ui, -apple-system, Arial, sans-serif';
    ctx.fillText(String(spec.playerAWins), padX + 190, scoreY);
    ctx.fillStyle = MUTED;
    ctx.fillText(String(spec.draws), w / 2, scoreY);
    ctx.fillStyle = '#38BDF8';
    ctx.fillText(String(spec.playerBWins), w - padX - 190, scoreY);

    ctx.fillStyle = MUTED;
    ctx.font = '700 20px system-ui, -apple-system, Arial, sans-serif';
    ctx.fillText('WINS', padX + 190, scoreY + 46);
    ctx.fillText('DRAWS', w / 2, scoreY + 46);
    ctx.fillText('WINS', w - padX - 190, scoreY + 46);

    ctx.fillStyle = GOLD;
    ctx.font = '800 30px system-ui, -apple-system, Arial, sans-serif';
    ctx.fillText(
      `Goals: ${spec.playerAGoals} – ${spec.playerBGoals}`,
      w / 2,
      cardY + cardH - (aspect === 'STORY' ? 110 : 72),
    );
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
      ctx.fillStyle = index === 0 ? 'rgba(245, 215, 122, 0.14)' : PANEL;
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

  await drawFooterWithQr(ctx, w, h, padX, spec.shareUrl);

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
