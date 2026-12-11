# Fantasy discovery and navigation

Players should discover Fantasy without opening More. The user requested placement beside the existing Home, League, Cups and Matches destinations.

The reference lock is the existing FC ARENA design system, primary navigation and dashboard hero, supported by Refero's bundled craft/focus guidance. Live Refero research returned NO_SUBSCRIPTION. Existing navy/porcelain surfaces, primary/on-primary contrast pairs, spacing and icons are retained; no new runtime dependency or decorative animation is introduced.

When Fantasy is enabled, both mobile primary navigation and desktop main navigation use Home → League → Cups → Fantasy → Matches → More. Existing destinations remain available. The mobile grid derives its column count from the actual items; all six targets remain at least 44 × 44 CSS pixels at tested widths starting at 320px. Fantasy stays selected on its hub, contest and organizer routes rather than selecting More. The sidebar's duplicate Quick Actions shortcut is removed.

Home presents a compact Arena Fantasy / Play Fantasy link immediately below the existing career hero, before the next-match section. It is shown to ordinary players as well as administrators, independent of league membership or dashboard customization. It uses the already-loaded user's feature metadata; it does not add a dashboard network request. The entire entry is one keyboard-accessible link with a visible focus indicator.

This changes discovery, not permissions. Existing league visibility, result-insider restrictions, own-team selection, tournament-start requirements and organizer authorization remain enforced by the API. The flag-off/older-API experience retains the original five destinations and omits the Home entry.

Verification: production web build, lint and five existing dashboard contracts passed. The extended real-browser Fantasy suite covers ordinary-player Home/tab discovery at 320/360/390/430/1280px in light/dark, preserved destinations, touch targets, direct and nested route selection, no mutation on navigation and disabled-feature fallback. Full suite: 66 axe scans with zero violations and 60 screenshots, including the existing 12-theme guide/squad/admin/transfer/points regressions. Evidence is retained in ignored `.cache/fantasy-placement/`; this source verification alone does not claim a production deployment.
