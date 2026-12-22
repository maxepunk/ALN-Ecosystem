# The road to the new engine (draft for sign-off, 2026-12-22)

This replaces the four long drafts of 2026-11-20. When the owner signs
it off, `docs/plans/ROADMAP.md` is amended from it. The detail that
nobody needs to read to decide is listed at the end.

## What it is for

The goal is a platform where a designer builds a whole game as a pack,
a technician installs it, a GM runs it, and players play by tapping
tokens. ALN is its first game. The build below changes today's engine
to match the decisions the owner made in November. Blue runs every ALN
session until one cutover to green, the spare Pi. No date governs it.

## How the build runs

- Today's engine is changed piece by piece, in today's repositories.
  Each piece ends with a whole engine that still plays ALN and passes
  every end-to-end test. Merging to main changes nothing ALN's players
  or GMs use, because blue has its own branch. The public copies of
  the scanners update as we merge.
- Before a piece changes code, tests pin down what that code does
  today.
- Each piece opens with its design, following the process in the Matt
  Pocock skills. The agent looks up the facts and asks the owner the
  decisions, a few at a time, each with a recommended answer. A
  question that has to be seen or tried gets a throwaway prototype.
  New terms go into the glossary, and lasting decisions into decision
  notes.
- What was agreed is written up as a spec, with its tests and a proper
  size, and split into small tickets. The owner approves the design
  before it is built.
- Each ticket is built test first and then reviewed. When a piece is
  finished, the agent looks back at what to do better in the next one.
- Each piece gives one pull request for each repository it touches.
  The owner merges it.
- Proposed: today's config tool is kept working as the engine changes.
  Its new pages come after show-ready.

## What the sizes mean

A size is a rough first guess at how much code changes, compared with
work already finished. Tests usually add as much again.

- **Small**: under about 1,000 lines. Like adding phases to the game
  clock in August, about 400 lines in the backend.
- **Medium**: about 1,000 to 3,500 lines. Like replacing Spotify with
  local music in May, about 3,300 lines.
- **Large**: more than that. Like the review and repair of the whole
  system in June, about 8,500 lines in the backend and config tool.

All fifteen pieces together come to about 43,000 lines. From 9 June to
12 September we changed about 35,000. Our earlier estimates ran low by
about half, so the real total could be twice as much. Lines of code do
not show the waiting: several pieces move at the pace of the owner's
time and of equipment at home and at the venue.

## The pieces

### 1. Bring main up to date and rebuild the test rig

- **Size.** Medium, mostly tests.
- **What is done.** The three pull requests waiting since September
  are merged. The test rig is rebuilt: one computer running the real
  video, music, sound and lights programs, with stand-ins for the
  equipment. The faults recorded on blue become tests. Pictures are
  taken of every screen blue has, to compare against later.
- **What it gives.** A way to check every later piece.
- **From the owner.** Merging the three pull requests.
- **Least certain.** How much of the rig can run in the cloud.

### 2. Design the GM scanner's layout

- **Size.** No code that is kept.
- **What is done.** The whole GM scanner is designed with the owner
  for the middle of a real session, one layer at a time, each approved
  before the next. It covers the game screens, the room's panels, the
  roster, notes and the accusation, moving money between accounts,
  advancing a phase, and what a GM sees when the backend is gone.
- **What it gives.** Every screen is then built once.
- **From the owner.** The most of any piece before the cutover:
  several conversations. One open question comes up here: whether
  paper documents are part of the pack, with "unlocked" recorded
  during play.
- **When.** It can start now, beside pieces 1, 3, 4 and 5. Pieces 6,
  7, 8, 9 and 12 build to it.
- **Least certain.** How many rounds it takes.

### 3. The session's record

- **Size.** Medium.
- **What is done.** Every scan, correction and event becomes a new
  line in a record that only grows. Scores and the session's data are
  worked out from it. What is wiped between groups, and what may still
  be added after a session ends, follow the owner's decisions.
- **What it gives.** Nothing that happened in a session is lost. A
  late scan lands in the session it was made in. The hardware scanner
  joins that in piece 11, because its stored scans do not say which
  session they are from.
- **From the owner.** Nothing.
- **Least certain.** Whether the rest of today's code can go on
  reading the session as it does now while the record goes in under
  it. This piece is the first proof that changing today's engine in
  place works.

### 4. A game's rules in the pack

- **Size.** Large.
- **What is done.** Verbs, scoring and formulas move out of the
  engine's code and into the pack. The backend and the GM scanner run
  the same rules code. A toy game scored in its own way proves the
  rules are not ALN's. A published pack is taken up when the next
  session is created, with no restart.
- **What it gives.** A designer can make a game that is not ALN.
- **From the owner.** Reading ALN's rules written the new way, before
  anything is built. The second game's eight verbs are written the
  same way on paper, as one test of the form. A few real session
  reports, to check that ALN's scores stay the same. The Director
  Console already keeps them.
- **Least certain.** Whether one way of writing rules fits very
  different games.

### 5. Messages and credentials

- **Size.** Large.
- **What is done.** The messages between the backend and the devices
  are defined in one place, and every program is checked against it. A
  screen that reconnects is updated the same way as one that stayed
  connected. The GM scanner's own lists are replaced by a copy of the
  record. Every device shows a credential and is sent only what the
  pack allows. Today's hardware scanners are still let in without one
  until piece 11 gives them theirs. The messages leave room for the
  second game, where a scanned band says which player is acting.
- **What it gives.** Every screen agrees. A device with an old pack or
  an old page fixes itself.
- **From the owner.** How a device is added to a kit.
- **Least certain.** Nearly every test of today's messages has to be
  rewritten.

### 6. Playing without the backend

- **Size.** Medium.
- **What is done.** A GM scanner that loses the backend shows results
  at once, marked "not confirmed", and hands them over later. A second
  computer can take a session over. A game with no backend runs by the
  same rules, and its record can be saved.
- **What it gives.** A lost connection or a dead computer does not
  stop a session.
- **From the owner.** Where the pages of a game with no backend are
  kept.
- **Least certain.** Two GM scanners that both lost the connection and
  took the same token.

### 7. The game screens

- **Size.** Large, probably the largest.
- **What is done.** The GM scanner's game screens in the new layout,
  with the roster, notes and the accusation, moving money between
  accounts, and advancing a phase by hand. The scoreboard page and the
  player scanner page are finished.
- **What it gives.** A GM scanner that helps in the middle of a game,
  and a session's story that no longer has to be pieced together.
- **From the owner.** Trying the screens as they are built.
- **Least certain.** How much changes once a GM tries them.

### 8. The room's equipment

- **Size.** Large.
- **What is done.** Video, music, sound, audio routes, Bluetooth,
  lights and the TV's browser are each driven the same way. Each gives
  one report of what it is doing and whether it is working. A crashed
  program is restarted a set number of times, then the GM gets a
  button. Music, lights, volumes and the TV come back after a restart.
  The panels are built to the new layout. Each name a pack uses for
  equipment is tied to the real thing only by the venue's settings.
- **What it gives.** Panels that show what is really happening. The
  backend's computer powers on into a running system.
- **From the owner.** Green set up at home by the time this piece is
  tested, with Linux, the engine and passwords of its own. With it a
  TV, a speaker, a light, a tablet, a hardware scanner, and a copy of
  the lighting scenes from blue.
- **Least certain.** What real equipment does that the test rig cannot
  show.

### 9. Cues, videos and held items

- **Size.** Medium.
- **What is done.** Cues, the video queue and held items work from the
  record and the equipment's reports. A cue can be timed from the
  start of a phase. A video or cue that was cut off is listed for the
  GM to run or drop.
- **What it gives.** After a restart the GM sees what was missed.
- **From the owner.** Nothing.
- **Least certain.** Cues that were part-way through when something
  failed.

### 10. The production's web name

- **Size.** Small.
- **What is done.** The kit's network answers to a real web name with
  a certificate. A tag's link can then open on any phone.
- **What it gives.** No more certificate warning. iPhone and Android
  scan a token the same way.
- **From the owner.** The name, access to its domain, one spare tag
  and two phones.
- **When.** Any time after piece 5 and before piece 11.
- **Least certain.** Whether real phones behave as the research says.

### 11. The hardware scanner's firmware

- **Size.** Medium.
- **What is done.** The scanner gets a credential, a version number
  and updates over the air. It checks that it is talking to the right
  backend, reads tags written either way, and shows a player the same
  as the phone page.
- **What it gives.** No cable after the cutover's one flash.
- **From the owner.** A spare hardware scanner at home. How to keep a
  way back to blue: scanners of the new engine's own, which the agent
  recommends, or flashing the venue's three each way. And whether to
  replace two of the firmware's libraries, whose licence (the GPL)
  would bind the firmware once it is public.
- **Least certain.** Updating over the air, which we have only read
  about and never tried on this board.

### 12. The preflight

- **Size.** Medium.
- **What is done.** One check before a session answers go or no-go,
  from the GM scanner or the command line. It says how deeply it
  checked each thing and what only a person can check.
- **What it gives.** Whether each part works, known before players
  arrive.
- **From the owner.** Nothing.
- **Least certain.** What it can honestly know about real equipment.

### 13. The report, the checks after a session and the tag tools

- **Size.** Medium.
- **What is done.** All three work from the record. The report keeps
  the form ALN's Director Console reads today. The tag tools write the
  link first and the token's id second.
- **What it gives.** The same report, from one complete source.
- **From the owner.** Nothing.
- **Least certain.** What the Director Console relies on now, because
  it has changed a lot since November.

### 14. Installing it, and ALN's content

- **Size.** Medium.
- **What is done.** Installing the engine, or going back a version,
  becomes one step each. The guide is rewritten. ALN's pack, settings
  and Notion sync are completed in the new form.
- **What it gives.** Updating a kit no longer needs a list of steps by
  hand.
- **From the owner.** Checking the list of hardware the engine
  requires.
- **Least certain.** What the guide misses until someone follows it on
  a clean computer.

### 15. The cutover

- **Size.** Small in code. The largest for the owner's time.
- **What is done.** Green passes the hardware checks at home with the
  finished engine. The scanners are flashed. There is one full
  rehearsal at the venue, going back to blue included. The tags are
  rewritten once the owner calls the new engine good.
- **What it gives.** ALN on the new engine.
- **From the owner.** The hardware checks at home, a rehearsal day at
  the venue, a review as GM, and the decision.
- **Least certain.** What only the venue shows.

## Show-ready

The cutover becomes the owner's choice when all four hold:

1. Green, set up from the guide, has passed the hardware checks at
   home. They are run first with the engine of the day, before piece 8
   is tested on it, and again with the finished engine.
2. Every test passes on the test rig, and the tests that need a real
   scanner, phone or tag pass at home.
3. One full rehearsal at the venue is done, the way back included.
4. The owner has reviewed, as GM, what looks or works differently.

## After show-ready

Each of these waits for a reason.

- **Photos during a session.** They only add to the record, and need
  the owner's rules on privacy and on how long photos are kept.
- **The config tool's new pages.** They only add screens, and six
  decisions about the tool's structure are still the owner's. With the
  first of them a designer who did not build the engine can try it.
  The passwords in today's repository are changed before that person
  does, if any are still in use.
- **More for players' devices, phones and hardware scanners alike.**
  Choosing between verbs, actions of two or three taps, and how many
  phones a kit can carry. ALN does not use them.
- **The second game.** Its design is well along: the loop and eight
  verbs are fixed, and the chart of which categories go together is
  still open. What it needs and the engine lacks is built with it: a
  score read off a graph, a hidden state that spreads between players,
  and its own screen.
- **Tools for writing a game's content**, in place of Notion.
- **The public release.** A licence, guides for strangers, and the
  passwords removed from the repository and its history.

## The owner's decisions, in the order they come up

| When | What |
|---|---|
| Now | Sign off this roadmap, or send it back. |
| Piece 1 | Merge the three pull requests. |
| As soon as it is signed off | Start on the GM scanner's layout. With it, whether paper documents join the pack. |
| Piece 4 | ALN's rules, as written the new way. |
| Piece 5 | How a device is added to a kit. |
| Piece 6 | Where the pages of a game with no backend are kept. |
| By piece 8 | Set up green at home. |
| Piece 10 | The web name. |
| Piece 11 | The way back for the hardware scanners, and the two libraries. |
| Piece 14 | The list of required hardware. |
| Piece 15 | Whether and when to cut over. |

## What this changes from what was agreed

- **No separate first version.** On 13 November the owner agreed to an
  order that began with a thin first version working from end to end.
  That was for an engine built from nothing. Today's engine already
  works from end to end and stays that way.
- **Today's config tool is kept working.** On 20 November the agent
  recommended leaving it broken until its new pages exist, because a
  separate engine meant reconnecting all of it. In place, only the
  parts a piece touches need changing: its scoring screen in piece 4
  and its login in piece 5. Signing off agrees to this.
- **Fifteen pieces, where there were twelve.** The engine's core is
  now four pieces, 3 to 6, so that each can be checked by itself.
- **The eight items moved into the build on 20 November are all still
  in it.** They are in pieces 2, 4, 7, 8, 9 and 10.

## How the sizes were reached

The middle column is the code the piece touches today, counted on
2026-12-22. The last is the agent's guess at how much of it changes or
is added, tests left out.

| Piece | Touches today | Guess |
|---|---|---|
| 1 | the rig's scripts and today's tests | 1,500 |
| 3 | session store and transactions, 3,200 lines | 2,500 |
| 4 | rules and pack loading in the backend, 3,600; the GM scanner's rules; the config tool's scoring screen | 5,000 |
| 5 | connections, web routes and commands, 4,900; the GM scanner's stores and network code, 6,900 with its rules; the config tool's login | 6,500 |
| 6 | the same stores | 2,000 |
| 7 | the GM scanner's game screens, 5,200; scoreboard, 1,900; player scanner page, 1,500 | 8,000 |
| 8 | the equipment code, 6,900; its panels and controls, 3,200 with those of piece 9 | 5,500 |
| 9 | cues, videos, clock and held items, 3,900 | 2,500 |
| 10 | settings and the kit's network | 300 |
| 11 | the firmware, 9,600 | 2,500 |
| 12 | today's small preflight, 160 | 2,000 |
| 13 | the report, 500; the checks after a session; the tag tools, 1,700 | 2,500 |
| 14 | the Notion sync, 2,000; the guide | 2,000 |
| 15 | fixes from the rehearsal | 200 |

## Where the detail is

- The tests for every decision:
  `2026-11-20-each-decision-and-its-test.md`. Each piece takes its
  rows from there when it opens.
- The way back to blue and the rule for borrowing equipment, the
  hardware list, the roadmap's list of deferred items and the list of
  temporary shortcuts: `2026-11-20-the-roadmap-revised.md`, sections
  6, 8, 9 and 10. The rest of that draft is replaced by this page.
- The decisions: `docs/adr/0001` to `0011` and `../DECISIONS.md`.
