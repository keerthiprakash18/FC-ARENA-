# Player performance: overview and detail

The Career Stats overview had become a long stack of cards. Its full analytics
widget required scrolling before the graph appeared and the graph itself required
horizontal scrolling. This refresh puts a compact preview after recent form and
moves date/metric controls to a dedicated `/career/performance` tab.

## Design decisions

- Preserve FC ARENA's existing Geist typography, named club themes and light/dark
  preferences. Neutral supporting surfaces, one chart accent, and W/L colors only
  where those results carry meaning.
- Group player identity, career totals and recent form into one surface. Keep
  goal/outcome meters behind Career breakdown and preserve sharing and destinations.
- Place period controls adjacent to the graph, emphasize the selected value and
  show a restrained area/line plot with an inspection cursor. The whole date span
  fits the viewport, including dense 100-day histories. A date picker and arrow keys
  provide alternatives to pointer inspection.
- Use actual calendar spacing and verified values. No synthetic idle-day losses,
  curve overshoot or new ratings. Keep the 100-result coverage caption visible;
  explain confirmation dates, team goals and formulas in About this chart.

## References and skills

Refero searches in three style directions returned `NO_SUBSCRIPTION`; no live Refero
style or screen was accessible. Its bundled color, typography, craft and visual QA
guides informed the implementation alongside these primary product references:

- [Linear's interface refresh](https://linear.app/now/behind-the-latest-design-refresh):
  attention hierarchy, fewer strong borders and decorative icon backgrounds.
- [Strava Fitness](https://support.strava.com/en-us/articles/15401765-fitness) and
  [Progress Summary](https://support.strava.com/en-us/articles/15401618-progress-summary-chart):
  preview-to-detail navigation, nearby range controls and selected-date readings.
- [Apple Health trends](https://support.apple.com/en-tm/guide/iphone/iphe3d379c32/ios):
  summary and progressive disclosure of detail.

FC ARENA UI/UX, Design System and Visual Quality skills scoped the changes to the
existing product. Vercel React Best Practices informed hook cleanup, derived state,
existing request reuse and avoiding a new chart dependency. No brand assets or
fitness formulas from the reference products are copied.

## Verification

Compare the same 24-result synthetic history before/after at 390/1280 in light and
dark. Browser regression covers preview placement/height, navigation, 320/390/768/1280
layouts, metric/date filters, keyboard inspection, no chart overflow, dense history,
single-day and missing-score states, plus axe scans. Existing career acceptance
continues to verify league-link contrast/touch targets, equal goal-meter scaling,
12 themes, scope preservation and retry behavior. Calculations and API contracts
remain unchanged. Authenticated acceptance uses disposable staging fixtures.
