"use client";
import { useEffect, useRef, useState } from "react";
import { FC_ARENA_LOGO_DATA_URI } from "@/lib/brand-assets";
import { FcActionButton } from "./fc-action-button";
import { FcNotice } from "./fc-ui";
import {
  prepareCardDownload,
  type CardDownload,
} from "@/lib/card-download";
import { CardDownloadReady } from "@/components/experience/card-download-ready";

type CardAspect = "story" | "square";
type CardAccent = "gold" | "cyan" | "emerald";

const ACCENTS: Record<CardAccent, { primary: string; glow: string; pillBg: string }> = {
  gold: { primary: "#D9B765", glow: "rgba(217, 183, 101, 0.22)", pillBg: "rgba(217, 183, 101, 0.16)" },
  cyan: { primary: "#38BDF8", glow: "rgba(56, 189, 248, 0.22)", pillBg: "rgba(56, 189, 248, 0.16)" },
  emerald: { primary: "#34D399", glow: "rgba(52, 211, 153, 0.22)", pillBg: "rgba(52, 211, 153, 0.16)" },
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
function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(Error("Unable to load card image asset."));
    img.src = src;
  });
}
function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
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
  accent = "gold",
  shareUrl,
}: ShareCardProps) {
  const [aspect, setAspect] = useState<CardAspect>(initialAspect);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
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
    setMessage("");
    setFailed(false);
    setDownloadCard(null);
    setPreparedFile(null);
    setLocalUrl("");
    setShareAvailable(false);
    const native = /FC-Arena-Android\//i.test(navigator.userAgent);
    setNativeAndroid(native);
    try {
      const isStory = targetAspect === "story";
      const W = 1080;
      const H = isStory ? 1920 : 1080;
      const palette = ACCENTS[accent];
      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw Error("Image rendering is unavailable in this browser.");

      // Obsidian Matchday luxury background
      const bg = ctx.createLinearGradient(0, 0, W, H);
      bg.addColorStop(0, "#07101A");
      bg.addColorStop(0.55, "#0D2036");
      bg.addColorStop(1, "#07101A");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      // Subtle stadium spotlight glow
      const glow = ctx.createRadialGradient(W * 0.5, isStory ? 440 : 280, 40, W * 0.5, isStory ? 440 : 280, isStory ? 760 : 580);
      glow.addColorStop(0, palette.glow);
      glow.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, W, H);

      // Subtle pitch frame lines
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.lineWidth = 3;
      drawRoundedRect(ctx, 42, 42, W - 84, H - 84, 42);
      ctx.stroke();

      // Top brand lockup with real FC ARENA crest
      const topY = isStory ? 110 : 68;
      try {
        const logo = await loadImage(FC_ARENA_LOGO_DATA_URI);
        ctx.save();
        drawRoundedRect(ctx, 84, topY, 92, 92, 22);
        ctx.clip();
        ctx.drawImage(logo, 84, topY, 92, 92);
        ctx.restore();
      } catch {
        // Text lockup remains legible if logo decoding fails.
      }
      ctx.fillStyle = "#F8FAFC";
      ctx.font = "900 44px system-ui, -apple-system, sans-serif";
      ctx.fillText("FC ARENA", 198, topY + 48);
      ctx.fillStyle = palette.primary;
      ctx.font = "700 22px system-ui, -apple-system, sans-serif";
      ctx.fillText("OFFICIAL COMPETITION CARD", 198, topY + 80);

      // Eyebrow pill
      const pillY = isStory ? 340 : 220;
      if (eyebrow) {
        const upper = eyebrow.toUpperCase();
        ctx.font = "800 26px system-ui, -apple-system, sans-serif";
        const pillW = Math.min(W - 168, ctx.measureText(upper).width + 52);
        drawRoundedRect(ctx, 84, pillY, pillW, 54, 27);
        ctx.fillStyle = palette.pillBg;
        ctx.fill();
        ctx.strokeStyle = palette.primary;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = palette.primary;
        ctx.fillText(upper, 110, pillY + 36);
      }

      // Hero title
      const titleY = eyebrow ? (isStory ? 485 : 345) : (isStory ? 400 : 275);
      ctx.fillStyle = "#F8FAFC";
      ctx.font = `900 ${isStory ? 76 : 58}px system-ui, -apple-system, sans-serif`;
      ctx.fillText(title, 84, titleY, W - 168);

      // Accent rule
      const ruleY = titleY + (isStory ? 48 : 34);
      ctx.fillStyle = palette.primary;
      drawRoundedRect(ctx, 84, ruleY, 160, 8, 4);
      ctx.fill();

      // Stat / detail card container
      const boxY = ruleY + (isStory ? 64 : 42);
      const maxLines = isStory ? 10 : 7;
      const shownLines = lines.filter(Boolean).slice(0, maxLines);
      const rowH = isStory ? 88 : 64;
      const boxH = Math.max(180, shownLines.length * rowH + (isStory ? 88 : 56));
      drawRoundedRect(ctx, 84, boxY, W - 168, boxH, 32);
      ctx.fillStyle = "rgba(15, 32, 54, 0.78)";
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.1)";
      ctx.lineWidth = 2;
      ctx.stroke();

      shownLines.forEach((line, i) => {
        const y = boxY + (isStory ? 76 : 52) + i * rowH;
        if (i > 0) {
          ctx.strokeStyle = "rgba(255,255,255,0.06)";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(124, y - rowH * 0.56);
          ctx.lineTo(W - 124, y - rowH * 0.56);
          ctx.stroke();
        }
        ctx.fillStyle = i === 0 ? palette.primary : "#E2E8F0";
        ctx.font = `${i === 0 ? "800" : "600"} ${isStory ? 38 : 31}px system-ui, -apple-system, sans-serif`;
        ctx.fillText(line, 124, y, W - 248);
      });

      // Footer with scannable QR code
      const qrSize = isStory ? 188 : 132;
      const footerTop = H - qrSize - (isStory ? 120 : 82);
      const resolvedUrl = shareUrl && /^https?:\/\//i.test(shareUrl) ? shareUrl : "https://fcarena.in";
      try {
        const { toDataURL } = await import("qrcode");
        const qrUri = await toDataURL(resolvedUrl, {
          width: qrSize,
          margin: 2,
          errorCorrectionLevel: "M",
          color: { dark: "#0B1626", light: "#FFFFFF" },
        });
        const qrImg = await loadImage(qrUri);
        drawRoundedRect(ctx, W - qrSize - 92, footerTop - 10, qrSize + 20, qrSize + 20, 20);
        ctx.fillStyle = "#FFFFFF";
        ctx.fill();
        ctx.drawImage(qrImg, W - qrSize - 82, footerTop, qrSize, qrSize);
      } catch {
        // Fallback footer URL stays readable without QR.
      }

      ctx.fillStyle = palette.primary;
      ctx.font = "800 32px system-ui, -apple-system, sans-serif";
      ctx.fillText("SCAN TO JOIN & FOLLOW LIVE", 84, footerTop + (isStory ? 68 : 46), W - qrSize - 220);
      ctx.fillStyle = "#F8FAFC";
      ctx.font = "700 38px system-ui, -apple-system, sans-serif";
      ctx.fillText(resolvedUrl.replace(/^https?:\/\//i, ""), 84, footerTop + (isStory ? 120 : 92), W - qrSize - 220);
      ctx.fillStyle = "rgba(226, 232, 240, 0.65)";
      ctx.font = "600 24px system-ui, -apple-system, sans-serif";
      ctx.fillText("Play · Compete · Belong", 84, footerTop + (isStory ? 162 : 128));

      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (value) => (value ? resolve(value) : reject(Error("Unable to create the PNG. Please retry."))),
          "image/png",
        ),
      );
      const suffix = isStory ? "-story" : "";
      const file = new File([blob], `${filename}${suffix}.png`, { type: "image/png" });
      setPreparedFile(file);
      if (!native) setLocalUrl(URL.createObjectURL(file));
      const canShare = supportsFileShare(file);
      setShareAvailable(canShare);
      if (canShare || !native) {
        setMessage(isStory ? "9:16 Story card ready for WhatsApp & Instagram." : "Your card is ready to share or save.");
        return;
      }
      const card = await prepareCardDownload(blob, file.name);
      setDownloadCard(card);
      setMessage("Your card is ready. Tap Save PNG to download.");
    } catch (error) {
      if (!cancelled(error)) {
        setFailed(true);
        setMessage(error instanceof Error && error.message
          ? error.message
          : "Unable to prepare this card. Please retry.");
      }
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  async function sharePrepared() {
    if (!preparedFile || working.current) return;
    working.current = true;
    setBusy(true);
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
    setFailed(false);
    setMessage("");
    try {
      const card = await prepareCardDownload(preparedFile, preparedFile.name);
      setDownloadCard(card);
      setMessage("Your card is ready. Tap Save PNG to download.");
    } catch (error) {
      setFailed(true);
      setMessage(error instanceof Error && error.message
        ? error.message
        : "Unable to prepare the download. Please retry.");
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="fc-share-card space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <FcActionButton
          busy={busy}
          busyLabel="Preparing card…"
          className="theme-secondary-button rounded-xl px-4 py-2 text-sm font-semibold"
          onClick={() => void prepare(aspect)}
        >
          {label}
        </FcActionButton>
        <div className="inline-flex rounded-xl border border-[var(--theme-border)] p-0.5 text-[11px] font-bold" role="group" aria-label="Card format">
          {(["story", "square"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              disabled={busy}
              aria-pressed={aspect === mode}
              onClick={() => {
                setAspect(mode);
                if (preparedFile) void prepare(mode);
              }}
              className={`min-h-8 rounded-lg px-2.5 transition ${
                aspect === mode
                  ? "bg-sky-500/20 text-sky-700 dark:text-sky-200"
                  : "theme-muted hover:text-[var(--theme-text)]"
              }`}
            >
              {mode === "story" ? "9:16 Story" : "1:1 Post"}
            </button>
          ))}
        </div>
      </div>
      {preparedFile && (
        <div className="flex flex-wrap items-center gap-2" aria-label="Card sharing options">
          {shareAvailable && <FcActionButton busy={busy} onClick={() => void sharePrepared()} className="theme-primary-button min-h-11 rounded-xl px-4 text-sm">Share PNG</FcActionButton>}
          {!nativeAndroid && localUrl && <a href={localUrl} download={preparedFile.name} className="theme-secondary-button inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-semibold">Save PNG ↓</a>}
          {nativeAndroid && !downloadCard && <FcActionButton busy={busy} onClick={() => void prepareDownload()} className="theme-secondary-button min-h-11 rounded-xl px-4 text-sm">Prepare PNG download</FcActionButton>}
        </div>
      )}
      {downloadCard && <CardDownloadReady card={downloadCard} />}
      <FcNotice tone={failed ? "error" : "success"}>{message}</FcNotice>
    </div>
  );
}
