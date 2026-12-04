# Halflife

A phone web app (PWA) for logging GLP-1 shots and estimating how much is in your system. Built as a better Shotsy.

## What it does

- **Level estimate**: one-compartment model with first-order absorption (Bateman function), summed over every logged shot. Defaults from the Mounjaro/Zepbound label: half-life 120 h, peak 24 h after a dose, 80% bioavailability. All three can be changed in Settings. Semaglutide preset included.
- **Projection**: dashed line for the next 2 to 4 weeks using your schedule and any planned dose changes (Settings > Dose plan).
- **Plateau %**: current level against where the last dose levels off if repeated forever.
- **Vials**: strength and volume; shows units to draw on a U-100 syringe, mL left, shots left, use-by date.
- **Weight**: chart against the level, total change, 4-week rate, projected goal date.
- **Daily check-in**: 7 side effects on a 0 to 3 scale; Trends shows a heat table by day since shot and whether each one moves with the level.
- **Site rotation**: body map coloured by days since each site was used, with a suggested next site.
- **Reminders**: Google Calendar link or .ics with a repeating event (reliable), plus best-effort background notifications through Chrome periodic sync once installed.
- **Data**: localStorage only. JSON backup/restore and CSV export in Settings.

## Files

| File | Role |
|---|---|
| `pk.js` | Drug-level maths and medication presets |
| `app.js` | All screens, forms, reminders |
| `chart.js` | Canvas chart with scrubbing |
| `store.js` | localStorage load/save/import |
| `sw.js` | Offline cache (network first) and background shot-day check |

`tests/scenarios.js` is an edge-case harness: with the local server running, open the app and run `(await import('./tests/scenarios.js')).run()` in the console. It loads 20 data sets (empty, overdue, future-dated, hostile backup file and so on), visits every tab and reports broken text, blank charts or errors. It restores your data afterwards.

No build step and no dependencies. Bump `CACHE` in `sw.js` when you ship changes.

## Run locally

```
python -m http.server 8642 --directory F:/Claude/Halflife
```

Open http://127.0.0.1:8642. Phones need HTTPS to install it, so it has to be hosted (GitHub Pages, Netlify or Cloudflare Pages all work for free). Only the app's files go to the host; your logged data never leaves the phone.

## Install on Android

Open the hosted URL in Chrome, menu > **Add to home screen** > Install. Then Settings > App notifications, and add the calendar reminder.
