# Dashboard tool reference

Run from this skill's folder: `bash run.sh <read> [argument]`, or `bash run.sh apply` with JSON on a
quoted heredoc (`<<'EOF'` … `EOF`). Ids are what the tool shows after `#` (any unique start of at
least 4 characters works). Dates: `YYYY-MM-DD`, `today`, `tomorrow`, `yesterday`.

## To do this → run this

Pick the row, not the whole file. The detail for each command is below.

| You want to | Read | Then change with |
| --- | --- | --- |
| Catch up at the start of a chat | `catchup` | whatever it turns up |
| See what's on today | `today` | `done`, `log` |
| Find something by name | `find <words>` | — |
| See everything coming up | `list` | `task`, `edit` |
| Give a task a length or a set time | `list` | `edit` with `minutes` / `time` |
| Put the detail behind a short title | `list` | `edit` with `notes` |
| Mark a day, or some hours, off | `planner` | `off` |
| Write the line at the top of George's day | `today` | `brief` |
| Count down to a date (the assessment centre, a birthday) | `week` | `countdown` |
| Mark days in the EU, or a visit he's planning (90 days in any 180) | `week` | `eu` |
| Break a big job into stages | `goals` | `plan` |
| See what needs you | `attention` | `edit`, `off`, `brief` |
| Check his training | `gym` | `gym` settings, the Gym habit's `notes` |
| Check what he's eaten, and correct a big miss | `food`, `photo <meal id>` | `meal` |
| See how a piece of work went, in his words | `checkins`, `catchup` | `edit` with `notes` on the next attempt |
| Change how the calendar books | `planner` | `planner` |
| Review how the dashboard itself is being used | `usage [days]` | whatever it shows is ignored or breaking |
| Tell the app's developer something | `handoffs` | `handoff` |
| Leave a note George will read | `flags` | `flag` |
| Discover supported controls without reading everything | `capabilities [topic|op]` | — |
| Inspect one record's full controls | `inspect <id>` | `details`, `edit` |
| Add readiness, checklist or success criteria | `capabilities details` | `details` |
| Make a simple conditional follow-up | `reference workflows`, `workflows` | `rule`, `report` |
| Review goal direction and suggest next steps | `reference reviews`, `inspect <goal-id>` | `review` |
| Look someone up on his family tree, or save new research to it | `family [name or id]` | `family-write <tree.json>` |
| Check a batch without writing | `preview` with the same JSON as apply | `apply` after checking the result |

Four jobs have a playbook of their own. Read the playbook **first**, before any of the reads above:

    bash run.sh reference calendar    # anything touching his Google Calendar
    bash run.sh reference planning    # "plan my week", or any reshuffle
    bash run.sh reference gym         # his training: coaching, sessions, the back
    bash run.sh reference food        # his meals: checking estimates, corrections, maintenance

If a command the tool mentions isn't in this file, this copy is older than the tool: run
`bash run.sh reference` for the current one.

## Reads

### `capabilities [topic|op]`
A compact, current capability index. Topics: `details`, `workflows`, `reviews`; an op name lists
its accepted top-level fields. No dashboard or API request is needed for discovery.

### `inspect <id>`
One record, excluding merge metadata, plus its blockers and linked rules. Use this before changing
advanced controls. Unlike the compact list, it shows the actual saved details.

### `workflows`
Enabled/paused rules, the ten most recent outcomes and rule runs, and ten recent goal reviews.
Inspect a shown ID for the complete record. Queued is not completed; a review requires the
existing Apps Script planner and its `GEMINI_KEY`.

### `today`
Today's list: suggestions waiting for ✓/✕, then to do, then done. Tasks carried over from earlier
days say *from Tue*; habits show their streak; weekly targets show this week's total.

### `week`
This week's weekly targets and times-a-week habits against their numbers.

### `goals`
Live and suggested goals, with progress, their milestones (`[x]` done, `?` suggested) and the items
linked to them.

### `list`
Everything live beyond today: upcoming tasks by date, every habit and how it repeats, every weekly
target.

### `find <words>`
Items, goals, milestones and flags whose title contains the words, archived ones included (so they
can be found again).

### `day <date>`
One day: what was on it, what was ticked, and any amounts logged.

### `history`
The last three weeks, day by day, as done/total.

### `catchup [days]`
Everything since the last catch-up, for the start of a chat. First, when Start the day isn't done
yet, one line saying what's missing (back, yesterday closed, yesterday's meals). Then every open note George left you
(the *Note for Claude* widget, or ⚑ → For Claude), oldest first, with when and what he was doing.
Then each day's score, what he ticked and
when (and who ticked it, when it wasn't him), what wasn't done, what was pushed or counted as missed;
every check-in in that time; new flags; workouts from Hevy; what he moved or deleted in Google
Calendar; the planner's notes today; what needs attention. Then it records the catch-up, so the next
one starts there (it says so on its last line). At most the last seven days. The first ever catch-up
covers yesterday and today. `catchup 3` reads the last three days and leaves the marker where it is.
When George has a map, it ends with the map too (see `map`).

### `hours`
His work hours and pay (Money's Hours section), from his shifts in RotaCloud (the planner copies
RotaCloud's feed into its own shifts calendar, the one `workCalendar` names, every run; never add or edit a shift there by
hand, the next run puts it back): the pay rules, hours in
this pay period, the next pay with the hours booked or done in it and roughly what it'll be, his
average week, each payslip's paid hours against the calendar's hours in that period, and RotaCloud's own
hours for it (a gap means a missing shift or a pay mistake), shifts booked ahead, and Work events not counted because their
title isn't a shift. He says the calendar is accurate: a shift on it happened.

### `money`
His money (`reference money` first, the playbook): the start date, the next pay, what he'll have at
the start, his average month by category, month by month to the start (`~` is planned), this month so
far, Salzburg against the UK per week, and plan lines. `money-import <file.json>` merges a ledger you
built from his statements into money.json.

### `family [name or id]`
His family tree, researched in its own Claude project and kept as `family/tree.json` beside data.json
(the Family tree tile shows it). With nothing after it: how many people, generations and timeline
events, and how sure the tree is. With a name or an id: that person in full (parents, children,
the link to their parents and what carries it, life, records, timeline), or everyone the words match.
`family-write <tree.json>` replaces the whole file, once it checks out (every parent and sibling id
is a person, statuses and event confidences are from the list; the shape is at the top of
`js/family.js`). If the sandbox refuses the write, commit `family/tree.json` to the sync repo with
git instead. Its pictures are files in `family/images/` in the sync repo, listed in tree.json's `images`
with who each belongs to (the shape is at the top of `js/family-images.js`). Only the family tree project writes it: anywhere else, read it and leave it.

### `map`
His Civ-style map, worked out from his day scores: tiles, tiles waiting to be claimed, a golden age
(three finished days in a row), barbarian camps and what they're heading for (they come from what he
missed: a missed gym heads for the gym; one camp per track, and on a missed day only the camps of
what he missed raid), raided tiles, cards waiting to be placed, the next building
on each track, and the last turn. Use it to encourage and to name what slipped ("barbarians are two
tiles from the gym because it's been missed twice"). It lists how many places are still hidden,
never which: they're his to discover, so don't tell him. You can't claim tiles or place cards for
him; those are his choices, in the app.

### `checkins [days]`
Check-ins from the last 14 days (or `days`), newest first: the day, the task and its id, whether it
was asked on a tick or when its block passed unticked, and then Gemini's `summary` and his own words,
or *not answered*, or *skipped*.

### `journal`
The old name for `checkins`, for older copies of the skill. The retired Coach's conversations,
entries and digests are still in the data, but nothing reads them.

### `flags [feature|bug|claude|note]`
Open flags, grouped by what they're for, each saying who wrote it (George, the retired Coach, Claude
or a follow-up rule). **Feature** and **Bug** are George's requests for changes to the app. **For
Claude** is something to act on or keep in mind: George's own notes for later and the old Coach's
handoffs from his conversations — treat both as George's words. `archive` marks one addressed. **Note** is something left for George to read. Give
a kind to see one group, e.g. `flags claude`. Flags written before kinds existed are grouped by who
wrote them. George can change a flag's kind in the ⚑ panel.

### `handoffs`
Handoffs still open — what you or an earlier chat told whoever maintains the app, and nobody has
dealt with yet. Read this before writing one, so the same fault isn't reported three chats running.

### `handoff <name>`
One handoff in full, by any unique start of the name `handoffs` shows.

### `changes [n]`
Your own last n changes (10 by default), with their ids for `undo`.

### `planner`
The calendar planner: when it last ran (and any problem), its settings, anything it couldn't use, and
its notes today (*Moved Job search ×2 on Wed to 15:15 (Shift)*), priority areas, area colours, day
hours, and the colours George's calendars already take. `week` also lists coming time off and what the
planner booked for the next seven days (`~` marks a rough time).

### `attention`
What needs you: tasks with no length, tasks carried over 3 days or more, weekly targets behind pace,
and what the planner couldn't fit or use. Fix what you can; tell George the rest.

### `reference [topic]`
With no topic: this file, from the live tool rather than the copy in this folder. Read it whenever the
tool mentions an op or a read you don't recognise, and whenever run.sh says these docs are older than
the tool.

With a topic — `calendar`, `planning`, `gym` or `food` — a short playbook for that job: which read to run
first, what to change, and what never to touch. **Read the playbook before you start**, not after
something has gone wrong. Each is a page, and each exists because a session got that job badly wrong
without it.

### `hours`
One part per op. `{"op": "hours", "pay": {"rate": 15, "holidayPct": 12.07, "cutoff": 20}}` — the
hourly rate, holiday pay on top (%), and the last day of the month whose hours that month's payslip
pays. `{"op": "hours", "payslip": {"period": "2026-03", "paid": "2026-03-27", "hours": 10,
"holiday": 18.11, "gross": 168.11, "tax": 0, "ni": 0, "net": 168.11}}` — read off a payslip PDF he
gives you. Add `"from"` and `"to"` (the first and last day of work it paid) when the hours don't fit
the cut-off rule: match its hours to the calendar to find them; never record his NI number, address or employee id. `{"op": "hours", "shifts": [{"eventId":
"…", "start": "…", "end": "…", "title": "…"}]}` — imports shifts from before the planner started
recording them (read them from the Work calendar, which holds his hand-made shifts from before RotaCloud, with the calendar connector); ones the planner
already has are skipped. `{"op": "hours", "periodEnd": {"period": "2026-11", "to": "2026-11-19"}}` —
the last day of work a month's pay covers when it isn't the cut-off (the next period starts the day
after; `"to": null` goes back to the cut-off). He can also change both dates in Money's pay period
breakdown. `{"op": "hours", "count": {"eventId": "…", "on": true}}` — counts an event
whose title isn't a shift (or `false` leaves a shift out). Never touch `work:` records: they're the
map's hammers.

### `gym`
Training from Hevy: whether it's connected (and any problem), each key lift now (the ones set with `keyLifts`
while he's doing them, else his most trained in the last four weeks: a lift by estimated 1RM, a
bodyweight exercise by its best set in reps, a hold in seconds; last top set, last PR, pace a week over
8 weeks, its target and roughly when it'll be reached). Holds (planks, L-sits) are not cardio. Cardio
against the linked weekly target and by week, the last 14 days' sessions in a line each, and the
settings. Then the sessions you've planned for the next 7 days — each with its exercises, whether
the planner has put it into Hevy yet, and whether he trained it — any problem putting them into Hevy,
and lifts from the last 14 days' sessions done in full at the weight ("Ready for more weight").

### `back [days]`
His answer to the morning question "How's your back?" — fine, stiff, sore or bad — for each of the
last 14 days (or `days`) he answered, oldest first, and the counts. Two sore mornings running also
leave you a For Claude flag. Read it before writing a session with a hinge or a heavy squat.

### `usage [days]`

How the dashboard is really being used, over the last 14 days (or the number you give, up to 90).
Run it when George asks for a review of the app, what he uses, or what to cut.

- **The app**, counted on each device (laptop, phone): days opened, opens, minutes on screen, the
  hours it's opened at, where an open came from (a widget, a notification, a shortcut), which tiles
  were opened big and which never were, hidden tiles, taps by control (`where/control`), sync times
  and the file's size, and errors with their file and line.
- **What the records show**: ticks by who made them and how many of his own were after 20:00 or in
  a batch; check-ins asked against answered; meals and how late they were logged; the morning back
  question; flags; calendar edits; days Claude changed things; features with no records at all.
- **The synced file**: its size, by part.

Counts only: no titles and nothing he typed. A device shows up once it has reloaded into a build
with the usage log. Read it as evidence: something untouched for weeks is a candidate to simplify
or remove, and an error line is a bug to write up with `handoff`.

### `food [days]`
Meals over the last 7 days (or `days`), newest first: each with its time and slot, Gemini's name for
it, the protein and calories counted (with the portion he chose, or your correction and why), his own
words, and its photo's path in the sync repo (or that it's still on his phone). Protein against the
target for each day; the week's calories against maintenance; the batches cooked this week, with what
went in and how much of each pot he has logged; how many meals are waiting to be estimated. Read
`reference food` first.

### `photo <meal id>`
Saves that meal's photo from the sync repo to a local file and prints the path, so you can open it and
look before correcting an estimate. A meal whose photo hasn't been uploaded yet says so.

## Ops

Every op is an object with `"op"`. Add `"suggest": true` to `task`, `habit`, `target`, `goal` or
`milestone` to make it a suggestion instead of live.

An op handed a field it doesn't have says so and carries on without it. **Read those notes** — they
mean something you asked for didn't happen, and George won't know unless you tell him or send it
again properly. Use `preview` to reject ignored fields before writing. Plan entries retain area,
notes and details; tasks and habits also retain minutes, time and priority, and link to the plan's goal.

### `task`
`{"op": "task", "title": "…", "date": "2026-09-18", "area": "Job", "goal": "<goal id>"}` — only
`title` is required; `date` defaults to today. For the calendar: `"minutes": "2h"` — its length, 5
minutes to 12 hours (`"45m"`, `"1h30"`, or a number of minutes) — and `"time": "14:00"` for a fixed
start, which makes it a fixed event in the calendar. `"notes": "…"` — the detail behind a short title
(up to 1000 characters; shown under it, and at the top of its calendar block); `"priority": true` —
booked first, starred. `"series": "Role plays"` — work that only makes sense in order: the planner
books a series by `order` (a number, which `task` takes too) and never puts a later one before an
earlier one (`reference planning`).
`null` clears it on an edit. A date or time that breaks the order comes back with a `Note:`.

### `habit`
`{"op": "habit", "title": "…", "repeat": {…}}` — `repeat` defaults to every day. Shapes:
`{"kind": "daily"}` · `{"kind": "weekdays", "days": [1, 3, 5]}` (1 = Mon … 7 = Sun) ·
`{"kind": "perWeek", "n": 3}` · `{"kind": "weekly", "day": 5}` · `{"kind": "monthly", "date": 1}`.
Also `area`, `goal`, `minutes` (its length, as for a task), `notes` and `priority`, and `"time":
"09:30"` — a set time of day, which books it at that time on every day it's due rather than letting
the planner slot it in. A habit linked to its own calendar events (`habitEvents` in the planner's
settings) ignores `time`: those events are already its sessions. A habit's session — one of those, or
a block the planner booked for it (Hebrew practice, reading; not one with a set `time`) — that passes
unlogged moves to the first free time left that day, or is removed when there's none: never to another
day, and never over anything already booked (a note on the day says which). A task's block still waits
for its tick.

### `target`
A weekly target. `{"op": "target", "title": "Applications", "target": 5, "unitLabel": "applications"}`
for a count, or `{"op": "target", "title": "Hebrew", "target": "5h", "unit": "minutes"}` for time
(`"90m"`, `"1h30"`, `"1.5h"`). Also `area`, `goal`, `notes`.

### `goal`
`{"op": "goal", "title": "…", "targetDate": "2026-12-01", "why": "…", "milestones": ["…", "…"]}` —
progress is by milestones ticked. Also `notes`.

### `milestone`
`{"op": "milestone", "goal": "<goal id>", "title": "…"}`.

### `plan`
A bigger job broken down, all as suggestions:
`{"op": "plan", "goal": {"title": "…", "targetDate": "…", "why": "…"}, "milestones": ["…"],
"tasks": [{"title": "…", "date": "…"}], "habits": [{"title": "…", "repeat": {…}}],
"targets": [{"title": "…", "target": 3, "unitLabel": "…"}]}` — every part is optional, but it needs a
goal or at least one habit, target or task. Milestones need the goal.

### `done`
Tick a task or habit (`"day"` defaults to today), or a milestone: `{"op": "done", "id": "…"}`.
Weekly targets take `log` instead.

### `undone`
Untick: `{"op": "undone", "id": "…", "day": "yesterday"}`.

### `log`
An amount on a weekly target, or on a goal measured by a number:
`{"op": "log", "id": "…", "amount": "45m", "day": "today", "note": "…"}`. Time targets take `"45m"`,
`"1.5h"`, `"1h30"`; counts take a number.

### `edit`
`{"op": "edit", "id": "…", "set": {"title": "…", "date": "…"}}`. Editable — tasks: `title, date,
area, goalId, order, minutes, time, notes, priority, series`; habits: `title, area, goalId, repeat, order,
minutes, time, notes, priority` (`null` clears a length or time); weekly targets: `title, area,
goalId, target, unitLabel, order, notes`; goals: `title, targetDate, target, unitLabel, why, order, notes`
(`target: null` measures by milestones); milestones: `title, done, goalId, order`. A weekly target's
unit can't change — archive it and add a new one. The fields can also sit beside `id` without `set`.
A `Note:` comes back when the change leaves a task on a day its area has off, or at a time already gone
on its own date.

### `archive`
`{"op": "archive", "id": "…"}` — archives an item, goal or milestone (history is kept), removes a
logged amount or tick, or marks a flag addressed. Use `dismiss` for a suggestion. A task George has
said is no longer needed takes his reason: `{"op": "archive", "id": "…", "released": "Alex already
sent the list"}` — once today has locked, that keeps it from counting as a miss. It works on a task
that's already archived too (the planner archives one whose block he deleted). Only with his reason,
never to tidy a bad day.

### `accept`
Take on a suggestion: `{"op": "accept", "id": "…"}`. On a suggested goal it takes on the goal and its
milestones; its habits, targets and tasks stay suggestions to accept one by one.

### `dismiss`
Turn a suggestion down: `{"op": "dismiss", "id": "…"}`. On a suggested goal it also dismisses
everything proposed with it.

### `flag`
Leave a note George himself will read: `{"op": "flag", "text": "…"}`. It is filed as a **Note**;
`"kind"` (`note`, `feature`, `bug` or `claude`) files it elsewhere — only use another kind when
George asks you to log a feature request or bug for him. At most 1000 characters, and it
is refused rather than cut if it's longer. Anything meant for whoever maintains the app — and
anything that needs more room than that — is a `handoff`.

### `handoff`
Tell whoever maintains the app something about the app itself:
`{"op": "handoff", "title": "Stale docs", "text": "…"}`. **There is no length limit on `text`** — put
the whole thing in: what you were trying to do, the exact JSON you sent, what the tool said back,
what you expected instead, and what you had to do in the end. It becomes its own file in the sync
repo, so nothing is clipped and none of it reaches George's list.

Use this rather than `flag` for anything aimed at the app's developer. `flag` is for notes George
himself will read, and it's capped at 1000 characters. Check `handoffs` first: if it's already there,
don't write it again.

### `undo`
Undo one of your own changes, by the id `changes` shows: `{"op": "undo", "change": "…"}`. Anything
George has changed since is left alone, and the tool says so.

### `planner`
Change the calendar planner's settings; every other setting is kept.
`{"op": "planner", "hours": ["08:30", "18:00"]}`. Settings: `hours` (two times, the planning hours),
`gapMinutes` (0–60, clear time around events), `defaultMinutes` (5–240, a task with no length),
`maxBlockMinutes` (30–480, the longest block), `days` (1–14, how far ahead), `exactDays` (1–7, days
with exact times), `firmUpHour` (12–23, when the next day turns exact), `ignore` (calendar names, by
their start), `areaCalendars` (`{"Job search": "Application"}`), `defaultCalendar` (`"main"` or a
name: where tasks of an area with no calendar go, and, unless it's main, a calendar whose own events
become tasks), `habitEvents` (`[{"habit": "Gym", "calendar": "Gym", "title": "Gym"}]` — a habit by id or the
start of its title, and the events that are its sessions), `priorityAreas` (areas booked first and
starred), `workCalendar` (the calendar whose events are his shifts, for Hours and
the map's hammers; his is the planner's own copy of RotaCloud), `uncountedAreas` (areas booked as reminders that never count as a miss, like `["Food"]`:
still worth their hammers when done), `areaColors` (`{"Assessment centre": "Grape"}` — Google's colour names: Lavender, Sage, Grape,
Flamingo, Banana, Tangerine, Peacock, Graphite, Blueberry, Basil, Tomato; not one George's calendars
take, nor two areas alike), `dayHours` (`{"2026-09-18": ["09:00", "13:00"]}`), `areaHours`
(`{"Food": ["16:30", "20:00"]}` — an area booked only in its own hours, inside the day's hours or not:
cooking in the evening rather than first thing), `checkins` (`true` brings back the question and ping after each unticked block; off by default, the day is closed once in the evening instead), `nudges` (`false` turns off
the pushes before a miss: Start the day at `morningAt` (and again at 10:00 if untouched), a session half an
hour ahead; on by default, at most four a day), `morningAt` (when the Start the day push comes, his
time, `"07:00"` to `"09:30"`; `"08:00"` by default), `duolingo` (George's Duolingo username, `""` to stop: the
planner adds his Hebrew course's XP to the day as a `duolingo:<day>` log on Hebrew practice. A
Duolingo-only day keeps the streak but isn't ticked or counted as done; rows say *Duolingo only (N XP)*). `areaCalendars`,
`areaColors`, `dayHours` and `areaHours` change one key at a time; `null` removes a key.
A block the planner booked stays where it is from run to run; it moves only for a clash, or earlier
when that's the only way the day fits its work.

### `off`
Time off. `{"op": "off", "start": "2026-09-16", "end": "2026-09-17", "areas": ["Job search"], "reason": "…"}`
— whole days (dates, `today` or `tomorrow`; `end` defaults to `start`), or a stretch of hours
(`"2026-09-18T13:00"` to `"2026-09-18T19:00"`). `areas` left out covers everything. Whole days excuse
what they cover — nothing is booked, streaks are safe, dated tasks move on — while hours only keep the
planner out. Cancel: `{"op": "off", "cancel": "off:2026-09-16"}`.

### `brief`
The line at the top of George's list: `{"op": "brief", "text": "…", "day": "tomorrow"}` (`day`
defaults to today; up to 500 characters). Writing one for a day replaces it.

It is intent, not a schedule: say why the day matters and how to approach it, and don't name the
tasks on it. The planner rebooks work between days, so a brief naming tasks simply goes stale.

### `countdown`
`{"op": "countdown", "title": "Assessment centre", "day": "2026-10-05"}` — a date George is counting
down to, shown with the days left in his Countdown widget; nothing is booked for it. `week` lists them
with their ids; `{"op": "countdown", "cancel": "count:2026-10-05:1"}` stops one.

### `eu`
`{"op": "eu", "from": "2026-11-20", "to": "2026-12-04"}` — marks those days in his EU days tile, both
ends included (the days he flies in and out count under the 90-in-180 rule). Past days are days he was
there; later ones are a visit he's planning. `"clear": true` unmarks them instead. One day: just
`from`. The reply and the `week` read say how many of the 90 he's used, his next visit, and the first
day his plans go over 90, if they do. Tell him when they do, and when he'd have days back.

### `gym`
Hevy's settings on the dashboard (nothing here is sent to Hevy). `{"op": "gym", "cardioQuota":
"Cardio"}` — the weekly target (in minutes, by title or id) that workouts' cardio minutes count
towards; `null` unlinks it. `{"op": "gym", "liftTargets": {"Squat (Barbell)": 120}}` — a target in the
exercise's own unit (estimated 1RM kg for a lift, reps for "Pull Up", seconds for a hold), one per op,
`null` removes it. `{"op": "gym", "keyLifts": ["Squat (Barbell)",
"Bench Press (Barbell)", "Deadlift (Barbell)"]}` — the lifts that lead whenever he's been doing them in the last four weeks (Hevy's exercise names).
`{"op": "gym", "habit": "Gym"}` — the habit a workout ticks (by id or the start of its title).

### `routine`
A routine George keeps in Hevy and starts whenever he likes, with no day and no task. **Only when he asks for
one.** The planner puts it in his "My routines" folder in Hevy within about 10 minutes; `gym` says when it's there.

    {"op": "routine", "key": "upper-band", "routine": {
      "title": "Upper band", "note": "Red = 11 kg, purple = 27 kg.",
      "exercises": [
        {"name": "Chest Press (Band)", "sets": 4, "repRange": [10, 15], "kg": 27, "restSec": 90, "note": "Purple."},
        {"name": "Seated Row (Band)", "sets": 4, "repRange": [10, 15], "kg": 27,
         "make": {"type": "weight_reps", "muscle": "upper_back", "other": ["biceps"], "equipment": "resistance_band"}},
        {"name": "Side Plank", "sets": 3, "seconds": 30}]}}

`key` is your own name for it: the same key again replaces the whole routine, **and overwrites anything he changed
in it in Hevy**, so ask him first. Up to 30 exercises. `name` is Hevy's own; one Hevy doesn't have needs `make`
(`type` is `weight_reps`, `reps_only` or `duration`) and is added to his exercises once. Hevy's API can't delete, so
get the names right. Timed exercises take `seconds`, the rest `repRange`; only weighted ones take `kg`.

### `session`
**Don't use it.** Since Nov 2026 he runs his own routines in Hevy; this is kept only for old records.
A training session on a dated task (`reference gym` first). The planner puts it into Hevy as a routine
in his "Dashboard" folder (within 10 minutes), the calendar block shows its lines, and a workout he
saves from that routine ticks the task.

    {"op": "session", "date": "2026-10-21", "time": "17:30", "session": {
      "name": "Legs A", "note": "Brace and breathe between reps.",
      "exercises": [
        {"name": "Squat (Barbell)", "sets": 3, "reps": 5, "kg": 95},
        {"name": "Trap Bar Deadlift", "sets": 3, "reps": 6, "rpe": 7},
        {"name": "Bulgarian Split Squat", "sets": 3, "reps": 8, "kg": 16, "each": true},
        {"name": "Chest Supported Incline Row (Dumbbell)", "sets": 3, "repRange": [8, 12], "kg": 22.5}],
      "cardio": {"kind": "Bike", "minutes": 25, "hr": [118, 138]}}}

With a `date` (today or later) it makes the task (title `Gym · <name>` unless you give `title`;
Health, 75 minutes; `time` optional). With an `id` instead it puts the session on that task, replacing
any session there (the task's own notes stay, with the session's lines after them); it takes no
`date` or `time` then — move the task with `edit` first;
`"session": null` clears it. Each exercise: `name` exactly as Hevy names it (the op refuses anything
else and names the closest), `sets` 1–10, `reps` 1–50 or `repRange` [low, high], and optionally `kg`,
`rpe` 5–10, `each` (each side), `restSec`, `note`. RPE, "each side" and the cardio go in the routine's
notes, since Hevy's sets have no field for them.

### `meal`
Food (`reference food` first). `{"op": "meal", "id": "meal:…", "protein": 35, "kcal": 1050, "why": "the oil and
cheese"}` corrects a meal Gemini got badly wrong; the why is required and shown to George, and the
"correction replaces his number in every total. A meal logged twice: `{"op": "meal", "id": "meal:…", "remove": true,
"why": "logged twice"}`. A meal logged later than he ate it ("this was last night"): `{"op": "meal", "id":
"meal:…", "day": "yesterday", "time": "20:30"}` moves it (his time; either can be left out). On Start the day he
logs yesterday's food by taps: each meal's row offers the usual meals he's had there most recently
(two at most) and shares of the pots in the fridge; anything else is one meal in words, which Gemini
estimates, and "I cooked a pot" turns an ingredient list into a pot. When his usual changes ("my lunch
is now…"), save it with `"usual": {"name": …, "protein": …, "kcal": …, "slot": "lunch"}` so it shows on
that row straight away. Meals he tells you about in a chat:
`{"op": "meal", "log": "his words, amounts and all", "day": "yesterday", "time": "12:30"}` logs one as if he'd
said it in the app (his words, not a summary; `time` required); Gemini estimates it when the app next opens. Add `"slot": "dinner"` when the time alone would put it in the wrong row (a dinner after 21:30 is otherwise a snack), so Start the day doesn't offer that meal again.
Add `"items": [{"name", "qty", "unit", "protein", "kcal", "carbs", "fat", "fibre", "sugar", "veg", "fruit",
"oilyFish"}]` (and `"name"`, `"plants": […]`) to log it with your own estimate instead, counted at once:
the usual way since 17 Nov 2026 (`reference food` has the rules). Corrections, usual meals and batches take
the same carbs, fat, fibre, sugar, veg, fruit, oilyFish and plants.
Batches (a pot he cooks once and eats over a few days): `{"op": "meal", "batch": {"name": "Chilli",
"ingredients": "1kg beef mince, 2 tins kidney beans, 400g rice", "protein": 260, "kcal": 4200, "day":
"yesterday"}}` saves the whole pot (you work out the numbers from what went in). `{"op": "meal", "share":
"1/4", "of": "chilli", "day": "yesterday", "time": "12:30"}` logs his share of the whole pot (a number,
"1/4" or "25%"; `of` is the batch's name or id), exact at once. A share that takes the pot past 100% is
refused: check with him, then correct the batch or add `"over": true`. `{"op": "meal", "batch": {"id":
"batch:…", "protein": 300, "kcal": 4800}}` corrects a pot and every serving from it; `{"op": "meal", "id":
"batch:…", "remove": true, "why": "binned the rest"}` takes it out of the fridge (its servings stay).
`{"op": "meal", "fuel":
{"protein": 150, "maintenanceKcal": 2600}}` sets the daily protein target and his maintenance calories
(`null` clears maintenance); `fibre` (g a day), `fruitVeg` (portions a day), `plants` (a week) and
`oilyFish` (portions a week) set the balance targets.

### `back`
His back this morning, told in a chat: `{"op": "back", "score": "stiff"}` (fine, stiff, sore or bad;
`"day"` for another morning). The same answer as the app's four buttons, with the sore-two-mornings flag.

### `close`
Closes a day as the app's Close does: `{"op": "close", "day": "yesterday"}`. What's unticked counts as
not done, by name, and the planner books nothing more on it. Past days and today only. Tick what he did
(`done` with `"day"`) first.

### `morning`
`{"op": "morning"}` marks Start the day done, so the card and the morning push stop. Run it last, once
his back, yesterday's ticks, yesterday's meals and the close are in; it records what was left empty.

## Optional advanced controls

### `details`
`{"op":"details","id":"<item-or-goal-id>","set":{"successCriteria":"Finish one timed exercise and record the score","tags":["assessment"]}}`.
This merges the named detail fields. Arrays and nested objects replace that field as a unit.
Fields: `tags` (up to 12), `context`, `location`, `energy` (`low|medium|high|""`), `successCriteria`,
`notBefore`, `deadline`, `dependsOn` (up to 20 existing one-off task IDs), `checklist`
(`[{"label":"Read instructions","done":false}]`, up to 20), `requireChecklist` (boolean),
`outcomeForm` (see workflows playbook), `custom` (up to 20 lower_case keys with scalar values), and
`reviewEveryDays` (goals only; 0 off, 1–90 days). Dates may be relative in this op.
Only readiness and dependencies gate calendar booking. Deadline is advisory; context, location,
energy, tags and custom fields inform planning, not hidden scheduler rules. Use an empty array/object
to clear a collection, an empty string to clear text, or null to clear a date.
Standalone `task`, `habit`, `target` and `goal` creation also accept a `details` object (absolute dates).
Plan entries now retain area, notes and details; tasks/habits also retain minutes, time and priority.
Tasks in a plan link to its goal, so progress reviews can see them.

### `rule`
`{"op":"rule","title":"Review after practice","enabled":true,"definition":{"sourceId":"<task-id>","match":"all","conditions":[{"field":"score","op":"lt","value":60}],"actions":[{"type":"review","goalId":"<goal-id>"}]}}`.
Read `reference workflows`. Source must have the named outcome questions. New rules default to
paused. To pause: `{"op":"rule","id":"<rule-id>","enabled":false}`. Edits and re-enabling apply
to subsequent reports only; they do not replay earlier reports. Unknown fields are refused.

### `report`
`{"op":"report","id":"<task-id>","answers":{"score":55},"reported":true,"complete":true,"reportId":"<unique-request-id>"}`.
Only report facts George supplied. Answers are checked against the configured form; no guesses.
`complete` defaults false; true completes a task/habit after checking its dependencies/checklist.
`day` defaults today. `reportId` is optional, but reuse the same ID if retrying an uncertain save:
identical submissions are idempotent; a different answer with the same ID is refused.
Reports do not call an API from the CLI; the planner evaluates enabled rules at its next run.

### `review`
`{"op":"review","id":"<goal-id>"}` queues a progress/direction review (at most one request per
goal per logical day). Read `reference reviews`. It returns queued/completed status, not a claim
that an API call already happened. For recurring review, use details.reviewEveryDays on the goal.

### `preview`
The same JSON input as apply, validated in memory, with human-readable intended changes. Does
not save data, handoffs, diagnostic trails or issue AI calls. Unknown ignored fields fail preview.
It does not simulate future conditional actions. Inspect the affected records after applying.
