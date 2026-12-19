---
name: fcarena-webview-audit
description: Audit FC ARENA web UI changes for Android WebView (in.fcarena.app) safety, responsive viewports, GPU-only motion, and theme readability.
---

# FC ARENA Android WebView Audit

Run this checklist before shipping any `apps/web` UI, CSS, or animation change:

1. **Viewports & Overflow**: Verify `320px`, `360px`, `390px`, `412px`, `430px`, and `1280px` with `document.documentElement.scrollWidth <= innerWidth + 1`.
2. **WebView UA Smoke**: Test with `FC-Arena-Android/1.0` user agent (`document.documentElement.dataset.nativeApp === 'android'`). Confirm bottom tabs stay visible with labels, safe areas are respected, and `pageerror` count is `0`.
3. **Motion Safety**:
   - Use `apps/web/src/components/fc/fc-motion.tsx` presets (`FC_SPRING`, `FcReveal`, `FcPodiumItem`, `FcAnimatedBar`) inside `<MotionConfig reducedMotion="user">`.
   - Animate GPU-composited `transform` and `opacity` only (`scaleX` instead of `width`). Never animate `blur`, `box-shadow`, or layout properties.
   - Respect `prefers-reduced-motion: reduce`.
4. **Controls & Forms**:
   - Minimum `44px` (`min-h-11`) height on primary tap targets.
   - Never wrap `FcFilterBar` `<select>` elements in bare `<label>` nodes that fight unlayered `.fc-main :where(label, .field) { min-width: 0; }` rules — use a flex container `<div>` with explicit `<label htmlFor>`.
5. **Images & Avatars**:
   - Always render avatars/logos via `FcCrest` (`data-has-image="true"` hides the legacy monogram gold dash overlay on real images).
   - Keep `imageUrl` fallback clean (never show broken `<img>` icons).
