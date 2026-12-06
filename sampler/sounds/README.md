# Movement sounds

Put one audio file per movement in this folder. The app loads them when the page opens
(it has to be opened from `python3 -m http.server`, not by double-clicking the file).
Any of `.mp3`, `.wav`, `.ogg`, `.m4a` works. Leave a movement out to keep its slot empty.

| File name | Movement |
|---|---|
| `01-still` | Standing still |
| `02-walk` | Walking (slow or fast, from the gap between landings) |
| `03-run` | Running |
| `04-spin` | Spin (slow, medium, or fast) |
| `05-side` | Side step (and the faster version) |
| `06-stomp` | Stomp (speed from the gap between stomps) |
| `07-jump` | Jump with both feet |
| `08-hop` | One-foot jump |
| `09-dancer` | Dancer's pose |
| `10-djump` | Dancer's pose jump |
| `11-dspin` | Dancer's pose hop-spin |
| `12-sky` | Feet to sky (the stage shows on the page) |
| `13-tap` | Foot tap with another player |

Example: `07-jump.wav`. You can also drag files onto the slots in the app instead.
