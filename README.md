# TUI shoes

What if the way you moved made the music? 

## Wizard of Oz soundboard (no sensors needed)

The wizard carries a laptop, follows the wearer, and plays the shoes' sounds from the laptop by pressing keys. Nothing to upload to the boards. There are two versions to compare:

- **Version A (main)**, `wizard/index.html`: every movement has its own sound.
- **Version B (flexible)**, `wizard/flex.html`: Walk and Run taps set the background volume, and Spin cycles through the colors the wearer has scanned. It tests whether people like more flexibility in the shoes.

Each page links to the other at the top.

1. Open `wizard/index.html` in Chrome (double-click it), or run `python3 -m http.server` in this folder and go to `http://localhost:8000/wizard/`.
2. Drag your own audio files (MP3, WAV, M4A...) onto each button to give it a sound. Empty buttons have a dashed border and say "Empty: drop a sound file here". Pressing an empty one just logs "(no sound yet)". To try things before you have files, use **Setup > Fill empty slots with test sounds**.
3. Click **Start sound**, then **Start session** and clap on camera (it beeps and flashes white at time zero).
4. Follow the wearer and press keys:

| Key | What the wearer does | Version A | Version B |
|---|---|---|---|
| `W` | walk | Walk sound (loops) | tap on every step: world volume follows tap speed |
| `R` | run | Run sound (loops) | same as `W`; fast taps = loud |
| `S` | stand still | pauses all sound until the next movement | same |
| `Space` | spin | Spin sound | Spin sound, then the next color in the library |
| `K` | karate kick | Karate kick sound | same |
| `G` | giant step | Giant step sound | same |
| `D` | dancer's pose | Dancer's pose sound | same |
| `J` | skipping | Skipping sound | same |
| `1` `2` `3` | toe touches Red, Blue, Yellow | the world loop switches to that color's sound | the color joins the library (max 3, oldest out) and starts playing |
| `L` | | world loop on/off | same |
| `Esc` | | STOP ALL | same |

Only one movement sound plays at a time: a new one cuts the last. The world loop plays underneath, at 25% in Version A (in Version B, 25% when nobody is tapping), and dips while a one-shot movement sound plays. Before any color is scanned it plays the **Default world sound** (drop a file on that slot).

Both versions share the same sounds, names and keys, so a file you drop in one shows up in the other. Each version keeps its own session log, which you export with **Export CSV**. The **Setup** tab renames, adds or removes movements and colors, changes keys, sets volumes and Loop, and exports the whole setup (sound files included) as one .json file.

![Version A](docs/wizard-a.png)
![Version B](docs/wizard-b.png)

## Pictures

**Testing User Interfaces** Both shoes are connected via bluetooth, feeding live data to user interfaces that were custom built for each phase of testing. First attempt at testing as many possible movements with the components inherited from the previous "Music Shoes" lab - Gyro, Xiao, and FSR. 

**Testing all movements with UI dashboard aid**

<img width="998" height="796" alt="Screenshot 2026-11-24 at 11 24 13 AM" src="https://github.com/user-attachments/assets/ff8e45c4-02b5-4f13-a252-b0623c2126fa" />

<img width="1000" height="797" alt="Screenshot 2026-11-24 at 11 23 08 AM" src="https://github.com/user-attachments/assets/ff811eb5-f844-46c7-8bf2-fe61adf3febc" />


**Tinkercad wiring** for one shoe's breadboard: the XIAO (left), the gyro (right, bottom half), and the FSR with its 220 ohm resistor (top right).

![Tinkercad breadboard wiring](docs/tinkercad-circuit.png)

**The real left-shoe build** the XIAO ESP32-C6 (small black board) and the MPU-6050 gyro (purple board, red light) on the breadboard.

<img width="1023" height="765" alt="Screenshot 2026-11-24 at 11 25 48 AM" src="https://github.com/user-attachments/assets/bb7f6a92-116d-413a-b737-8733700bb460" />


## What's in this folder

| Folder | What it is | Goes on |
|---|---|---|
| `xiao_foot/` | Reads the gyro and laser on the shoe and sends them to the laptop by Bluetooth (the current shoe code) | Each XIAO |
| `xiao_radio/` | Older relay: passes a Minima's numbers on by Bluetooth | Each XIAO ESP32-C6 |
| `sampler/` | The movement detection app (`index.html`), plus `tilt.html` to check how each board sits | The laptop (open in Chrome) |
| `tinkercad/` | The Tinkercad practice model | Tinkercad (two Unos) |
| `gyro/` | Reads input on four axis of the gyro (axis, tilt, spin, airtime) | Each MPU-6050 gyro |

Before you upload `xiao_foot`, set `FOOT` and `PLAYER` at the top of `xiao_foot/config.h` (see "Two pairs of shoes" below).

## Two pairs of shoes

There are two pairs, so two people can play at once. Every shoe runs the same `xiao_foot` code; only two lines in `xiao_foot/config.h` change:

| Shoe | `FOOT` | `PLAYER` | Shows up in Bluetooth as | Board |
|---|---|---|---|---|
| First pair, left | `'L'` | `1` | `MusicShoe-L` | XIAO ESP32-C6 |
| First pair, right | `'R'` | `1` | `MusicShoe-R` | XIAO ESP32-C6 |
| Second pair (clip-ons), left | `'L'` | `2` | `MusicShoe-L2` | XIAO ESP32-C6 |
| Second pair (clip-ons), right | `'R'` | `2` | `MusicShoe-R2` | XIAO ESP32-C3 |

The file in the repo is set to the first pair's left shoe (`'L'`, `1`). Pick the matching board in Arduino (**XIAO_ESP32C6** or **XIAO_ESP32C3**). Uploading for a C6 to a C3 fails with "This chip is ESP32-C3, not ESP32-C6".

**The L2 board sits turned.** On the second pair's left clip-on, the gyro board is mounted a quarter turn from the others, so lifting the toes showed up as roll instead of pitch (toes up read roll −20° instead of pitch +20°). `xiao_foot/config.h` fixes this with `FORWARD_TURN`, which turns the toe direction about the board's up axis. It is `-90` only when `PLAYER 2` and `FOOT 'L'`, and `0` for every other shoe, so the first pair and R2 are unchanged. If a board is ever moved in its clip, check it on `tilt.html` (below) and change `FORWARD_TURN` (0, -90, 90 or 180).

Power each shoe on while it sits flat: "flat" is saved at power-on (or with key `c` in the Serial Monitor).

## Checking how a board sits: tilt.html

Open `http://localhost:8000/tilt.html` (or **Tilt check** in the sampler's header). Connect both shoes, stand flat, press **Zero**, then run the quick tests (toes up, toes down, tip outside, tip inside). Each shoe gets OK, or "roll moved instead" with the `FORWARD_TURN` that would fix it. The **Preview turn** menu shows what a shoe would read after that change, without uploading.

## Calibrating a wearer or a placement: profiles

The sampler's defaults come from Vinay's walks. Because a different person, or the same person with the clip placed differently, moves differently, the **Calibrate** tab records a profile per try:

1. Type a profile name and the shoe placement, press **Start recording**.
2. Stand still 3 s, then walk at a normal pace for 10 s.
3. The page measures each foot's swing, landing and pace, scales the walk, run, jump and stomp thresholds from them, and applies them right away. The log is saved automatically (named after the profile); **Save log** saves it again later.
4. Below the thresholds, the same live views as the Steps tab show every action with the new numbers, and **Test every action** counts walk, run, side step, spin, stomp, jump, dancer's pose and feet to sky for this profile.

**Default (Vinay)** never changes. Profiles are kept in the browser (switch, rename or delete them at the bottom of the tab; **All profiles** compares them). Side step, spin, dancer's pose and feet to sky keep the default thresholds; run, jump and stomp are estimated from the walk.

## Dancer's pose and feet to sky: phases and music level

Both poses have three phases and a 0–100% level shown on the page. Dancer's pose plays `09-dancer` and feet to sky plays `sky_chord-glide_Am-F-C-G-C_twinkles` (both in `sampler/TUI-Sounds-main-sounds/2_player-piano/`), each once when the move is detected, unchanged by the phases or level; an empty sound slot is silent unless "Beep when a slot has no file" is ticked (then it plays a rising tone). Angles are from each shoe's resting angle. Pitch only starts a pose, because it stops at ±90°; flip (0 flat, 180 sole up) carries it to the end.

| | Feet to sky | Dancer's pose |
|---|---|---|
| Starts (phase 1) | one foot pitch ≥ +30° for 0.4 s, other foot flat | one foot pitch ≤ −45° for 0.3 s, other foot flat and still |
| Phase 2 | leading foot flip ≥ 60° | raised foot flip ≥ 90° |
| Phase 3 | both feet flip ≥ 150°, held 0.8 s | raised foot flip ≥ 150°, held 0.5 s |
| Level | half from each foot, flip 30° → 150° | raised foot flip 45° → 150° |

Every number is in the sampler's **Thresholds** section, including a pitch sign per shoe. These are first guesses; saved logs in `sampler/logs/` can be dropped on the page to replay them.

## Parts (for both shoes)

| Part | How many |
|---|---|
| Mini Breadboard | 4 |
| XIAO ESP32-C6 | 4 |
| GY-521 MPU-6050 gyro| 4 |
| Tof VL5 Time of Flight | 4 |
| Jumper wires | a bunch |
| USB power bank + USB-C cable | 2 |

No soldering. Everything pushes into the breadboard.

## Wiring (same on both shoes)

**Pressure sensor (FSR), in the sole, under the ball of the foot**
- One leg to the XIAO 3V3 pin. Never 5V.
- Other leg to D0.
- 10k resistor from D0 to GND.

**Gyro (MPU-6050), on the breadboard**
- VCC to 3V3
- GND to GND
- SDA to D4
- SCL to D5

**Power:** power bank → Minima's USB-C port. That powers everything.


## Connecting to the sounding board app

1. Open the sounding board app (see below). Press **Start music**. Move the sliders. It works with no shoes!
2. Plug in one Minima. Upload. Open Serial Monitor (115200). You should see numbers like `L,1830,2.41,-0.87,12`. Press the FSR: the 2nd number goes up.
3. In the music app, click **USB test** and pick the Minima. The bars move when you press.
4. Add the XIAO. In the app, click **Connect Left shoe** and pick `MusicShoe-L`.
5. Build the right shoe the same way with `R`.
6. Put them on. Stand flat, click **Set: standing flat**. Lift your foot, click **Set: foot lifted**. Play!

## Opening the sounding board app

Bluetooth only works if you open it this way:
```
cd sampler
python3 -m http.server 8000
```
Then go to `http://localhost:8000` in Chrome.

Sound is on from your first click on the page (the **Sound on** button turns it off). A background song starts with it, and the **Background song** menu picks which one: **Original**, the five loops in `sampler/TUI-Sounds-main-sounds/1_song-layers/`, or **New**, the four loops in `sampler/new-sounds/1_loops/` (drums, bass, vocals melody, chords). Either way one more layer fades in every 8 seconds until the full song plays. Switching fades the playing song out and builds the other one up from its first layer. The **Background music** slider turns only the song down; all the way left is **Off**, which stops it so only the movement sounds play. Side stepping plays guitar hits from `sampler/TUI-Sounds-main-sounds/3_player-guitar/`: each side step, left or right, plays the next one (`jump_hit-1-G`, `jump_hit-2-C`, `jump_hit-2-G`, `jump_hit-3-F`, then back to the first), and any other movement stops them. Each stomp plays a drum from `sampler/new-sounds/2_drums/`, going down the list and back up (hi-hat, kick, snare, kick, hi-hat …); standing still between stomps keeps the place, any other movement starts it over.


## If something goes wrong

- coming...
