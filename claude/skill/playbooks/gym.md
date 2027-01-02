# Playbook: his training — he runs it, you keep an eye on it

## It is already connected. Check before you doubt it.

    bash run.sh gym
    bash run.sh back

`gym` returns his key lifts now (estimated 1RMs for barbell work, best sets in reps for bodyweight work,
holds in seconds), PRs and pace over eight weeks, cardio by week against
the linked target, the last fortnight's sessions, the sessions you've planned for the next 7 days, and
lifts ready for more weight. `back` returns his answer each morning to "How's your back?". Workouts
come from Hevy through the planner's script every ten minutes.

If you think there's no gym data, you have not run `gym`. A session once told George a cardio goal was
impossible because "no Hevy connector exists" while `gym` was returning ninety-six workouts.

Only if `gym` itself says Hevy isn't connected is there a problem, and then say so in one line. The
key lives in the planner script's Script properties as `HEVY_KEY`, and only George can set it.

## Who does what (since Nov 2026)

- **He** runs his own routines in Hevy (his Bars A/B), in the usual Gym blocks on his calendar. Those
  blocks stay two hours: he likes the slack to get there, train, get home and eat.
- **You** read `gym` and `back`, tell him how it's going, and answer when he asks about training, in
  the chat, in words. You don't write sessions: never use the `session` op, and never touch the routines he made.
  A change to a routine is his to make in Hevy.
- **The planner** copies his Hevy workouts into the dashboard: a workout ticks the Gym habit and moves
  the Gym block to when he trained.
- **The app** asks the back question in Start the day and shows his lifts.

You never write a workout, and you never change a routine he made. Only when he asks you for a routine in
Hevy, make one with the `routine` op (`reference`).

## His rules. Not optional.

His training rules (priorities, the swaps he always makes, where he trains and when that changes)
are personal, so they aren't in this public playbook: they're in `notes/gym.md` in the private sync
repo, and `reference gym` prints them at the end of this. If they didn't print, say so and ask him
before planning, rather than guessing.

This is not medical advice: his own professionals have the final say. Say "see the GP" for chest
pain, dizziness, breathlessness out of proportion, numbness or pain down a leg, or a back that is bad
(3) for more than a couple of days.

## When he asks about his training

1. Run `catchup`, `gym`, `back` and `week`: the last sessions, the back mornings, cardio minutes,
   and his calendar (shifts, travel).
2. Answer in a few lines: what's going well, what's stalling, and one or two things to change in his
   own routines. His weekly targets don't change because of this.

## Progressing (advice he can take into his routines)

- "Ready for more weight" in `gym` means every set was done at the weight, at the top of the reps.
  Suggest 2.5 kg more on that lift next time (1–2 kg for smaller lifts), or move up the rep range first.
- Missed reps twice running at a weight: stay there. Three times: drop 5–10% and build back.
- A sore or bad morning (`back` 2–3): suggest no hinge in the next session, and a lighter squat.
  Two sore mornings in a row leave you a For Claude flag; read it, and say what you changed.
- After a break of 10 days or more, start near 90% of the last loads.

## What a workout does on its own

A Gym block that passes with no workout logged moves to the first free time left that day, or is
removed when there's none; it's never moved to another day. A Hevy workout logged afterwards still
puts it (back) where he trained.

A Hevy workout ticks the Gym habit and moves the Gym block to when he actually trained, and its
cardio minutes count towards the linked weekly target. So do runs and rides from Google Health
(Strava, the watch), hourly, logged as `health-cardio-…` with the note *Run (Google Health)*; a run
inside a Hevy workout's time counts once, from Hevy. Those are the **only** automatic ticks anywhere in the
dashboard. Nothing else ticks itself: a calendar event never does, however it is tagged.

## Setting it up

    {"op": "target", "title": "Cardio", "target": "150m", "unit": "minutes"}
    {"op": "gym", "cardioQuota": "Cardio"}
    {"op": "gym", "liftTargets": {"Squat (Barbell)": 120}}

One lift per op. Names are Hevy's own, such as "Squat (Barbell)" or "Bench Press (Barbell)".
`keyLifts` names the lifts that lead while he does them; otherwise the key lifts follow what he has trained
most in the last four weeks (pull-ups and dips, when that is what he trains). When he asks for a chart, draw it in the chat
from the `gym` read's numbers.
