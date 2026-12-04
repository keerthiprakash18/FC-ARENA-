# Player access and Fantasy identity

## Reference lock

The existing FC ARENA Obsidian Matchday identity in `DESIGN.md` remains the
source for navy, champagne, readable form controls and theme preferences.
The complete account journey uses a scoped obsidian surface even for light-mode accounts.
Headlines use Barlow Condensed 600 and form copy uses Manrope 400–700, replacing
the generic form typography across the shared account layout. Both are self-hosted Latin WOFF2
files with original SIL OFL notices and source hashes under `public/fonts/login`.
Authenticated app screens and the real wordmark keep their existing type. Refero live
research returned `NO_SUBSCRIPTION`; its bundled
typography, form craft and anti-generic-layout guidance informed this pass.

The account build target is a compact **player access pass**: one integrated photo
and form surface on an obsidian canvas. It has a bespoke football image,
the real crest, restrained typography and one primary sign-in action. The
photograph becomes a short header on phones. No full-height marketing banner,
giant slogan, invented statistics, badge collection or simulated player data.

Artwork: `apps/web/public/brand/player-access-football-v1.webp`, generated with
the built-in imagegen tool, optimized to 900 × 1125 WebP (69,634 bytes). The
image is decorative and contains no logo or type; the real brand is rendered
in HTML. Art direction: matte black football, fine champagne seams, nighttime
stadium, precise warm rim lighting, tactile grass, navy negative space. No
people, logos, copy, trophies, neon effects or borrowed club assets.

The app opening/splash and its animations remain unchanged. Account screens retain
the existing 270ms auth entrance and press feedback; reduced motion is static.
Form readiness depends on hydration, never on visual animation. Disabled SSR
submit and POST fallback prevent a pre-hydration password query string.

## Complete account journey

`AuthCard` always renders the shared player pass. There is no per-page design
opt-in. Login, registration, forgot password, reset password, required profile
completion, social callback/completion and legacy email-verification state use
the same canvas, type, artwork, controls and error/notice colors.

Registration uses a wider desktop form with four field pairs: name/email,
private DOB/contact, game identity, and password/confirmation. Tablet switches
to a bounded header/form stack; phones use one field column. Plain fields keep
normal text padding; the login's icon fields alone reserve icon space. Native
date controls retain dark color-scheme and usable width. Required fields,
privacy notices, password rules, API payloads, invite handling and reset-code
cooldown remain intact. Forms use POST as their native fallback.

`auth-journey-regression.mjs` exercises every account surface at 320/390/768/1280
in both modes with all-rule axe, plus verification redirect/SSR, registration
success with invite preservation and password request/resend/error/retry/reset.
The existing social suite also checks both pending completion forms with axe.
Local account acceptance: 41 all-rule axe scans, two script-disabled verification
states, registration/invite success, and complete password request, cooldown,
resend, invalid-code retry and reset success pass using synthetic API responses.

## Fantasy identity

Manager and leading-manager cards use real identity, saved state and returned
points. Squad faces emphasize captain/vice-captain without inventing ratings.
No other manager's picks are exposed. A closed round with no saved squad
displays an empty squad, never an earlier round's selections as current.
The original full standings table remains keyboard-scrollable.

## Verification

Use the production build with `login-stadium-regression.mjs` for mobile and
desktop, light/dark, all-rule axe, password toggle, failed login/retry, reduced
motion and JavaScript-disabled safety. Existing social-login regression covers
provider and mandatory-profile flows. `fantasy-regression.mjs` covers discovery,
guide, selection, save/retry, locked states, actual manager cards, keyboard
standings, all themes and feature-off behavior. Browser evidence uses synthetic
accounts only. A passing local build or PR does not imply production deployment.

Local acceptance on 4 December 2026: web production build, web lint, five
dashboard navigation contracts, eleven login scenario groups (eight all-rule
axe scans), existing social-login/profile/Android-return scenarios, and the
Fantasy suite (69 axe scans, 61 screenshots) passed. These are Chromium
browser and synthetic-data checks, not a physical Android device test.

Font sources: [Barlow Condensed](https://github.com/google/fonts/tree/main/ofl/barlowcondensed)
and [Manrope](https://github.com/google/fonts/tree/main/ofl/manrope). No external
font service is contacted by the implemented page. The pass maintains the
existing Password → Show/Hide → Forgot password keyboard sequence.
