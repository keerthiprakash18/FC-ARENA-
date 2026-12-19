---
name: fcarena-ui-polish-gate
description: Enforce FC ARENA design token parity, Impeccable anti-pattern checks, CSS byte-preservation rules, and before/after screenshot verification before opening a UI PR.
---

# FC ARENA UI Polish Gate

Use this gate for every visual or CSS polish PR (read `DESIGN.md` first):

1. **No Hardcoded Dark Boxes or Unreadable Text**:
   - Never add hardcoded `bg-[#0a1018]`, `bg-[#080e15]`, `bg-[#0E141B]`, `border-white/10`, or `text-slate-600` in themed panels/inputs.
   - Use semantic tokens: `theme-panel`, `theme-input`, `theme-muted`, `theme-text`, `theme-secondary-text`, `theme-primary-button`, `border-[var(--theme-border)]`.
   - Verify both `LIGHT` (Porcelain `#F5F6F4`) and `DARK` (`#0C131C`) modes, and ensure club theme overrides remain intact.
2. **Consolidated CSS Rule**:
   - Never rewrite the V12 legacy block inside `apps/web/src/app/arena-consolidated.css` — `tests/v12-clubs-season-public-i18n.test.mjs` enforces source preservation.
   - Append tiny global overrides at the **end** of `apps/web/src/app/arena-consolidated.css`, or use scoped CSS modules (`*.module.css`).
3. **Desktop + Mobile Parity**:
   - Never hide new primary sections behind `md:hidden` without designing the desktop counterpart.
   - Avoid duplicating `#1-#3` rows directly underneath a podium section when browsing full lists.
4. **Required Checks**:
   - `npx --yes impeccable@4.13.16 detect <changed-dirs>` (0 anti-patterns; check advisories).
   - `node --test tests/obsidian-matchday.test.mjs tests/signature-club-experience.test.mjs tests/v12-clubs-season-public-i18n.test.mjs tests/vnext-unified-design.test.mjs tests/vnext-visual-language.test.mjs`.
   - `npm run lint --workspace=apps/web -- --max-warnings=0` and `npm run build --workspace=apps/web`.
   - Relevant Playwright regressions + visually inspect `390px` & `1280px` Dark/Light PNGs before claiming completion.
