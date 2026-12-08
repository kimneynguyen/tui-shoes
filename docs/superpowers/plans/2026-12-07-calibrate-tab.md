# Calibrate tab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A Calibrate tab on sampler/index.html: stand 3 s, walk 10 s, then that wearer's thresholds apply.
**Architecture:** Everything stays in `sampler/index.html` (the page is one file with its script inline). The pure maths goes in one function, `calibrationFrom(steps, walkFrom, walkTo)`, so it can be checked from the console on a saved log.
**Tech Stack:** plain HTML/CSS/JS, Web Bluetooth, canvas.
**Spec:** `docs/superpowers/specs/2026-12-07-calibrate-tab-design.md`

## Global Constraints
- Vinay's walk: 95 steps/min, swings 420 L / 360 R °/s, landings 3.0 g.
- Ratios clamped to 0.6-1.5; heelG clamped 1.15-2.0.
- Fewer than 3 walking steps on either foot: change nothing, say "Not enough steps".
- Bluetooth link must survive switching tabs (tabs only show/hide, no navigation).

## Review Focus
- Moving during the 3 s still phase → countdown restarts, no walk phase starts.
- Only one shoe connected → "Connect both shoes first", nothing starts.
- Walking slowly (fewer than 3 steps on a foot) → nothing applied, message to try again.
- Pressing Start twice / switching tabs mid-run → run keeps going, no duplicate runs.
- "Back to Vinay's values" after calibrating → all scaled fields return to defaults.

---

### Task 1: Tabs
**Files:** Modify `sampler/index.html` (header, a new `<main id="calView" hidden>`, CSS).
- [ ] Add a `nav.tabs` with buttons `#tabSteps` / `#tabCal`; `showTab(name)` toggles `hidden` on the existing `<main>` (give it `id="stepsView"`) and `#calView`, and calls `scheduleDraw()`.
- [ ] Old `#calBtn` calls `showTab('cal')`.
- [ ] Check: clicking tabs swaps views with shoes still connected.

### Task 2: Guided 13 s run
**Interfaces:** Produces `calibrationFrom(steps, walkFrom, walkTo) -> {ok, why, feet:{L,R:{swing,land,spm,n}}, ratios:{swingL,swingR,land,cadence}, T:{...new threshold values}}`.
- [ ] Replace `startCal`/`calStill`/`finishCal` flow: phase `still` (3 s, restart on movement) → `walk` (10 s by sample time, finish at walkFrom+10600) → `done`.
- [ ] `calibrationFrom` uses walking steps (kind `walk`) in the window: median `peak`, median `hit`, spm = 120000 / median same-foot stride; ratios against Vinay's walk, clamped; scaled values per the spec.
- [ ] On ok: write values into the `f_*` fields and call `onThreshold()`; set swing lines from `learnedLine()`.
- [ ] Check in the console on `sampler/logs/one-walk.txt` samples.

### Task 3: Visual
- [ ] Progress bar (stand segment 3/13, walk 10/13), big status text, canvas of both shoes' gyro over the 13 s with step ticks, results tables "You vs Vinay" and "Vinay → You".
- [ ] "Back to Vinay's values" also resets the Calibrate view text.
- [ ] Check in the browser pane by feeding a saved walk through `stepApp.packet`.
