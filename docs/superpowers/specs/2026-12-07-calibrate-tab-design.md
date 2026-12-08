# Calibrate tab on the sampler page

**Why:** Vinay's thresholds work for Vinay. Anyone else who puts the shoes on should
stand 3 s, walk 10 s, and from then on have walk, run, jump and stomp judged against
their own walk.

**Goals:** a "Calibrate" tab next to the existing step page (same page, so the Bluetooth
link stays up); a 13 s guided run (3 s still, 10 s walking) that is visual but short;
the new numbers apply to the Steps tab the moment it ends.
**Non-goals:** saving per-person profiles; measuring a real run or jump.
**Anti-goal:** wild thresholds from a bad walk (too few steps) silently replacing good ones.

## Approaches
1. **Tab inside sampler/index.html (picked).** Shoes stay connected; reuses the step counter.
2. Separate calibrate.html: has to reconnect both shoes, loses the live counters.
3. Stretch the old Calibration panel: buried at the bottom of a long page.

## Design
- Two tabs under the header: **Steps** (everything that exists today) and **Calibrate**.
- Calibrate shows a Start button, a 13 s progress bar (grey 0-3 s "Stand still", colour
  3-13 s "Walk"), a big status line and a live gyro trace for both shoes over those 13 s,
  with step marks.
- Still phase: same rule as today (gyro < 60 °/s, |g-1| < 0.25), restarts if they move.
- Walk phase: 10 s by the clock (plus 0.6 s for late steps), not 10 steps.
- From the walking steps: per foot median swing peak, median landing g, and steps/min
  (from same-foot stride times). Needs at least 3 walking steps per foot, otherwise
  "Not enough steps, try again" and nothing changes.
- Ratios against Vinay's walk (95 steps/min, swings 420 L / 360 R °/s, landings 3.0 g),
  each kept between 0.6 and 1.5 (my call, so one odd walk can't produce wild numbers):
  - swing lines: learned from their swings, as the old calibration did
  - heelG = 1.3 × landing ratio (1.15-2.0)
  - runSwingL/R = Vinay's × that foot's swing ratio
  - runG, strideEndG, landG, jumpG, stompG = Vinay's × landing ratio
  - runSpm, runExitSpm, sureRunSpm = Vinay's × cadence ratio
- Results: a "You vs Vinay" table and a "Vinay → You" thresholds table, written into the
  Steps tab's threshold fields and applied at once. "Back to Vinay's values" undoes it.
- The old Calibrate button on the Steps tab opens the Calibrate tab.

Left to the builder: exact layout and colours, within the page's existing style.
