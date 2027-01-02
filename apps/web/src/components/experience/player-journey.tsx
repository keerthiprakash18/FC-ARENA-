"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { authenticatedRequest } from "@/lib/auth-client";
import { cosmeticAccent, cosmeticBadge, cosmeticPalette, cosmeticTitle } from '@/lib/daily-rewards';
import { graphemeInitials } from './prestige-kit';
import {
  errorMessage,
  type ApiData,
  type PlayerCardData,
  type PlayerExperience,
} from "@/lib/player-experience";
import { PlayerIdentityCard } from "./player-identity-card";
import {
  prepareCardDownload,
  startCardDownload,
  type CardDownload,
} from "@/lib/card-download";
import { CardDownloadReady } from "./card-download-ready";
import { weeklyActivityProgress } from '@/lib/weekly-verified-progress.mjs';

export function PlayerJourney({
  player,
  full = false,
  weeklyHistory,
}: {
  player: PlayerCardData;
  full?: boolean;
  weeklyHistory?: ReadonlyArray<{ id: string; confirmedAt: string; outcome: 'W' | 'D' | 'L' }>;
}) {
  const [data, setData] = useState<PlayerExperience | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [downloadCard, setDownloadCard] = useState<CardDownload | null>(null);
  const readEpoch=useRef(0);
  const invalidateLoad=()=>{readEpoch.current++;};
  async function load() {
    const epoch=++readEpoch.current;
    setError("");
    try {
      const response=await authenticatedRequest<ApiData<PlayerExperience>>("/experience/me");
      if(epoch===readEpoch.current)setData(response.data);
    } catch (err) {
      if(epoch===readEpoch.current)setError(errorMessage(err));
    }
  }
  useEffect(() => {
    void load();
    const refresh=()=>{void load();};
    window.addEventListener('fc-arena:cosmetics-changed',refresh);
    return()=>{invalidateLoad();window.removeEventListener('fc-arena:cosmetics-changed',refresh);};
  }, []);
  async function frame(id: string) {
    if (busy) return;
    setBusy(true);
    const epoch=++readEpoch.current;
    setError("");
    try {
      const response=await authenticatedRequest<ApiData<PlayerExperience>>(
            "/experience/me/frame",
            { method: "PATCH", body: JSON.stringify({ frame: id }) },
          );
      if(epoch===readEpoch.current)setData(response.data);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  async function download() {
    if (!data || sharing) return;
    setSharing(true);
    setError("");
    setDownloadCard(null);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = 1080;
      canvas.height = 1350;
      const c = canvas.getContext("2d");
      if (!c) throw new Error("Your browser could not create the player card.");

      const hexToRgba = (hex: string, alpha: number) => {
        const clean = hex.replace("#", "");
        const full =
          clean.length === 3
            ? clean
                .split("")
                .map((ch) => ch + ch)
                .join("")
            : clean;
        if (!/^[0-9a-fA-F]{6}$/.test(full)) {
          return `rgba(246, 206, 122, ${alpha})`;
        }
        const n = parseInt(full, 16);
        return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
      };

      const roundRect = (x: number, y: number, w: number, h: number, r: number) => {
        c.beginPath();
        c.moveTo(x + r, y);
        c.lineTo(x + w - r, y);
        c.quadraticCurveTo(x + w, y, x + w, y + r);
        c.lineTo(x + w, y + h - r);
        c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
        c.lineTo(x + r, y + h);
        c.quadraticCurveTo(x, y + h, x, y + h - r);
        c.lineTo(x, y + r);
        c.quadraticCurveTo(x, y, x + r, y);
        c.closePath();
      };

      const segmentGraphemes = (text: string): string[] => {
        if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
          return Array.from(
            new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text),
            (part) => part.segment,
          );
        }
        return Array.from(text);
      };

      const truncateGraphemes = (text: string, maxWidth: number): string => {
        if (c.measureText(text).width <= maxWidth) return text;
        const gs = segmentGraphemes(text);
        while (gs.length > 2 && c.measureText(`${gs.join("")}…`).width > maxWidth) {
          gs.pop();
        }
        return `${gs.join("")}…`;
      };

      const wrapTamilSafe = (text: string, maxWidth: number, maxLines = 2): string[] => {
        const clean = text.trim();
        if (!clean) return ["Player"];
        if (c.measureText(clean).width <= maxWidth) return [clean];
        const words = clean.split(/\s+/);
        if (words.length <= 1) return [truncateGraphemes(clean, maxWidth)];
        const lines: string[] = [];
        let current = "";
        for (const word of words) {
          const candidate = current ? `${current} ${word}` : word;
          if (c.measureText(candidate).width <= maxWidth) {
            current = candidate;
          } else {
            if (current) lines.push(current);
            current = word;
            if (lines.length === maxLines - 1) break;
          }
        }
        if (current) lines.push(current);
        return lines.slice(0, maxLines).map((line, i, arr) =>
          i === arr.length - 1 ? truncateGraphemes(line, maxWidth) : line,
        );
      };

      const drawTrophyIcon = (id: string, cx: number, cy: number, size: number, color: string) => {
        c.save();
        c.translate(cx, cy);
        const s = size / 24;
        c.scale(s, s);
        c.fillStyle = color;
        c.strokeStyle = color;
        c.lineCap = "round";
        c.lineJoin = "round";

        if (id === "GOLDEN_BOOT") {
          c.beginPath();
          c.moveTo(-9, 6);
          c.lineTo(-6, -6);
          c.lineTo(-1, -6);
          c.lineTo(1, -1);
          c.lineTo(9, 2);
          c.lineTo(9, 6);
          c.closePath();
          c.fill();
          c.fillRect(-9, 7.5, 18, 2);
        } else if (id === "GOLDEN_GLOVE") {
          c.beginPath();
          c.moveTo(-5, 9);
          c.lineTo(-5, 2);
          c.lineTo(-8, -1.5);
          c.lineTo(-6.2, -3.5);
          c.lineTo(-4, -1.5);
          c.lineTo(-4, -8);
          c.lineTo(-1.4, -8);
          c.lineTo(-1.4, -2);
          c.lineTo(-0.3, -9);
          c.lineTo(2.3, -9);
          c.lineTo(2.3, -2);
          c.lineTo(3.4, -8);
          c.lineTo(6, -8);
          c.lineTo(6, 2);
          c.quadraticCurveTo(6, 9, 0.5, 9);
          c.closePath();
          c.fill();
        } else if (id === "BALLON_WINNER") {
          // Sculpted star-sphere trophy on pedestal
          c.beginPath();
          c.arc(0, -3, 6.8, 0, Math.PI * 2);
          c.fill();
          c.fillStyle = "#161005";
          c.beginPath();
          for (let i = 0; i < 10; i++) {
            const r = i % 2 === 0 ? 4 : 1.7;
            const a = -Math.PI / 2 + (i * Math.PI) / 5;
            const px = Math.cos(a) * r;
            const py = -3 + Math.sin(a) * r;
            if (i === 0) c.moveTo(px, py);
            else c.lineTo(px, py);
          }
          c.closePath();
          c.fill();
          c.fillStyle = color;
          c.fillRect(-3.5, 4.5, 7, 2.2);
          c.fillRect(-6, 7.2, 12, 2.8);
        } else if (id === "BALLON_PODIUM") {
          // Stepped medal podium
          c.fillRect(-8.5, 2, 5, 7);
          c.fillRect(-2.7, -3, 5.4, 12);
          c.fillRect(3.5, 4, 5, 5);
          c.beginPath();
          c.arc(0, -7, 2.3, 0, Math.PI * 2);
          c.fill();
        } else if (id === "TOURNAMENT_CHAMPION") {
          // Sculpted crown
          c.beginPath();
          c.moveTo(-9, 7);
          c.lineTo(-7.5, -4);
          c.lineTo(-3, 1);
          c.lineTo(0, -7);
          c.lineTo(3, 1);
          c.lineTo(7.5, -4);
          c.lineTo(9, 7);
          c.closePath();
          c.fill();
          c.fillRect(-9, 8.2, 18, 2);
        } else if (id === "BEST_PLAYER") {
          // 5-point MVP star
          c.beginPath();
          for (let i = 0; i < 10; i++) {
            const r = i % 2 === 0 ? 9 : 4;
            const a = -Math.PI / 2 + (i * Math.PI) / 5;
            const px = Math.cos(a) * r;
            const py = Math.sin(a) * r;
            if (i === 0) c.moveTo(px, py);
            else c.lineTo(px, py);
          }
          c.closePath();
          c.fill();
        } else {
          // Sculpted shield/crest fallback for store badges
          c.beginPath();
          c.moveTo(0, -9);
          c.lineTo(7.5, -5.5);
          c.lineTo(6.5, 3);
          c.lineTo(0, 9.5);
          c.lineTo(-6.5, 3);
          c.lineTo(-7.5, -5.5);
          c.closePath();
          c.fill();
        }
        c.restore();
      };

      const drawStoreBadgeVector = (id: string | null | undefined, cx: number, cy: number, size: number, color: string) => {
        c.save();
        c.translate(cx, cy);
        const s = size / 24;
        c.scale(s, s);
        c.fillStyle = color;
        if (id === "DERBY_KING") {
          c.beginPath();
          c.moveTo(-8.5, 6.5);
          c.lineTo(-7, -4);
          c.lineTo(-2.5, 0.5);
          c.lineTo(0, -7);
          c.lineTo(2.5, 0.5);
          c.lineTo(7, -4);
          c.lineTo(8.5, 6.5);
          c.closePath();
          c.fill();
        } else if (id === "IRON_WALL") {
          c.beginPath();
          c.moveTo(0, -9);
          c.lineTo(7.5, -5.5);
          c.lineTo(6.5, 2.8);
          c.lineTo(0, 9.2);
          c.lineTo(-6.5, 2.8);
          c.lineTo(-7.5, -5.5);
          c.closePath();
          c.fill();
        } else if (id === "CLINICAL_FINISHER") {
          c.beginPath();
          c.moveTo(2, -9.5);
          c.lineTo(-6.5, 1.5);
          c.lineTo(-0.5, 1.5);
          c.lineTo(-2, 9.5);
          c.lineTo(6.5, -1.5);
          c.lineTo(0.5, -1.5);
          c.closePath();
          c.fill();
        } else {
          // Diamond spark for PLAYMAKER / ARENA_SPARK / fallback
          c.beginPath();
          c.moveTo(0, -9);
          c.lineTo(3, -3);
          c.lineTo(9, 0);
          c.lineTo(3, 3);
          c.lineTo(0, 9);
          c.lineTo(-3, 3);
          c.lineTo(-9, 0);
          c.lineTo(-3, -3);
          c.closePath();
          c.fill();
        }
        c.restore();
      };

      const bgId = data.cosmetics?.background;
      const shareId =
        data.cosmetics?.shareTheme &&
        data.cosmetics.shareTheme !== "CLASSIC" &&
        data.cosmetics.shareTheme !== "CLASSIC_SHARE"
          ? data.cosmetics.shareTheme
          : null;
      const visualId = shareId ?? bgId;
      const prestigeTier = data.prestige?.tier ?? "NONE";
      const isLegendGold =
        bgId === "PRESTIGE_GOLD" ||
        visualId === "ROYAL_GOLD_FOIL" ||
        visualId === "SHARE_GOLD_FOIL" ||
        prestigeTier === "LEGEND";

      const accent =
        bgId === "PRESTIGE_GOLD"
          ? "#f6d272"
          : cosmeticAccent(visualId) ??
            (data.frame === "SKY"
              ? "#7dd3fc"
              : data.frame === "GOLD"
                ? "#f6ce7a"
                : data.frame === "CHAMPION"
                  ? "#d8b4fe"
                  : "#a6e9d6");

      const palette = cosmeticPalette(visualId);
      const editionLabel =
        bgId === "PRESTIGE_GOLD" || prestigeTier === "LEGEND"
          ? "24K LEGEND EDITION"
          : prestigeTier === "CHAMPION"
            ? "CHAMPION EDITION"
            : prestigeTier === "PODIUM"
              ? "PODIUM EDITION"
              : visualId === "ROYAL_GOLD_FOIL" || visualId === "SHARE_GOLD_FOIL"
                ? "GOLD FOIL EDITION"
                : "PLAYER EDITION";

      // 1. Deep metallic gradient background
      const bg = c.createLinearGradient(0, 0, 1080, 1350);
      bg.addColorStop(0, palette[0]);
      bg.addColorStop(0.42, isLegendGold ? "#221807" : "#0b1422");
      bg.addColorStop(0.75, palette[1]);
      bg.addColorStop(1, "#04060b");
      c.fillStyle = bg;
      c.fillRect(0, 0, 1080, 1350);

      // Subtle diagonal floodlight beams converging behind portrait
      c.save();
      const beamLeft = c.createLinearGradient(0, 0, 620, 640);
      beamLeft.addColorStop(0, hexToRgba(accent, 0.16));
      beamLeft.addColorStop(0.55, hexToRgba(accent, 0.04));
      beamLeft.addColorStop(1, "rgba(0,0,0,0)");
      c.fillStyle = beamLeft;
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(310, 0);
      c.lineTo(680, 690);
      c.lineTo(140, 690);
      c.closePath();
      c.fill();

      const beamRight = c.createLinearGradient(1080, 0, 460, 640);
      beamRight.addColorStop(0, hexToRgba(accent, 0.13));
      beamRight.addColorStop(0.55, hexToRgba(accent, 0.035));
      beamRight.addColorStop(1, "rgba(0,0,0,0)");
      c.fillStyle = beamRight;
      c.beginPath();
      c.moveTo(1080, 0);
      c.lineTo(770, 0);
      c.lineTo(400, 690);
      c.lineTo(940, 690);
      c.closePath();
      c.fill();
      c.restore();

      // Radial spotlight glow behind portrait
      const portraitCx = 540;
      const portraitCy = 416;
      const spot = c.createRadialGradient(portraitCx, portraitCy, 36, portraitCx, portraitCy, 440);
      spot.addColorStop(0, hexToRgba(accent, isLegendGold ? 0.34 : 0.24));
      spot.addColorStop(0.45, hexToRgba(accent, 0.08));
      spot.addColorStop(1, "rgba(0,0,0,0)");
      c.fillStyle = spot;
      c.fillRect(0, 0, 1080, 1020);

      // Subtle foil sheen lines for TOTY / Legendary aesthetic
      c.save();
      c.strokeStyle = hexToRgba(accent, isLegendGold ? 0.075 : 0.04);
      c.lineWidth = 2;
      for (let i = -400; i < 1400; i += 44) {
        c.beginPath();
        c.moveTo(i, 0);
        c.lineTo(i + 520, 1350);
        c.stroke();
      }
      c.restore();

      // Subtle pitch geometry watermark
      c.save();
      c.strokeStyle = hexToRgba(accent, 0.09);
      c.lineWidth = 2.5;
      c.strokeRect(108, 176, 864, 932);
      c.beginPath();
      c.moveTo(108, 642);
      c.lineTo(972, 642);
      c.stroke();
      c.beginPath();
      c.arc(540, 642, 148, 0, Math.PI * 2);
      c.stroke();
      c.strokeRect(326, 176, 428, 130);
      c.strokeRect(326, 978, 428, 130);
      c.restore();

      // 2. Double beveled metallic frame + corner L-brackets
      const outerGrad = c.createLinearGradient(0, 0, 1080, 1350);
      outerGrad.addColorStop(0, accent);
      outerGrad.addColorStop(0.35, "#ffffff");
      outerGrad.addColorStop(0.65, accent);
      outerGrad.addColorStop(1, hexToRgba(accent, 0.45));

      c.strokeStyle = outerGrad;
      c.lineWidth = isLegendGold ? 7 : 4.5;
      roundRect(34, 34, 1012, 1282, 34);
      c.stroke();

      c.strokeStyle = hexToRgba(accent, 0.42);
      c.lineWidth = 1.8;
      roundRect(52, 52, 976, 1246, 24);
      c.stroke();

      // Crisp corner L-brackets
      c.save();
      c.strokeStyle = isLegendGold ? "#fff0be" : accent;
      c.lineWidth = 5;
      c.lineCap = "square";
      const bk = 42;
      const bp = 20;
      const corners: Array<[number, number, number, number]> = [
        [bp, bp, 1, 1],
        [1080 - bp, bp, -1, 1],
        [bp, 1350 - bp, 1, -1],
        [1080 - bp, 1350 - bp, -1, -1],
      ];
      for (const [cx, cy, dx, dy] of corners) {
        c.beginPath();
        c.moveTo(cx, cy + dy * bk);
        c.lineTo(cx, cy);
        c.lineTo(cx + dx * bk, cy);
        c.stroke();
      }
      c.restore();

      // 3. Edition header banner
      c.save();
      roundRect(82, 76, 916, 66, 33);
      c.fillStyle = "rgba(6, 10, 18, 0.62)";
      c.fill();
      c.strokeStyle = hexToRgba(accent, 0.42);
      c.lineWidth = 1.5;
      c.stroke();

      // Left crest emblem
      roundRect(96, 88, 42, 42, 12);
      const fcGrad = c.createLinearGradient(96, 88, 138, 130);
      fcGrad.addColorStop(0, accent);
      fcGrad.addColorStop(1, isLegendGold ? "#a16207" : hexToRgba(accent, 0.72));
      c.fillStyle = fcGrad;
      c.fill();
      c.fillStyle = "#080c14";
      c.font = "900 20px system-ui, -apple-system, sans-serif";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText("FC", 117, 110);

      c.textAlign = "left";
      c.fillStyle = "#f8fafc";
      c.font = "800 22px system-ui, -apple-system, sans-serif";
      c.fillText("FC ARENA", 152, 110);

      c.textAlign = "right";
      c.fillStyle = isLegendGold ? "#fce39a" : accent;
      c.font = "800 21px system-ui, -apple-system, sans-serif";
      c.fillText(editionLabel, 968, 110);
      c.textBaseline = "alphabetic";
      c.restore();

      // 4. Load player avatar safely
      let avatar: HTMLImageElement | null = null;
      if (player.avatar) {
        avatar = await new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.crossOrigin = "anonymous";
          const timer = setTimeout(() => {
            img.onload = null;
            img.onerror = null;
            img.src = "";
            reject(
              new Error(
                "Your profile photo took too long to load. Please try creating the card again.",
              ),
            );
          }, 10000);
          img.onload = () => {
            clearTimeout(timer);
            resolve(img);
          };
          img.onerror = () => {
            clearTimeout(timer);
            reject(
              new Error(
                "Your profile photo could not be loaded for this card. Please try again.",
              ),
            );
          };
          img.src = player.avatar!;
        });
      }

      // 5. Centered circular portrait with prestige-tier aura ring
      const portraitR = 162;
      c.save();
      const ringAura = c.createRadialGradient(
        portraitCx,
        portraitCy,
        portraitR * 0.88,
        portraitCx,
        portraitCy,
        portraitR + 58,
      );
      if (prestigeTier === "LEGEND") {
        ringAura.addColorStop(0, "rgba(246, 210, 114, 0.56)");
        ringAura.addColorStop(0.55, "rgba(217, 155, 38, 0.22)");
      } else if (prestigeTier === "PODIUM") {
        ringAura.addColorStop(0, "rgba(226, 232, 240, 0.45)");
        ringAura.addColorStop(0.55, "rgba(148, 163, 184, 0.16)");
      } else if (prestigeTier === "CHAMPION") {
        ringAura.addColorStop(0, "rgba(52, 211, 153, 0.44)");
        ringAura.addColorStop(0.55, "rgba(246, 206, 122, 0.2)");
      } else if (prestigeTier === "HONOURED") {
        ringAura.addColorStop(0, "rgba(245, 158, 11, 0.44)");
        ringAura.addColorStop(0.55, "rgba(253, 230, 138, 0.16)");
      } else {
        ringAura.addColorStop(0, hexToRgba(accent, 0.34));
        ringAura.addColorStop(0.55, hexToRgba(accent, 0.1));
      }
      ringAura.addColorStop(1, "rgba(0,0,0,0)");
      c.fillStyle = ringAura;
      c.beginPath();
      c.arc(portraitCx, portraitCy, portraitR + 58, 0, Math.PI * 2);
      c.fill();

      if (prestigeTier === "LEGEND") {
        // Double 24K gold ring
        const goldRing = c.createLinearGradient(
          portraitCx - portraitR,
          portraitCy - portraitR,
          portraitCx + portraitR,
          portraitCy + portraitR,
        );
        goldRing.addColorStop(0, "#fff2c2");
        goldRing.addColorStop(0.38, "#f6d272");
        goldRing.addColorStop(0.7, "#b47d1e");
        goldRing.addColorStop(1, "#f6d272");
        c.strokeStyle = goldRing;
        c.lineWidth = 10;
        c.beginPath();
        c.arc(portraitCx, portraitCy, portraitR + 10, 0, Math.PI * 2);
        c.stroke();

        c.strokeStyle = "rgba(255, 240, 190, 0.72)";
        c.lineWidth = 3;
        c.beginPath();
        c.arc(portraitCx, portraitCy, portraitR + 24, 0, Math.PI * 2);
        c.stroke();
      } else if (prestigeTier === "PODIUM") {
        const platRing = c.createLinearGradient(
          portraitCx - portraitR,
          portraitCy - portraitR,
          portraitCx + portraitR,
          portraitCy + portraitR,
        );
        platRing.addColorStop(0, "#f8fafc");
        platRing.addColorStop(0.5, "#cbd5e1");
        platRing.addColorStop(1, "#64748b");
        c.strokeStyle = platRing;
        c.lineWidth = 9;
        c.beginPath();
        c.arc(portraitCx, portraitCy, portraitR + 10, 0, Math.PI * 2);
        c.stroke();
      } else if (prestigeTier === "CHAMPION") {
        const champRing = c.createLinearGradient(
          portraitCx - portraitR,
          portraitCy - portraitR,
          portraitCx + portraitR,
          portraitCy + portraitR,
        );
        champRing.addColorStop(0, "#6ee7b7");
        champRing.addColorStop(0.5, "#10b981");
        champRing.addColorStop(1, "#f6ce7a");
        c.strokeStyle = champRing;
        c.lineWidth = 9;
        c.beginPath();
        c.arc(portraitCx, portraitCy, portraitR + 10, 0, Math.PI * 2);
        c.stroke();
      } else if (prestigeTier === "HONOURED") {
        const amberRing = c.createLinearGradient(
          portraitCx - portraitR,
          portraitCy - portraitR,
          portraitCx + portraitR,
          portraitCy + portraitR,
        );
        amberRing.addColorStop(0, "#fde68a");
        amberRing.addColorStop(0.5, "#f59e0b");
        amberRing.addColorStop(1, "#b45309");
        c.strokeStyle = amberRing;
        c.lineWidth = 9;
        c.beginPath();
        c.arc(portraitCx, portraitCy, portraitR + 10, 0, Math.PI * 2);
        c.stroke();
      } else {
        c.strokeStyle = accent;
        c.lineWidth = 7;
        c.beginPath();
        c.arc(portraitCx, portraitCy, portraitR + 8, 0, Math.PI * 2);
        c.stroke();
      }

      // Inner dark bezel
      c.beginPath();
      c.arc(portraitCx, portraitCy, portraitR, 0, Math.PI * 2);
      c.clip();
      const fallbackBg = c.createLinearGradient(
        portraitCx - portraitR,
        portraitCy - portraitR,
        portraitCx + portraitR,
        portraitCy + portraitR,
      );
      fallbackBg.addColorStop(0, isLegendGold ? "#35260d" : "#1c3147");
      fallbackBg.addColorStop(1, "#090f1a");
      c.fillStyle = fallbackBg;
      c.fillRect(portraitCx - portraitR, portraitCy - portraitR, portraitR * 2, portraitR * 2);

      if (avatar) {
        const scale = Math.max((portraitR * 2) / avatar.width, (portraitR * 2) / avatar.height);
        c.drawImage(
          avatar,
          portraitCx - (avatar.width * scale) / 2,
          portraitCy - (avatar.height * scale) / 2,
          avatar.width * scale,
          avatar.height * scale,
        );
      } else {
        c.fillStyle = isLegendGold ? "#f6d272" : accent;
        c.font = "900 104px system-ui, -apple-system, sans-serif";
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(graphemeInitials(player.name, 2), portraitCx, portraitCy + 6);
      }
      c.restore();

      // Overlapping level crest pill at bottom of portrait
      c.save();
      roundRect(portraitCx - 66, portraitCy + portraitR - 22, 132, 46, 23);
      c.fillStyle = "#080d16";
      c.fill();
      c.strokeStyle = isLegendGold ? "#f6d272" : accent;
      c.lineWidth = 3;
      c.stroke();
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillStyle = isLegendGold ? "#fce39a" : accent;
      c.font = "900 22px system-ui, -apple-system, sans-serif";
      c.fillText(`LVL ${data.level}`, portraitCx, portraitCy + portraitR + 2);
      c.restore();

      // 6. Title eyebrow + Tamil-safe player name + Player ID
      c.textAlign = "center";
      c.textBaseline = "alphabetic";
      const displayTitle = (cosmeticTitle(data.cosmetics?.title) || data.title).toUpperCase();
      c.fillStyle = isLegendGold ? "#f6d272" : accent;
      c.font = "800 25px system-ui, -apple-system, sans-serif";
      c.fillText(truncateGraphemes(displayTitle, 780), 540, 648);

      c.fillStyle = "#ffffff";
      let nameSize = 68;
      c.font = `900 ${nameSize}px system-ui, -apple-system, sans-serif`;
      while (c.measureText(player.name).width > 860 && nameSize > 42) {
        nameSize -= 2;
        c.font = `900 ${nameSize}px system-ui, -apple-system, sans-serif`;
      }
      const nameLines = wrapTamilSafe(player.name, 860, 2);
      if (nameLines.length === 1) {
        c.fillText(nameLines[0], 540, 722);
      } else {
        c.font = "900 44px system-ui, -apple-system, sans-serif";
        const wrapped = wrapTamilSafe(player.name, 860, 2);
        c.fillText(wrapped[0], 540, 700);
        c.fillText(wrapped[1] ?? "", 540, 750);
      }

      const codeY = nameLines.length === 1 ? 764 : 782;
      const codeStr = `${player.code || "FC ARENA"}${player.verified ? "  ·  VERIFIED" : ""}`;
      c.font = "700 24px system-ui, -apple-system, sans-serif";
      c.fillStyle = "#cbd5e1";
      const codeW = c.measureText(codeStr).width;
      c.fillText(codeStr, player.verified ? 540 - 12 : 540, codeY);
      if (player.verified) {
        // Sculpted verified checkmark badge (no missing glyph risk)
        const vx = 540 + codeW / 2 + 6;
        const vy = codeY - 8;
        c.save();
        c.beginPath();
        c.arc(vx, vy, 11, 0, Math.PI * 2);
        c.fillStyle = "#34d399";
        c.fill();
        c.strokeStyle = "#04121b";
        c.lineWidth = 2.8;
        c.lineCap = "round";
        c.lineJoin = "round";
        c.beginPath();
        c.moveTo(vx - 4.5, vy + 0.5);
        c.lineTo(vx - 1, vy + 4);
        c.lineTo(vx + 5, vy - 3.5);
        c.stroke();
        c.restore();
      }

      // 7. Earned prestige trophy pills (Canvas-drawn vector icons!)
      const prestigeList = (data.prestige?.badges ?? []).slice(0, 3);
      let nextY = codeY + 26;
      if (prestigeList.length > 0) {
        let pillFontSize = 19;
        let pillPad = 56;
        let gap = 14;
        const measureRow = (fs: number, pad: number, g: number) => {
          c.font = `800 ${fs}px system-ui, -apple-system, sans-serif`;
          const specs = prestigeList.map((badge) => {
            const text = badge.shortLabel.toUpperCase();
            const w = Math.max(138, c.measureText(text).width + pad);
            const toneColor =
              badge.tone === "gold"
                ? "#f6d272"
                : badge.tone === "silver"
                  ? "#e2e8f0"
                  : badge.tone === "amber"
                    ? "#fbbf24"
                    : "#7dd3fc";
            return { badge, text, w, toneColor };
          });
          const total = specs.reduce((sum, item) => sum + item.w, 0) + g * (specs.length - 1);
          return { specs, total };
        };
        let row = measureRow(pillFontSize, pillPad, gap);
        if (row.total > 900) {
          pillFontSize = 16;
          pillPad = 48;
          gap = 10;
          row = measureRow(pillFontSize, pillPad, gap);
        }
        let px = 540 - row.total / 2;
        const py = nextY;
        const ph = 42;
        for (const item of row.specs) {
          c.save();
          roundRect(px, py, item.w, ph, 21);
          c.fillStyle = "rgba(10, 14, 22, 0.85)";
          c.fill();
          c.strokeStyle = hexToRgba(item.toneColor, 0.72);
          c.lineWidth = 2;
          c.stroke();
          drawTrophyIcon(item.badge.id, px + 22, py + ph / 2, 18, item.toneColor);
          c.fillStyle = item.toneColor;
          c.font = `800 ${pillFontSize}px system-ui, -apple-system, sans-serif`;
          c.textAlign = "left";
          c.textBaseline = "middle";
          c.fillText(item.text, px + 39, py + ph / 2 + 1);
          c.restore();
          px += item.w + gap;
        }
        nextY += 52;
      }

      // Optional store badge pill with Canvas-drawn vector emblem
      const badgeText = cosmeticBadge(data.cosmetics?.badge);
      if (badgeText) {
        const bText = badgeText.toUpperCase();
        c.font = "800 17px system-ui, -apple-system, sans-serif";
        const bw = c.measureText(bText).width + 52;
        const bx = 540 - bw / 2;
        const by = nextY;
        const bh = 34;
        c.save();
        roundRect(bx, by, bw, bh, 17);
        c.fillStyle = "rgba(16, 14, 10, 0.86)";
        c.fill();
        c.strokeStyle = hexToRgba(accent, 0.56);
        c.lineWidth = 1.6;
        c.stroke();
        drawStoreBadgeVector(data.cosmetics?.badge, bx + 20, by + bh / 2, 15, accent);
        c.fillStyle = accent;
        c.textAlign = "left";
        c.textBaseline = "middle";
        c.fillText(bText, bx + 34, by + bh / 2 + 1);
        c.restore();
      }

      // 8. Bold tabular stat tray with beveled dividers
      const trayX = 88;
      const trayY = 928;
      const trayW = 904;
      const trayH = 164;
      c.save();
      roundRect(trayX, trayY, trayW, trayH, 28);
      const trayGrad = c.createLinearGradient(trayX, trayY, trayX, trayY + trayH);
      trayGrad.addColorStop(0, "rgba(18, 24, 36, 0.88)");
      trayGrad.addColorStop(1, "rgba(6, 9, 15, 0.94)");
      c.fillStyle = trayGrad;
      c.fill();
      c.strokeStyle = hexToRgba(accent, 0.52);
      c.lineWidth = 2.5;
      c.stroke();

      // Inner top bevel specular highlight
      c.strokeStyle = "rgba(255, 255, 255, 0.16)";
      c.lineWidth = 1.5;
      c.beginPath();
      c.moveTo(trayX + 30, trayY + 2.5);
      c.lineTo(trayX + trayW - 30, trayY + 2.5);
      c.stroke();

      const stats: Array<[string, string]> = [
        ["MATCHES", String(player.matches)],
        ["WINS", String(player.wins)],
        ["GOALS", String(player.goals)],
      ];
      const cellW = trayW / stats.length;
      stats.forEach(([label, value], i) => {
        const cx = trayX + cellW * i + cellW / 2;
        if (i > 0) {
          const dx = trayX + cellW * i;
          const divGrad = c.createLinearGradient(dx, trayY + 28, dx, trayY + trayH - 28);
          divGrad.addColorStop(0, "rgba(255,255,255,0)");
          divGrad.addColorStop(0.5, hexToRgba(accent, 0.42));
          divGrad.addColorStop(1, "rgba(255,255,255,0)");
          c.strokeStyle = divGrad;
          c.lineWidth = 2;
          c.beginPath();
          c.moveTo(dx, trayY + 28);
          c.lineTo(dx, trayY + trayH - 28);
          c.stroke();
        }
        c.textAlign = "center";
        c.textBaseline = "alphabetic";
        c.fillStyle = "#ffffff";
        c.font = "900 72px system-ui, -apple-system, sans-serif";
        c.fillText(value, cx, trayY + 96);
        c.fillStyle = isLegendGold ? "#f6d272" : accent;
        c.font = "800 21px system-ui, -apple-system, sans-serif";
        c.fillText(label, cx, trayY + 134);
      });
      c.restore();

      // 9. Level + XP Footer Strip
      const footY = 1114;
      c.save();
      roundRect(88, footY, 904, 86, 22);
      c.fillStyle = "rgba(8, 12, 20, 0.78)";
      c.fill();
      c.strokeStyle = hexToRgba(accent, 0.28);
      c.lineWidth = 1.6;
      c.stroke();

      c.textAlign = "left";
      c.textBaseline = "middle";
      c.fillStyle = "#cbd5e1";
      c.font = "700 22px system-ui, -apple-system, sans-serif";
      c.fillText(`LEVEL ${data.level}  ·  ${data.totalXp.toLocaleString()} XP`, 122, footY + 33);

      // Subtle progress bar inside footer strip
      const barX = 122;
      const barY = footY + 57;
      const barW = 540;
      const barH = 10;
      roundRect(barX, barY, barW, barH, 5);
      c.fillStyle = "rgba(255,255,255,0.1)";
      c.fill();
      const fillFrac = Math.max(0.06, Math.min(1, (data.levelProgress || 0) / 100));
      roundRect(barX, barY, Math.round(barW * fillFrac), barH, 5);
      c.fillStyle = isLegendGold ? "#f6d272" : accent;
      c.fill();

      c.textAlign = "right";
      c.fillStyle = "#94a3b8";
      c.font = "700 20px system-ui, -apple-system, sans-serif";
      c.fillText("fcarena.in", 958, footY + 43);
      c.restore();

      c.textAlign = "center";
      c.textBaseline = "alphabetic";
      c.fillStyle = "#94a3b8";
      c.font = "600 21px system-ui, -apple-system, sans-serif";
      c.fillText("Verified participation. Your football journey.", 540, 1244);

      // 10. Subtle bottom FC ARENA gold signature bar
      const sigGrad = c.createLinearGradient(160, 1278, 920, 1278);
      sigGrad.addColorStop(0, "rgba(246, 210, 114, 0)");
      sigGrad.addColorStop(0.25, isLegendGold ? "#f6d272" : accent);
      sigGrad.addColorStop(0.5, "#fff2c2");
      sigGrad.addColorStop(0.75, isLegendGold ? "#f6d272" : accent);
      sigGrad.addColorStop(1, "rgba(246, 210, 114, 0)");
      c.fillStyle = sigGrad;
      c.fillRect(160, 1276, 760, 4);

      c.fillStyle = isLegendGold ? "#f6d272" : accent;
      c.font = "800 16px system-ui, -apple-system, sans-serif";
      c.fillText("FC ARENA  ·  OFFICIAL COLLECTOR CARD", 540, 1304);

      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (value) =>
            value
              ? resolve(value)
              : reject(new Error("Unable to export this card.")),
          "image/png",
        ),
      );
      const card = await prepareCardDownload(
        blob,
        `FC-ARENA-${player.code || "player"}.png`,
      );
      setDownloadCard(card);
      startCardDownload(card);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSharing(false);
    }
  }
  const weekly = full && weeklyHistory && (data || error)
    ? weeklyActivityProgress(data?.week, weeklyHistory) : null;
  return (
    <section className="journey" aria-label="Player journey">
      <div className="journey-heading">
        <div>
          <span className="community-eyebrow">YOUR NEXT CHAPTER</span>
          <h2>Built by every match.</h2>
        </div>
        {!full && (
          <Link className="community-button" href="/experience">
            View progress ↗
          </Link>
        )}
      </div>
      {error && (
        <div className="community-error" role="alert">
          {error}{" "}
          <button type="button" onClick={() => void load()}>
            Refresh progress
          </button>
        </div>
      )}
      {weekly && (
        <section aria-labelledby="verified-goals-title" className="min-w-0 rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-surface)] p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 id="verified-goals-title" className="theme-text text-base font-bold">This week&apos;s verified goals</h3>
              <p className="theme-secondary-text mt-1 text-xs">
                {new Date(weekly.start).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' })}
                {' – '}
                {new Date(weekly.end - 1).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' })}
                {' · IST'}
              </p>
            </div>
            <span className="theme-soft-accent rounded-lg border px-3 py-1 text-xs font-semibold tabular-nums">
              {weekly.matches} verified matches · {weekly.wins} wins
            </span>
          </div>
          {weekly.source === 'recent-history' && (
            <p className="theme-secondary-text mt-2 text-xs" role="status">
              Recent history estimate. Full verified totals are unavailable; older matches may be missing.
            </p>
          )}
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            {weekly.goals.map(goal => (
              <div key={goal.id} className="min-w-0 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="theme-text min-w-0 text-sm font-semibold">{goal.label}</h4>
                  <span className="theme-secondary-text shrink-0 text-xs tabular-nums">{goal.value}/{goal.target}</span>
                </div>
                <progress aria-label={`${goal.label}: ${goal.value} of ${goal.target}`} value={goal.value} max={goal.target} className="mt-2 h-2 w-full accent-[var(--theme-primary)]" />
                <p className="theme-secondary-text mt-1 text-xs">{goal.value === goal.target ? 'Completed' : 'In progress'}</p>
              </div>
            ))}
          </div>
          <p className="theme-secondary-text mt-3 text-xs leading-5">Activity progress only. These goals do not award Arena Coins or XP.</p>
        </section>
      )}
      <div className="journey-grid">
        <PlayerIdentityCard player={player} progress={data} />
        <div className="journey-content">
          {data ? (
            <>
              <div className="journey-level">
                <span className="community-eyebrow">
                  LEVEL {data.level} · {data.title}
                </span>
                <h3>
                  {data.xpToNextLevel.toLocaleString()} XP to your next level
                </h3>
                <progress
                  aria-label="Progress to next level"
                  max="100"
                  value={data.levelProgress}
                />
                <div className="community-between">
                  <span>{data.totalXp.toLocaleString()} total XP</span>
                  <span>
                    Level {data.level + 1} at{" "}
                    {data.nextLevelXp.toLocaleString()} XP
                  </span>
                </div>
              </div>
              <div className="community-between">
                <h3>This week’s missions</h3>
                <span role="status" className="theme-secondary-text tabular-nums">
                  {data.week.completedMissions}/{data.week.missions.length} done
                </span>
              </div>
              <div className="mission-list">
                {data.week.missions.map((m) => (
                  <div
                    className={`mission ${m.completed ? "is-complete" : ""}`}
                    key={m.id}
                  >
                    <span className="mission-check" aria-hidden="true">
                      {m.completed ? "✓" : "○"}
                    </span>
                    <div>
                      <strong>{m.title}</strong>
                      <p>{m.description}</p>
                      <progress
                        aria-label={`${m.title}: ${m.progress} of ${m.target}`}
                        value={m.progress}
                        max={m.target}
                      />
                      <small>
                        {m.progress}/{m.target} ·{" "}
                        {m.completed ? "Bonus awarded" : "In progress"}
                      </small>
                    </div>
                    <b>
                      +{m.xp}
                      <small>XP</small>
                    </b>
                  </div>
                ))}
              </div>
              <p className="community-muted">
                Resets Monday, 00:00 IST ·{" "}
                {new Date(data.week.endsAt).toLocaleDateString("en-IN", {
                  timeZone: "Asia/Kolkata",
                  day: "numeric",
                  month: "short",
                })}
                . Bonuses are applied automatically after results are verified.
              </p>
            </>
          ) : (
            !error && <p role="status">Loading missions and level…</p>
          )}
          <div className="community-actions">
            <button
              className="community-button primary"
              disabled={!data || sharing}
              onClick={() => void download()}
            >
              {sharing ? "Creating card…" : "Download player card ↓"}
            </button>
            <Link className="community-button" href="/arena-talk">
              Arena Talk ↗
            </Link>
          </div>
        </div>
      </div>
      {downloadCard && <CardDownloadReady card={downloadCard} />}
      {full && data && (
        <div className="journey-extras">
          <section className="community-panel">
            <span className="community-eyebrow">MAKE IT YOURS</span>
            <h3>Choose your card frame</h3>
            <p className="community-muted">
              Frames unlock as you play. Your selected frame also appears on
              exported cards.
            </p>
            <div className="frame-picker">
              {data.frames.map((f) => (
                <button
                  className={`frame-choice frame-${f.id}`}
                  key={f.id}
                  disabled={busy || !f.unlocked}
                  aria-pressed={data.frame === f.id}
                  onClick={() => void frame(f.id)}
                >
                  <span className="frame-swatch" />
                  <strong>{f.name}</strong>
                  <small>
                    {data.frame === f.id
                      ? "Selected ✓"
                      : f.unlocked
                        ? "Use frame"
                        : `Unlock at Level ${f.level}`}
                  </small>
                </button>
              ))}
            </div>
          </section>
          <section className="community-panel" aria-label="Verified player milestones">
            <span className="community-eyebrow">VERIFIED JOURNEY</span>
            <h3>Matchday Milestones</h3>
            <p className="community-muted">Earned automatically from unique confirmed matches. Reversed results also update your badges.</p>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {data.milestones.map(milestone => (
                <article key={milestone.id} className={`rounded-xl border p-3 ${milestone.unlocked
                  ? 'border-sky-400/25 bg-sky-400/[0.05]' : 'border-white/10'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-sm">{milestone.unlocked ? '🏅 ' : '○ '}{milestone.title}</strong>
                    <span className="text-xs font-bold">{milestone.progress}/{milestone.verifiedMatches}</span>
                  </div>
                  <p className="community-muted mt-1 text-xs">{milestone.detail}</p>
                  <progress className="mt-2 h-2 w-full" aria-label={`${milestone.title} progress`}
                    value={milestone.progress} max={milestone.verifiedMatches} />
                </article>
              ))}
            </div>
          </section>
          <section className="community-panel">
            <span className="community-eyebrow">EVERY POINT HAS A PURPOSE</span>
            <h3>How your XP adds up</h3>
            <dl className="xp-breakdown">
              <div>
                <dt>Verified matches · {data.policy.matchXp} XP each</dt>
                <dd>{data.breakdown.matchXp} XP</dd>
              </div>
              <div>
                <dt>
                  Completed tournaments · {data.policy.tournamentXp} XP each
                </dt>
                <dd>{data.breakdown.tournamentXp} XP</dd>
              </div>
              <div>
                <dt>Weekly mission bonuses</dt>
                <dd>{data.breakdown.missionXp} XP</dd>
              </div>
            </dl>
            <p className="community-muted">
              {data.policy.note} Posts, likes and repeat uploads do not earn XP.
            </p>
          </section>
        </div>
      )}
    </section>
  );
}
