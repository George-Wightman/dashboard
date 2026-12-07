# Dashboard widgets (Android)

Home-screen widgets for the dashboard: **Today** (the day as a short calendar), **Fuel**, **Hebrew**,
**Body**, **Goals**, **Countdown** and **This week**. Each is a small copy of a Daylight tile; a tap
opens that tile big in the dashboard (`?big=fuel`), and a tap on its time fetches it again.

**Hebrew** is its own thing (docs/superpowers/specs/2026-11-02-hebrew-nudges-design.md): the Hebrew
app's paper and ink, one card at a time (a word or phrase of the day, encouragement, the week's numbers,
a gold day), the week as seven dots along the bottom, and a tap opens the Hebrew app. The card comes
from `js/hebrew-voice.js` with a `nextAt`, and the widget sets an alarm to ask again then, so it changes
when a slot turns or a shift ends rather than whenever Android wakes it. Tap the label to fetch again.
It's laid out to fit a tall widget (2 × 4) as well as a wide one.

## How it works

- The planner's web app (the same address as Claude's relay) answers `{"glance": key}` with a summary:
  for each widget a title, a number and caption, and a few lines (`js/glance.js`, `planner/glance.js`).
  What the widgets say is decided there, so changing the wording needs no new app.
- Two things a widget can change, and no others (`planner/glance.js`, `applyGlanceAct`): the ○ at the
  end of a row on **Today** ticks that task or habit for today, and **+15** on **Hebrew** adds fifteen
  minutes of Hebrew done away from the app. The app sends `{"glance": key, "act": …}`; the planner
  writes it to the dashboard and answers with the tiles as they now are, and the widget shows "…" until
  then and a line saying what happened. A tap anywhere else on a row still opens the dashboard.
- The app only lays that out (`app/src/main/java/.../Widgets.kt`), keeps the last answer for when
  there's no signal, and asks again at most every five minutes (Android wakes widgets every 30).
  A fetch Android starts (that half-hourly wake, the Hebrew card's alarm) goes through WorkManager,
  which waits until Android lets the app use the network. While the phone is idle Android blocks a
  background app's network, so a plain request fails and the widget keeps yesterday's card with a ⚠.
  A tap fetches straight away, because Android lets an app use the network when you've just touched it.
- The key lives in `glance.json` in the sync repo as a SHA-256. `node claude/glance-setup.mjs` makes a
  new one (the old stops working) and puts it in `calendar.widgets` in the dashboard's data, where
  **⚙ → Phone widgets → Connect** hands it to the app. Delete `glance.json` to switch the widgets off.

## Building

GitHub Actions builds it (`.github/workflows/android.yml`) on every push under `android/`: the unit
tests (which also draw every widget, day and night, into `shots/`), then an unsigned release build.
Both go to the `android-builds` branch.

It's signed on the laptop, with a key that never leaves it (`~/.dashboard-android/`):

    node android/sign.mjs

which downloads the latest unsigned build, signs it, and puts `Dashboard widgets.apk` in Google Drive
(`My Drive/Projects/Dashboard widgets/`, next to this repo). On the phone: open it from Drive, allow installs from Drive once, and
install. A newer build installs over the last (same key, higher version).
