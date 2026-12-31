"use client";
import { useEffect, useId, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { create as createQr } from "qrcode";
import { FC_ARENA_LOGO_DATA_URI } from "@/lib/brand-assets";
import { FcActionButton } from "./fc-action-button";
import { FcNotice } from "./fc-ui";
import { FC_EASE_OUT, FC_SPRING } from "./fc-motion";
import {
  prepareCardDownload,
  type CardDownload,
} from "@/lib/card-download";
import { CardDownloadReady } from "@/components/experience/card-download-ready";

type CardAspect = "story" | "square";
type CardAccent = "gold" | "cyan" | "emerald";

type AccentPalette = {
  primary: string;
  bright: string;
  beam: string;
  tint: string;
  badgeText: string;
  ring: string;
};

const ACCENTS: Record<CardAccent, AccentPalette> = {
  gold: {
    primary: "#DFB85C",
    bright: "#F6DC93",
    beam: "rgba(223, 184, 92, 0.08)",
    tint: "rgba(223, 184, 92, 0.14)",
    badgeText: "#0B111C",
    ring: "rgba(223, 184, 92, 0.55)",
  },
  cyan: {
    primary: "#38BDF8",
    bright: "#93E2FD",
    beam: "rgba(56, 189, 248, 0.08)",
    tint: "rgba(56, 189, 248, 0.14)",
    badgeText: "#06131F",
    ring: "rgba(56, 189, 248, 0.55)",
  },
  emerald: {
    primary: "#34D399",
    bright: "#8EF2CA",
    beam: "rgba(52, 211, 153, 0.08)",
    tint: "rgba(52, 211, 153, 0.14)",
    badgeText: "#051912",
    ring: "rgba(52, 211, 153, 0.55)",
  },
};

function supportsFileShare(file: File) {
  try {
    return typeof navigator.share === "function" && navigator.canShare?.({ files: [file] }) === true;
  } catch {
    return false;
  }
}

function cancelled(error: unknown) {
  return error instanceof DOMException && error.name === "AbortError";
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        window.clearTimeout(timer);
        reject(err);
      },
    );
  });
}

let cachedLogoPromise: Promise<HTMLImageElement> | null = null;
function loadBrandLogo(): Promise<HTMLImageElement> {
  if (!cachedLogoPromise) {
    cachedLogoPromise = withTimeout(
      new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.decoding = "async";
        img.onload = () => resolve(img);
        img.onerror = () => {
          cachedLogoPromise = null;
          reject(new Error("Logo unavailable."));
        };
        img.src = FC_ARENA_LOGO_DATA_URI;
      }),
      1200,
      "Logo decode timed out.",
    );
  }
  return cachedLogoPromise;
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

function drawCornerTicks(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  len: number,
  color: string,
  lineWidth = 4,
) {
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = "square";
  ctx.beginPath();
  // Top-left
  ctx.moveTo(x, y + len); ctx.lineTo(x, y); ctx.lineTo(x + len, y);
  // Top-right
  ctx.moveTo(x + w - len, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + len);
  // Bottom-left
  ctx.moveTo(x, y + h - len); ctx.lineTo(x, y + h); ctx.lineTo(x + len, y + h);
  // Bottom-right
  ctx.moveTo(x + w - len, y + h); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w, y + h - len);
  ctx.stroke();
}

/** Draws a crisp vector QR directly on canvas (< 2ms, zero async/image decode, ultra-small PNG). */
function drawVectorQr(
  ctx: CanvasRenderingContext2D,
  url: string,
  x: number,
  y: number,
  size: number,
  dark = "#060D16",
) {
  const qr = createQr(url, { errorCorrectionLevel: "M" });
  const count = qr.modules.size;
  const quiet = 2;
  const total = count + quiet * 2;
  const cell = Math.floor(size / total);
  const drawSize = cell * count;
  const offsetX = x + Math.floor((size - drawSize) / 2);
  const offsetY = y + Math.floor((size - drawSize) / 2);

  drawRoundedRect(ctx, x, y, size, size, 20);
  ctx.fillStyle = "#FFFFFF";
  ctx.fill();

  ctx.fillStyle = dark;
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (qr.modules.get(row, col)) {
        ctx.fillRect(offsetX + col * cell, offsetY + row * cell, cell, cell);
      }
    }
  }
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const result: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const next = `${current} ${words[i]}`;
    if (ctx.measureText(next).width <= maxWidth) {
      current = next;
    } else {
      result.push(current);
      if (result.length === maxLines - 1) {
        let tail = words.slice(i).join(" ");
        while (ctx.measureText(tail).width > maxWidth && tail.length > 3) {
          tail = tail.slice(0, -2).trimEnd() + "…";
        }
        result.push(tail);
        return result;
      }
      current = words[i];
    }
  }
  result.push(current);
  return result.slice(0, maxLines);
}

function parseScoreline(title: string): { home: string; hs: string; as: string; away: string } | null {
  const match = title.trim().match(/^(.+?)\s+(\d{1,3})\s*[–—-]\s*(\d{1,3})\s+(.+?)$/);
  if (!match) return null;
  const [, home, hs, as, away] = match;
  if (home.length > 36 || away.length > 36) return null;
  return { home: home.trim(), hs, as, away: away.trim() };
}

/**
 * Renders a razor-sharp Obsidian Matchday poster using clean flat architectural geometry.
 * Compresses to ~45–95 KB PNG (5–8× smaller and faster to upload than full-canvas gradients).
 */
async function renderPosterBlob(params: {
  aspect: CardAspect;
  accent: CardAccent;
  eyebrow?: string;
  title: string;
  lines: string[];
  shareUrl?: string;
}): Promise<Blob> {
  const { aspect, accent, eyebrow, title, lines, shareUrl } = params;
  const isStory = aspect === "story";
  const W = 1080;
  const H = isStory ? 1920 : 1080;
  const pad = 76;
  const innerW = W - pad * 2;
  const palette = ACCENTS[accent];

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("Image rendering is unavailable in this browser.");

  // 1. Deep Obsidian flat stadium canvas (ultra-fast encode, tiny PNG)
  ctx.fillStyle = "#060D16";
  ctx.fillRect(0, 0, W, H);

  // Subtle vertical tactical pitch bands (crisp flat color = zero PNG bloat)
  const stripeCount = 6;
  const stripeW = W / stripeCount;
  ctx.fillStyle = "#081220";
  for (let i = 0; i < stripeCount; i += 2) {
    ctx.fillRect(i * stripeW, 0, stripeW, H);
  }

  // Angled broadcast floodlight beam polygons
  ctx.fillStyle = palette.beam;
  ctx.beginPath();
  ctx.moveTo(W * 0.56, 0);
  ctx.lineTo(W, 0);
  ctx.lineTo(W, isStory ? 760 : 480);
  ctx.lineTo(W * 0.28, isStory ? 760 : 480);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = "rgba(255, 255, 255, 0.025)";
  ctx.beginPath();
  ctx.moveTo(0, isStory ? 1080 : 620);
  ctx.lineTo(W * 0.42, isStory ? 1080 : 620);
  ctx.lineTo(W * 0.14, H);
  ctx.lineTo(0, H);
  ctx.closePath();
  ctx.fill();

  // Subtle architectural pitch markings
  ctx.strokeStyle = "rgba(255, 255, 255, 0.05)";
  ctx.lineWidth = 2;
  const pitchMidY = isStory ? Math.round(H * 0.5) : Math.round(H * 0.52);
  ctx.beginPath();
  ctx.moveTo(40, pitchMidY);
  ctx.lineTo(W - 40, pitchMidY);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(W / 2, pitchMidY, isStory ? 175 : 130, 0, Math.PI * 2);
  ctx.stroke();

  // Double metallic outer frame + corner ticks
  drawRoundedRect(ctx, 28, 28, W - 56, H - 56, 36);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.10)";
  ctx.lineWidth = 2;
  ctx.stroke();

  // Top luminous accent bar
  ctx.fillStyle = palette.primary;
  drawRoundedRect(ctx, 28, 28, W - 56, 10, 5);
  ctx.fill();
  drawCornerTicks(ctx, 44, 52, W - 88, H - 96, 34, palette.ring, 3);

  // 2. Top broadcast header lockup
  const topY = isStory ? 112 : 76;
  const logoSize = isStory ? 88 : 76;
  drawRoundedRect(ctx, pad, topY, logoSize, logoSize, 20);
  ctx.fillStyle = "#0D1C2E";
  ctx.fill();
  ctx.strokeStyle = palette.ring;
  ctx.lineWidth = 2.5;
  ctx.stroke();
  try {
    const logo = await loadBrandLogo();
    ctx.save();
    drawRoundedRect(ctx, pad + 3, topY + 3, logoSize - 6, logoSize - 6, 17);
    ctx.clip();
    ctx.drawImage(logo, pad + 3, topY + 3, logoSize - 6, logoSize - 6);
    ctx.restore();
  } catch {
    ctx.fillStyle = palette.primary;
    ctx.font = `900 ${isStory ? 34 : 30}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText("FC", pad + logoSize / 2, topY + logoSize / 2 + 12);
    ctx.textAlign = "left";
  }

  ctx.textAlign = "left";
  ctx.fillStyle = "#F8FAFC";
  ctx.font = `900 ${isStory ? 42 : 36}px system-ui, -apple-system, sans-serif`;
  ctx.fillText("FC ARENA", pad + logoSize + 24, topY + (isStory ? 42 : 36));
  ctx.fillStyle = palette.primary;
  ctx.font = `700 ${isStory ? 20 : 18}px system-ui, -apple-system, sans-serif`;
  ctx.fillText("OFFICIAL BROADCAST CARD", pad + logoSize + 24, topY + (isStory ? 72 : 64));

  // Right-aligned VERIFIED chip
  const chipW = 166;
  const chipH = 44;
  const chipX = W - pad - chipW;
  const chipY = topY + Math.round((logoSize - chipH) / 2);
  drawRoundedRect(ctx, chipX, chipY, chipW, chipH, 22);
  ctx.fillStyle = "#0D1E31";
  ctx.fill();
  ctx.strokeStyle = palette.ring;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = palette.primary;
  ctx.beginPath();
  ctx.arc(chipX + 24, chipY + chipH / 2, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#F8FAFC";
  ctx.font = "800 18px system-ui, -apple-system, sans-serif";
  ctx.fillText("VERIFIED", chipX + 42, chipY + 28);

  // Header divider line
  const headerRuleY = topY + logoSize + (isStory ? 48 : 30);
  ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
  ctx.fillRect(pad, headerRuleY, innerW, 2);

  // 3. Eyebrow pill
  let cursorY = headerRuleY + (isStory ? 72 : 36);
  if (eyebrow) {
    const upper = eyebrow.toUpperCase();
    ctx.font = `800 ${isStory ? 24 : 20}px system-ui, -apple-system, sans-serif`;
    const pillW = Math.min(innerW, ctx.measureText(upper).width + 52);
    const pillH = isStory ? 52 : 44;
    drawRoundedRect(ctx, pad, cursorY, pillW, pillH, pillH / 2);
    ctx.fillStyle = palette.tint;
    ctx.fill();
    ctx.strokeStyle = palette.primary;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = palette.bright;
    ctx.fillText(upper, pad + 26, cursorY + (isStory ? 35 : 29));
    cursorY += pillH + (isStory ? 52 : 28);
  }

  // 4. Smart Hero: Matchday Scoreboard OR Multi-line Editorial Title
  const scoreline = parseScoreline(title);
  if (scoreline) {
    const boardH = isStory ? 260 : 186;
    drawRoundedRect(ctx, pad, cursorY, innerW, boardH, 28);
    ctx.fillStyle = "#0B192B";
    ctx.fill();
    ctx.strokeStyle = palette.ring;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Accent strip along top center of scoreboard
    ctx.fillStyle = palette.primary;
    drawRoundedRect(ctx, W / 2 - 90, cursorY, 180, 7, 4);
    ctx.fill();

    // Center score pill
    const scoreW = isStory ? 280 : 230;
    const scoreH = isStory ? 136 : 108;
    const scoreX = Math.round((W - scoreW) / 2);
    const scoreY = cursorY + Math.round((boardH - scoreH) / 2);
    drawRoundedRect(ctx, scoreX, scoreY, scoreW, scoreH, 22);
    ctx.fillStyle = palette.primary;
    ctx.fill();

    ctx.fillStyle = palette.badgeText;
    ctx.font = `900 ${isStory ? 84 : 68}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = "center";
    ctx.fillText(`${scoreline.hs} – ${scoreline.as}`, W / 2, scoreY + (isStory ? 96 : 78));

    // Side team names (cleanly wrapped up to 2 lines)
    const sideW = scoreX - pad - 34;
    ctx.fillStyle = "#F8FAFC";
    ctx.font = `800 ${isStory ? 34 : 28}px system-ui, -apple-system, sans-serif`;
    const homeLines = wrapText(ctx, scoreline.home, sideW, 2);
    const awayLines = wrapText(ctx, scoreline.away, sideW, 2);
    const lineGap = isStory ? 44 : 36;
    ctx.textAlign = "center";
    const homeCenterX = pad + sideW / 2 + 10;
    const awayCenterX = scoreX + scoreW + 24 + sideW / 2;
    const baseTextY = cursorY + boardH / 2 + 10;
    homeLines.forEach((line, idx) => {
      const offset = (idx - (homeLines.length - 1) / 2) * lineGap;
      ctx.fillText(line, homeCenterX, baseTextY + offset, sideW);
    });
    awayLines.forEach((line, idx) => {
      const offset = (idx - (awayLines.length - 1) / 2) * lineGap;
      ctx.fillText(line, awayCenterX, baseTextY + offset, sideW);
    });
    ctx.textAlign = "left";
    cursorY += boardH + (isStory ? 64 : 34);
  } else {
    ctx.fillStyle = "#F8FAFC";
    const fontSize = isStory ? 70 : 54;
    const lineStep = isStory ? 84 : 64;
    ctx.font = `900 ${fontSize}px system-ui, -apple-system, sans-serif`;
    const titleLines = wrapText(ctx, title, innerW, 2);
    titleLines.forEach((line, i) => {
      ctx.fillText(line, pad, cursorY + fontSize + i * lineStep, innerW);
    });
    cursorY += titleLines.length * lineStep + (isStory ? 28 : 18);
    // Crisp accent rule
    ctx.fillStyle = palette.primary;
    drawRoundedRect(ctx, pad, cursorY, 132, 8, 4);
    ctx.fill();
    cursorY += isStory ? 56 : 32;
  }

  // 5. Stat / Detail Sheet Panel
  const footerH = isStory ? 240 : 168;
  const maxAvailableH = H - footerH - cursorY - (isStory ? 72 : 42);
  const shownLines = lines.filter(Boolean).slice(0, isStory ? 10 : 7);
  if (shownLines.length > 0 && maxAvailableH > 120) {
    const rowH = Math.min(isStory ? 90 : 62, Math.max(46, Math.floor((maxAvailableH - 44) / shownLines.length)));
    const boxH = shownLines.length * rowH + (isStory ? 64 : 40);

    drawRoundedRect(ctx, pad, cursorY, innerW, boxH, 28);
    ctx.fillStyle = "#0B1829";
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.10)";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Accent indicator bar inside panel top-left
    ctx.fillStyle = palette.primary;
    drawRoundedRect(ctx, pad + 32, cursorY, 88, 6, 3);
    ctx.fill();

    shownLines.forEach((line, i) => {
      const topPad = isStory ? 32 : 20;
      const rowMidY = cursorY + topPad + i * rowH + rowH / 2;
      if (i > 0) {
        ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
        ctx.fillRect(pad + 36, cursorY + topPad + i * rowH, innerW - 72, 1.5);
      }
      if (i === 0) {
        ctx.fillStyle = palette.primary;
        ctx.fillRect(pad + 36, rowMidY - 12, 6, 24);
      }
      const fontSize = Math.min(isStory ? 34 : 26, Math.max(20, rowH - 22));
      ctx.fillStyle = i === 0 ? palette.bright : "#E2E8F0";
      ctx.font = `${i === 0 ? "800" : "600"} ${fontSize}px system-ui, -apple-system, sans-serif`;
      ctx.fillText(line, pad + (i === 0 ? 58 : 36), rowMidY + Math.round(fontSize * 0.34), innerW - 92);
    });
  }

  // 6. Broadcast Footer with crisp Vector QR Code
  const qrSize = isStory ? 184 : 132;
  const footerTop = H - qrSize - (isStory ? 84 : 62);
  ctx.fillStyle = "rgba(255, 255, 255, 0.09)";
  ctx.fillRect(pad, footerTop - (isStory ? 34 : 22), innerW, 2);

  const resolvedUrl = shareUrl && /^https?:\/\//i.test(shareUrl) ? shareUrl : "https://fcarena.in";
  try {
    drawVectorQr(ctx, resolvedUrl, W - pad - qrSize, footerTop, qrSize);
  } catch {
    // URL text remains readable if QR generation ever throws.
  }

  const textMaxW = innerW - qrSize - 44;
  ctx.fillStyle = palette.primary;
  ctx.font = `800 ${isStory ? 26 : 20}px system-ui, -apple-system, sans-serif`;
  ctx.fillText("SCAN TO FOLLOW LIVE", pad, footerTop + (isStory ? 56 : 38), textMaxW);

  ctx.fillStyle = "#F8FAFC";
  ctx.font = `800 ${isStory ? 34 : 26}px system-ui, -apple-system, sans-serif`;
  const shortUrl = resolvedUrl.replace(/^https?:\/\//i, "");
  ctx.fillText(shortUrl, pad, footerTop + (isStory ? 108 : 78), textMaxW);

  ctx.fillStyle = "rgba(226, 232, 240, 0.62)";
  ctx.font = `700 ${isStory ? 22 : 18}px system-ui, -apple-system, sans-serif`;
  ctx.fillText("PLAY  ·  COMPETE  ·  BELONG", pad, footerTop + (isStory ? 152 : 114), textMaxW);

  return withTimeout(
    new Promise<Blob>((resolve, reject) => {
      try {
        canvas.toBlob(
          (value) => (value ? resolve(value) : reject(new Error("Unable to create the PNG. Please retry."))),
          "image/png",
        );
      } catch (err) {
        reject(err);
      }
    }),
    4500,
    "Card rendering took too long. Please retry.",
  );
}

export type ShareCardProps = {
  title: string;
  lines: string[];
  filename?: string;
  label?: string;
  eyebrow?: string;
  aspect?: CardAspect;
  accent?: CardAccent;
  shareUrl?: string;
};

export function ShareCard(props: ShareCardProps) {
  // Never keep an old PNG after a verified result or career scope changes.
  return (
    <ShareCardContent
      key={JSON.stringify([props.title, props.lines, props.filename, props.aspect, props.eyebrow, props.shareUrl])}
      {...props}
    />
  );
}

function ShareCardContent({
  title,
  lines,
  filename = "fc-arena-card",
  label = "Share player card",
  eyebrow,
  aspect: initialAspect = "square",
  accent = "cyan",
  shareUrl,
}: ShareCardProps) {
  const pillId = useId();
  const prefersReduced = useReducedMotion();
  const [aspect, setAspect] = useState<CardAspect>(initialAspect);
  const [message, setMessage] = useState("");
  const [stageLabel, setStageLabel] = useState("Preparing card…");
  const [busy, setBusy] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [renderSeq, setRenderSeq] = useState(0);
  const [downloadCard, setDownloadCard] = useState<CardDownload | null>(null);
  const [preparedFile, setPreparedFile] = useState<File | null>(null);
  const [localUrl, setLocalUrl] = useState("");
  const [shareAvailable, setShareAvailable] = useState(false);
  const [nativeAndroid, setNativeAndroid] = useState(false);
  const working = useRef(false);

  useEffect(() => {
    if (localUrl) return () => URL.revokeObjectURL(localUrl);
  }, [localUrl]);

  async function prepare(targetAspect: CardAspect = aspect) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setStageLabel("Rendering card…");
    setUploadPct(null);
    setMessage("");
    setFailed(false);
    setDownloadCard(null);

    const native = /FC-Arena-Android\//i.test(navigator.userAgent);
    setNativeAndroid(native);

    try {
      const isStory = targetAspect === "story";
      const blob = await renderPosterBlob({
        aspect: targetAspect,
        accent,
        eyebrow,
        title,
        lines,
        shareUrl,
      });
      const suffix = isStory ? "-story" : "";
      const file = new File([blob], `${filename}${suffix}.png`, { type: "image/png" });
      const previewObjectUrl = URL.createObjectURL(file);

      // Show the rendered poster immediately before any network upload begins.
      setPreparedFile(file);
      setLocalUrl(previewObjectUrl);
      setRenderSeq((n) => n + 1);

      const canShare = supportsFileShare(file);
      setShareAvailable(canShare);

      if (canShare || !native) {
        setMessage(isStory ? "9:16 Story ready for WhatsApp & Instagram." : "Card ready to share or save.");
        return;
      }

      setStageLabel("Preparing download…");
      setUploadPct(10);
      const card = await prepareCardDownload(blob, file.name, (pct) => {
        setUploadPct(Math.max(10, Math.min(99, Math.round(pct))));
      });
      setUploadPct(100);
      setDownloadCard(card);
      setMessage("Card ready. Tap Save PNG to download.");
    } catch (error) {
      if (!cancelled(error)) {
        setFailed(true);
        setMessage(
          error instanceof Error && error.message
            ? error.message
            : "Unable to prepare this card. Please retry.",
        );
      }
    } finally {
      working.current = false;
      setBusy(false);
      setUploadPct(null);
    }
  }

  async function sharePrepared() {
    if (!preparedFile || working.current) return;
    working.current = true;
    setBusy(true);
    setStageLabel("Opening share…");
    setMessage("");
    setFailed(false);
    try {
      await navigator.share({ files: [preparedFile], title });
      setMessage("Card shared.");
    } catch (error) {
      if (!cancelled(error)) {
        setFailed(true);
        setMessage("Sharing is unavailable here. Use Save PNG instead.");
      }
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  async function prepareDownload() {
    if (!preparedFile || working.current) return;
    working.current = true;
    setBusy(true);
    setStageLabel("Preparing download…");
    setUploadPct(10);
    setFailed(false);
    setMessage("");
    try {
      const card = await prepareCardDownload(preparedFile, preparedFile.name, (pct) => {
        setUploadPct(Math.max(10, Math.min(99, Math.round(pct))));
      });
      setUploadPct(100);
      setDownloadCard(card);
      setMessage("Card ready. Tap Save PNG to download.");
    } catch (error) {
      setFailed(true);
      setMessage(
        error instanceof Error && error.message
          ? error.message
          : "Unable to prepare the download. Please retry.",
      );
    } finally {
      working.current = false;
      setBusy(false);
      setUploadPct(null);
    }
  }

  const sizeLabel = preparedFile
    ? `${Math.max(1, Math.round(preparedFile.size / 1024))} KB PNG`
    : "";

  return (
    <div className="fc-share-card space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <FcActionButton
          busy={busy}
          busyLabel={stageLabel}
          className="theme-secondary-button rounded-xl px-4 py-2 text-sm font-semibold"
          onClick={() => void prepare(aspect)}
        >
          {label}
        </FcActionButton>
        <div
          className="relative inline-flex rounded-xl border border-[var(--theme-border)] bg-[var(--theme-surface)] p-0.5 text-[11px] font-bold"
          role="group"
          aria-label="Card format"
        >
          {(["story", "square"] as const).map((mode) => {
            const active = aspect === mode;
            return (
              <button
                key={mode}
                type="button"
                disabled={busy}
                aria-pressed={active}
                onClick={() => {
                  if (mode === aspect) return;
                  setAspect(mode);
                  if (preparedFile) void prepare(mode);
                }}
                className={`relative z-10 min-h-10 rounded-lg px-2.5 transition-colors ${
                  active ? "text-[var(--theme-text)]" : "theme-muted hover:text-[var(--theme-text)]"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId={`share-fmt-${pillId}`}
                    transition={prefersReduced ? { duration: 0 } : FC_SPRING}
                    className="absolute inset-0 -z-10 rounded-lg bg-sky-400/25 ring-1 ring-sky-400/45"
                    aria-hidden="true"
                  />
                )}
                {mode === "story" ? "9:16 Story" : "1:1 Post"}
              </button>
            );
          })}
        </div>
      </div>

      {busy && uploadPct !== null && (
        <div className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-slate-500/20" aria-label="Upload progress">
          <motion.div
            className="h-full origin-left rounded-full bg-gradient-to-r from-sky-400 via-sky-400 to-emerald-400"
            initial={{ scaleX: 0.08 }}
            animate={{ scaleX: Math.max(0.08, uploadPct / 100) }}
            transition={{ duration: 0.2, ease: FC_EASE_OUT }}
          />
        </div>
      )}

      <AnimatePresence mode="wait">
        {preparedFile && localUrl && (
          <motion.div
            key={`${aspect}-${renderSeq}`}
            initial={prefersReduced ? { opacity: 1 } : { opacity: 0, y: 10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReduced ? { opacity: 0 } : { opacity: 0, y: -6, scale: 0.98 }}
            transition={prefersReduced ? { duration: 0 } : FC_SPRING}
            className="max-w-sm overflow-hidden rounded-2xl border border-white/12 bg-[#07101C] p-3 shadow-lg"
          >
            <div className="relative mx-auto overflow-hidden rounded-xl border border-white/10 bg-[#060D16]">
              <img
                src={localUrl}
                alt={`${title} preview card`}
                className={`mx-auto block w-full object-contain ${
                  aspect === "story" ? "max-h-[340px]" : "max-h-[280px]"
                }`}
              />
              {!prefersReduced && (
                <motion.div
                  aria-hidden="true"
                  initial={{ x: "-120%", opacity: 0 }}
                  animate={{ x: "140%", opacity: [0, 0.35, 0] }}
                  transition={{ duration: 0.85, ease: FC_EASE_OUT, delay: 0.08 }}
                  className="pointer-events-none absolute inset-y-0 left-0 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/40 to-transparent"
                />
              )}
            </div>

            <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] font-semibold text-[#CBD5E1]">
              <span>{aspect === "story" ? "9:16 Story · 1080×1920" : "1:1 Post · 1080×1080"}</span>
              <span className="text-[#7DD3FC]">{sizeLabel}</span>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-2" aria-label="Card sharing options">
              {shareAvailable && (
                <FcActionButton
                  busy={busy}
                  onClick={() => void sharePrepared()}
                  className="theme-primary-button min-h-11 rounded-xl px-4 text-sm"
                >
                  Share PNG
                </FcActionButton>
              )}
              {!nativeAndroid && (
                <a
                  href={localUrl}
                  download={preparedFile.name}
                  className="theme-secondary-button inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-semibold"
                >
                  Save PNG ↓
                </a>
              )}
              {nativeAndroid && !downloadCard && (
                <FcActionButton
                  busy={busy}
                  busyLabel={stageLabel}
                  onClick={() => void prepareDownload()}
                  className="theme-secondary-button min-h-11 rounded-xl px-4 text-sm"
                >
                  Prepare PNG download
                </FcActionButton>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setPreparedFile(null);
                  setDownloadCard(null);
                  setLocalUrl("");
                  setMessage("");
                  setFailed(false);
                }}
                className="ml-auto inline-flex min-h-11 items-center rounded-xl px-3 text-xs font-semibold text-[#CBD5E1] transition hover:text-[#F1F5F9]"
              >
                Close
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {downloadCard && <CardDownloadReady card={downloadCard} previewUrl={localUrl} hidePreview />}
      <FcNotice tone={failed ? "error" : "success"}>{message}</FcNotice>
    </div>
  );
}
