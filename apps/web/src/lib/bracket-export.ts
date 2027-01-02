import QRCode from 'qrcode';
import { BRACKET_CARD, bracketEntryName, layoutPlayoffBracket } from '@/lib/playoff-bracket';

type BracketLayout = ReturnType<typeof layoutPlayoffBracket>;

function roundRect(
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

function clipText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  const graphemes = splitGraphemes(text);
  while (graphemes.length > 2 && ctx.measureText(`${graphemes.join('')}…`).width > maxW) {
    graphemes.pop();
  }
  return `${graphemes.join('')}…`;
}

export async function exportPlayoffBracketPng({
  graph,
  tournamentName,
  subtitle,
  championName,
  shareUrl,
}: {
  graph: BracketLayout;
  tournamentName: string;
  subtitle: string;
  championName?: string | null;
  shareUrl: string;
}): Promise<Blob> {
  const padX = 56;
  const headerH = 148;
  const footerH = 112;
  const width = Math.max(1080, Math.ceil(graph.width + padX * 2));
  const height = Math.max(680, Math.ceil(headerH + graph.height + footerH));
  const offsetX = Math.floor((width - graph.width) / 2);
  const offsetY = headerH;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas export is unavailable in this browser.');

  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#040B13');
  bg.addColorStop(0.55, '#0B1A2B');
  bg.addColorStop(1, '#06111D');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  const glow = ctx.createRadialGradient(width * 0.84, 60, 10, width * 0.84, 60, width * 0.52);
  glow.addColorStop(0, 'rgba(245, 215, 122, 0.2)');
  glow.addColorStop(1, 'rgba(245, 215, 122, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // Header
  ctx.fillStyle = '#F5D77A';
  ctx.font = '800 18px system-ui, -apple-system, Arial, sans-serif';
  ctx.fillText('FC ARENA  |  PLAYOFF BRACKET', padX, 54);
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '900 38px system-ui, -apple-system, Arial, sans-serif';
  ctx.fillText(clipText(ctx, tournamentName, width - padX * 2 - (championName ? 320 : 0)), padX, 102);
  ctx.fillStyle = '#9FB1C2';
  ctx.font = '600 18px system-ui, -apple-system, Arial, sans-serif';
  ctx.fillText(clipText(ctx, subtitle, width - padX * 2 - (championName ? 320 : 0)), padX, 130);

  if (championName) {
    const bw = 280;
    const bx = width - padX - bw;
    roundRect(ctx, bx, 46, bw, 76, 18);
    ctx.fillStyle = 'rgba(245, 215, 122, 0.14)';
    ctx.fill();
    ctx.strokeStyle = '#F5D77A';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#F5D77A';
    ctx.font = '800 12px system-ui, -apple-system, Arial, sans-serif';
    ctx.fillText('CHAMPION', bx + bw / 2, 72);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '900 20px system-ui, -apple-system, Arial, sans-serif';
    ctx.fillText(clipText(ctx, championName, bw - 28), bx + bw / 2, 104);
    ctx.textAlign = 'left';
  }

  // Edges
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  for (const edge of graph.edges) {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) continue;
    const backwards = graph.mirrored && from.side === 'right';
    const x1 = offsetX + from.x + (backwards ? 0 : BRACKET_CARD.width);
    const x2 = offsetX + to.x + (backwards ? BRACKET_CARD.width : 0);
    const y1 = offsetY + from.y + BRACKET_CARD.height / 2;
    const y2 = offsetY + to.y + (edge.slot === 'HOME' ? 60 : 96);
    const mid = (x1 + x2) / 2;

    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(mid, y1);
    ctx.lineTo(mid, y2);
    ctx.lineTo(x2, y2);
    ctx.strokeStyle = edge.outcome === 'LOSER' ? 'rgba(56, 189, 248, 0.55)' : 'rgba(245, 215, 122, 0.5)';
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }

  // Nodes
  for (const node of graph.nodes) {
    const x = offsetX + node.x;
    const y = offsetY + node.y;
    const isFinal = node.id === graph.finalId;
    roundRect(ctx, x, y, BRACKET_CARD.width, BRACKET_CARD.height, 14);
    ctx.fillStyle = isFinal ? 'rgba(30, 42, 24, 0.94)' : 'rgba(10, 22, 36, 0.94)';
    ctx.fill();
    ctx.strokeStyle = isFinal ? '#F5D77A' : 'rgba(148, 163, 184, 0.3)';
    ctx.lineWidth = isFinal ? 2.5 : 1.5;
    ctx.stroke();

    ctx.fillStyle = isFinal ? '#F5D77A' : '#94A3B8';
    ctx.font = '700 11px system-ui, -apple-system, Arial, sans-serif';
    ctx.fillText(clipText(ctx, node.label.toUpperCase(), BRACKET_CARD.width - 52), x + 12, y + 20);
    ctx.textAlign = 'right';
    ctx.fillText(`#${node.position}`, x + BRACKET_CARD.width - 12, y + 20);
    ctx.textAlign = 'left';

    const sides = [
      { key: 'home' as const, entry: node.home, src: node.homeSource, rowY: y + 54 },
      { key: 'away' as const, entry: node.away, src: node.awaySource, rowY: y + 90 },
    ];
    for (const side of sides) {
      const won = Boolean(side.entry?.id && node.winnerId === side.entry.id);
      roundRect(ctx, x + 8, side.rowY - 22, BRACKET_CARD.width - 16, 30, 7);
      ctx.fillStyle = won ? 'rgba(245, 215, 122, 0.14)' : 'rgba(255, 255, 255, 0.03)';
      ctx.fill();

      ctx.fillStyle = won ? '#F5D77A' : '#E2E8F0';
      ctx.font = `${won ? '800' : '600'} 13px system-ui, -apple-system, Arial, sans-serif`;
      const name = bracketEntryName(side.entry, side.src);
      ctx.fillText(clipText(ctx, name, BRACKET_CARD.width - 66), x + 16, side.rowY - 3);

      ctx.textAlign = 'right';
      ctx.font = '900 14px system-ui, -apple-system, Arial, sans-serif';
      const score = node.score?.[side.key];
      ctx.fillText(score !== undefined && score !== null ? String(score) : '–', x + BRACKET_CARD.width - 16, side.rowY - 3);
      ctx.textAlign = 'left';
    }

    ctx.fillStyle = node.complete ? '#34D399' : '#64748B';
    ctx.font = '700 10px system-ui, -apple-system, Arial, sans-serif';
    const foot = node.complete
      ? node.penalties
        ? `PENALTIES ${node.penalties.home}–${node.penalties.away}`
        : node.twoLegged
          ? 'VERIFIED AGGREGATE'
          : 'VERIFIED RESULT'
      : 'SCHEDULED / PENDING';
    ctx.fillText(foot, x + 12, y + BRACKET_CARD.height - 12);
  }

  // Footer + QR
  const footerY = height - footerH;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, footerY);
  ctx.lineTo(width - padX, footerY);
  ctx.stroke();

  ctx.fillStyle = '#F5D77A';
  ctx.font = '800 18px system-ui, -apple-system, Arial, sans-serif';
  ctx.fillText('FC ARENA  |  EA FC Mobile Tournaments', padX, footerY + 46);
  ctx.fillStyle = '#9FB1C2';
  ctx.font = '600 15px system-ui, -apple-system, Arial, sans-serif';
  ctx.fillText(shareUrl.replace(/^https?:\/\//, ''), padX, footerY + 76);

  try {
    const qrDataUrl = await QRCode.toDataURL(shareUrl, {
      margin: 1,
      width: 78,
      color: { dark: '#050C14', light: '#F8FAFC' },
    });
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = qrDataUrl;
    });
    const qx = width - padX - 78;
    const qy = footerY + 17;
    roundRect(ctx, qx - 4, qy - 4, 86, 86, 10);
    ctx.fillStyle = '#F8FAFC';
    ctx.fill();
    ctx.drawImage(img, qx, qy, 78, 78);
  } catch {
    // Progressive enhancement.
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Could not export bracket image.'))),
      'image/png',
      1,
    );
  });
}
