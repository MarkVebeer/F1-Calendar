---
name: F1 Calendar
description: The Formula 1 schedule at a glance, in your timezone, light or dark.
colors:
  racing-red: "#c8232f"
  racing-red-text-dark: "#ff5a5f"
  racing-red-text-light: "#c01f2c"
  on-accent: "#ffffff"
  pit-lane-black: "#0b0c0f"
  garage-graphite: "#16181d"
  raised-graphite: "#1e2128"
  grid-line: "#2a2e36"
  timing-white: "#ffffff"
  telemetry-grey: "#9aa1ab"
  quiet-grey: "#868d97"
  paddock-mist: "#f3f4f6"
  paper-white: "#ffffff"
  pit-wall-grey: "#eceef2"
  hairline: "#dfe2e7"
  timing-ink: "#111317"
  slate: "#565d68"
  quiet-slate: "#646b76"
  live-green-dark: "#4cc684"
  live-green-light: "#12763f"
  live-tint-dark: "rgba(76, 198, 132, 0.14)"
  live-tint-light: "rgba(18, 118, 63, 0.1)"
  amber-dark: "#f2b33d"
  amber-light: "#925400"
  amber-tint-dark: "rgba(242, 179, 61, 0.14)"
  amber-tint-light: "rgba(146, 84, 0, 0.1)"
  focus-blue-dark: "#7cb4ff"
  focus-blue-light: "#1f5fd1"
typography:
  display:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "clamp(1.75rem, 1.35rem + 1.8vw, 2.5rem)"
    fontWeight: 800
    lineHeight: 1.05
    letterSpacing: "-0.02em"
    fontFeature: "tnum"
  headline:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "clamp(1.5rem, 1.15rem + 1.6vw, 2.25rem)"
    fontWeight: 800
    lineHeight: 1.12
    letterSpacing: "-0.015em"
  title:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 800
    lineHeight: 1.15
    letterSpacing: "-0.01em"
  wordmark:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 800
    lineHeight: 1
    letterSpacing: "-0.01em"
  row-title:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 650
    lineHeight: 1.3
  time:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "1rem"
    fontWeight: 700
    fontFeature: "tnum"
  body:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
    fontFeature: "tnum"
  meta:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
  label:
    fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, Helvetica Neue, Arial, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 700
    letterSpacing: "0.04em"
rounded:
  card: "16px"
  sheet-phone: "20px"
  inner: "10px"
  row-item: "8px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  gutter: "16px"
  gutter-wide: "24px"
  card: "20px"
  card-wide: "28px"
  section: "36px"
  content-max: "1040px"
components:
  button-primary:
    backgroundColor: "{colors.racing-red}"
    textColor: "{colors.on-accent}"
    rounded: "{rounded.inner}"
    padding: "0 18px"
    height: "44px"
  button-primary-small:
    backgroundColor: "{colors.racing-red}"
    textColor: "{colors.on-accent}"
    rounded: "{rounded.inner}"
    padding: "0 12px"
    height: "36px"
  button-text:
    textColor: "{colors.telemetry-grey}"
    padding: "0 6px"
    height: "36px"
  icon-button:
    textColor: "{colors.telemetry-grey}"
    rounded: "{rounded.inner}"
    size: "44px"
  icon-button-hover:
    backgroundColor: "{colors.raised-graphite}"
    textColor: "{colors.timing-white}"
  field:
    backgroundColor: "{colors.garage-graphite}"
    textColor: "{colors.timing-white}"
    rounded: "{rounded.inner}"
    padding: "0 6px 0 14px"
    height: "46px"
  chip-next:
    backgroundColor: "{colors.racing-red}"
    textColor: "{colors.on-accent}"
    rounded: "{rounded.pill}"
    padding: "3px 10px"
  chip-live:
    backgroundColor: "{colors.live-tint-dark}"
    textColor: "{colors.live-green-dark}"
    rounded: "{rounded.pill}"
    padding: "3px 10px"
  chip-soon:
    backgroundColor: "{colors.amber-tint-dark}"
    textColor: "{colors.amber-dark}"
    rounded: "{rounded.pill}"
    padding: "3px 10px"
  chip-tbc:
    backgroundColor: "{colors.raised-graphite}"
    textColor: "{colors.telemetry-grey}"
    rounded: "{rounded.pill}"
    padding: "3px 10px"
  tag:
    textColor: "{colors.telemetry-grey}"
    rounded: "{rounded.pill}"
    padding: "1px 8px"
  timezone-chip:
    textColor: "{colors.telemetry-grey}"
    rounded: "{rounded.pill}"
    padding: "0 10px"
    height: "32px"
  featured-card:
    backgroundColor: "{colors.garage-graphite}"
    textColor: "{colors.timing-white}"
    rounded: "{rounded.card}"
    padding: "20px 18px 18px"
  countdown-cell:
    backgroundColor: "{colors.raised-graphite}"
    textColor: "{colors.timing-white}"
    typography: "{typography.display}"
    rounded: "{rounded.inner}"
    padding: "10px 4px 8px"
  season-row:
    backgroundColor: "{colors.garage-graphite}"
    textColor: "{colors.timing-white}"
    rounded: "{rounded.inner}"
    padding: "12px 12px 12px 10px"
    height: "72px"
  season-row-hover:
    backgroundColor: "{colors.raised-graphite}"
  session-row:
    textColor: "{colors.timing-white}"
    rounded: "{rounded.row-item}"
    padding: "0 8px"
    height: "44px"
  session-row-current:
    backgroundColor: "{colors.raised-graphite}"
  sheet:
    backgroundColor: "{colors.garage-graphite}"
    textColor: "{colors.timing-white}"
    rounded: "{rounded.card}"
    width: "min(600px, calc(100vw - 32px))"
  segmented-control:
    backgroundColor: "{colors.raised-graphite}"
    rounded: "{rounded.inner}"
    padding: "4px"
  segment-selected:
    backgroundColor: "{colors.garage-graphite}"
    textColor: "{colors.timing-white}"
    rounded: "{rounded.row-item}"
    height: "38px"
  page-switch:
    backgroundColor: "{colors.raised-graphite}"
    rounded: "{rounded.inner}"
    padding: "4px"
  page-switch-current:
    backgroundColor: "{colors.garage-graphite}"
    textColor: "{colors.timing-white}"
    rounded: "{rounded.row-item}"
    padding: "0 18px"
    height: "36px"
  header-link:
    backgroundColor: "{colors.garage-graphite}"
    textColor: "{colors.timing-white}"
    rounded: "{rounded.pill}"
    padding: "0 14px"
    height: "44px"
  picker:
    backgroundColor: "{colors.garage-graphite}"
    textColor: "{colors.timing-white}"
    rounded: "{rounded.inner}"
    padding: "0 40px 0 14px"
    height: "46px"
  timing-row:
    textColor: "{colors.timing-white}"
    padding: "10px 0 10px 12px"
  team-dot:
    rounded: "{rounded.pill}"
    size: "8px"
  change-mark:
    textColor: "{colors.telemetry-grey}"
  session-link:
    textColor: "{colors.timing-white}"
    rounded: "{rounded.pill}"
    padding: "0 12px"
    height: "32px"
  session-tab-selected:
    backgroundColor: "{colors.garage-graphite}"
    textColor: "{colors.timing-white}"
    rounded: "{rounded.row-item}"
    height: "38px"
  standings-block:
    backgroundColor: "{colors.garage-graphite}"
    textColor: "{colors.timing-white}"
    rounded: "{rounded.card}"
    padding: "16px 16px 6px"
  sheet-link:
    backgroundColor: "{colors.raised-graphite}"
    textColor: "{colors.timing-white}"
    rounded: "{rounded.inner}"
    padding: "10px 12px 10px 16px"
    height: "60px"
  sheet-results:
    backgroundColor: "{colors.garage-graphite}"
    textColor: "{colors.timing-white}"
    rounded: "{rounded.card}"
    width: "min(720px, calc(100vw - 32px))"
---

# Design System: F1 Calendar

<!-- impeccable:design-map -->
Name: F1 Calendar
Colors: primary: racing-red #c8232f; secondary: live-green-dark #4cc684; tertiary: amber-dark #f2b33d; neutral: on-accent #ffffff; primary: racing-red-text-dark #ff5a5f (+23 more in the sidecar)
Fonts: system-ui (display, headline, title, wordmark, row-title, time, body, meta, label)
Spacing: xs 4px, sm 8px, md 12px, gutter 16px, gutter-wide 24px, card 20px, card-wide 28px, section 36px, content-max 1040px
Radius: card 16px, sheet-phone 20px, inner 10px, row-item 8px, pill 999px
North Star: "The Paddock Standard"
Rules:
- The One Red Fill Rule. Racing Red fills one thing per view: the Next chip on the featured card, or the primary action of a panel.
- The State Colour Rule. Green means live now, amber means starting soon, and red is never a state colour.
- The Twin Theme Rule. Every colour token has a value for both themes.
- The One Data Colour Rule. A team's colour appears only as its 8px dot.
- The Tabular Time Rule. The whole calendar and the sheet set `font-variant-numeric: tabular-nums`, so digits never shift while the countdown ticks and times line up in columns.
- The Sentence Case Rule. Chips, tags, buttons and countdown units are sentence or lower case.
- The Flat-By-Default Rule. Cards and rows sit flat on the ground.
Elevation:
- Sheet: 0 24px 64px rgba(0,0,0,0.5)
- Selected segment: 0 1px 3px rgba(0,0,0,0.18)
Don't:
- Don't imitate Formula 1's brand: no exact F1 red (#E10600), no F1 logo, no imitation of its proprietary typeface.
- Don't use red for state: live is green, soon is amber, done is dimmed.
- Don't use team colours beyond the 8px dot, and don't colour places gained or lost green or red.
- Don't add shadows to cards or rows, or any glow; depth is tonal.
- Don't use gamer or neon styling: no glowing edges or neon accents.
- Don't ship cheap animation: no bounces, no long fades, no decorative motion on every element, nothing that stutters on a phone.
- Don't put an eyebrow or kicker above headings; the Grand Prix name leads its card.
- Don't clutter the phone view: one focus, a clear list, and nothing that slows down the answer to "what is next and when".
Do:
- Do follow the system theme by default, offer a header switch and a System / Light / Dark setting, and apply the stored choice before first paint.
- (+10 more)
Full: .impeccable/design-full.md (read a section when you need its detail)
