# A fresh look at the program (2026-12-22)

The owner asked for a review "with fresh eyes": where the project is,
the choices so far, the road ahead, and anything that does not seem
right against the documented vision and good development practice.
These are the agent's findings. Nothing here is decided. The fourth
drafts of 2026-11-20 are not signed off and are not changed yet.

1. **Build in today's engine, not beside it in a new repository.** The
   note of 2026-11-13 (`design/2026-11-13-how-todays-code-moves.md`,
   section 2) rejected changing today's code in place because "every
   central change needs in-between states that serve nobody [...]
   because blue runs ALN". That reason is wrong. Blue runs from its own
   branch and there is one cutover, so main never has to work with an
   old part, and a message can change on both sides at once. What the
   owner ratified on 2026-10-30 reads "Phase 2 changes the engine".
   Building anew was the agent's call, placed in section 7 of the
   roadmap draft. In place, each piece ends with a whole engine that
   plays ALN and passes the 27 end-to-end flows. The session's data is
   changed in about eight places in the backend, all in
   `sessionService`, `services/session/`, `transactionService` and
   `models/session.js`, so the record that only grows can go in under
   them. This is read from the code and not tried.
2. **The second game's design exists.** The drafts and the note on
   what is put off say its tap grammar "is not designed yet". Wrong:
   `docs/plans/2026-07-17-bill-capability-scoping.md` works from the
   owner's design document and names its eight verbs, taps of one to
   three objects, and a player's band that says who is acting.
   `docs/adr/0004` decides what is allowed by device only; the
   amendment adopted on 2026-07-17 needs the person acting too. Its
   verbs should be written on paper beside ALN's and the toy's when the
   form of a rule is designed, as one case among the 28.
3. **Nothing is sized.** The build grew by eight items on the agent's
   recommendation with no size given. Give every piece a rough size
   before the owner signs off.
4. **Too much text.** The proposal page is about 29,000 words. The
   last two checks mostly found faults in the documents. No engine code
   has changed since the end of October.
5. **Asks that were premature or already answered.** The web name is a
   setting plus a length check, so the first version does not need it.
   The new repository is not needed if point 1 holds. Real ALN sessions
   are on record: `aboutlastnight/reports/audit/sessions/` traces 29,
   with sales by account, and the Director Console keeps each session's
   inputs. The hardware scanners' way back can wait for the firmware.
6. **Main is out of date.** Pull request 35 and its two partners
   (ALNScanner 17, ALN-TokenData 8) are drafts since September, clean
   and green. Every new session starts from main and reads September's
   instructions. The roadmap draft does not say what becomes of them.
7. **Green.** A spare clone computer may already exist. Ask the owner
   whether it is green.

## The owner's answers

Word for word:

> Re: the road ahead: I'm ruling that we don't need to worry about
> those secrets for now. The target footprint is tiny, with the devices
> those passwords go to being in one specific location that is not
> connected to the internet.
>
> I agree with point 1 about new repo.
> The spare pi is the one we call green. It is not actually fully setup
> with linux and the repo yet.
>
> I need you to explain the sizing thing.

What follows:

- Point 1 is decided: the build changes today's engine in today's
  repositories. No new repository.
- The secrets need no action now. Do not raise them again as urgent.
  The agent's reading: the points where the roadmap already changes
  them stay as they are (when green is set up, and before the first
  outside person uses the system).
- The spare Pi is green. Linux and the repository are not on it yet.
- Sizing (point 3) waits for the owner, who asked what it means.
- Points 2, 4, 5 and 6 drew no answer.
