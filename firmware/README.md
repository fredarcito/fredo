# Fredo on macOS and ESP32-S3

The circular simulator runs the shared C++17 UI with LVGL 9.5 at 466 × 466 in RGB565.
SDL2 provides the macOS window and input. The board target is the Waveshare
ESP32-S3-Touch-AMOLED-1.75C.

## Run from the repository root

Install Xcode Command Line Tools, Node 22.21+ and CMake with Ninja
(`brew install cmake ninja`). The first build downloads and checks the hashes
of LVGL and SDL2 under `firmware/native/build/deps`.

```sh
npm ci
npm run native
```

### Floating pet on macOS

Run `npm run pet` from the repository root. Fredo starts near the bottom right
of the desktop at 140 × 140 points. Drag the face to move it. Double-click
to open apps, scroll through the grid and click an icon. Drag the eyes to move
an open view or click them to go back. Right-click for the mailbox (when
available) or to quit.

The floating target renders a 404-point surface at 2× (808 × 808 XRGB8888).
It generates larger glyphs and 96-pixel icon masks from the same sources.
The ESP32-S3 and circular simulator keep their 466 × 466 RGB565 screen,
48-pixel masks and original fonts. Both profiles compile the same views,
layout, animation and hit testing code. Only the floating host caches the
background of an expanded card.

Right-click and open **Configuración → Personaje** to change resting size (80, 100, 140
or 180 points) and opacity (20–100% in 10% steps). macOS remembers both
settings. Cards and the app grid always open at full opacity and their normal
size. Run `npm run native -- --test-pet-placement` in a macOS desktop session
to check scaling, menu actions, saved preferences and screen bounds using a
temporary preferences suite.

For MCP, use one native window at a time and keep `npm run hub` running in
another terminal. Both modes use the same robot, views and animation code.
AppKit handles the transparent panel and sends pointer input to the shared UI.
Only the floating window allocates the extra coverage plane. Run
`npm run native -- --test-pet` for the headless interaction and layout checks.

Performance: the tests also run the longest texts and the fullest lists (`testHeavy` in
`native/main.cpp`) and fail if one makes a frame wait. `FREDO_TIMES=1` prints each time; a
new screen or message goes there too. The board is some 50 times slower than an Apple silicon
Mac: over 0.5 ms here may show there. On its log, `slow:` says what held the drawing back.

### Ask the desktop pet

Start the local hub with `npm run hub`. In the floating pet, right-click and
choose **Configuración → Quién contesta**. The hub probes Claude Code, Codex and
Hermes through their own commands. With one ready and no saved choice it uses
that one. With more, choose first. The Mac app adds others, each with its model
and a name; the board chooses in the same place. The hub keeps
the list and the choice in `$FREDO_HOME/agent.json` (default `~/.fredo/agent.json`).
Use **Actualizar** after signing in, then reopen the menu. The chosen one never
silently fails over to another.

Click the idle face or choose **Preguntarle a Fredo**, type a question and press
Return. Escape closes the input. Click the eyes to return. A pending notification
takes priority on a face click. Double-click still opens apps. For a one-command
demo with the hub running and no pet open, use
`npm run native -- --question "¿Cómo está el clima en Cúcuta?"`.

Claude Code and Hermes go on with the same conversation for two hours; each
question to Codex starts from nothing, in an empty temporary directory.
Questions use the selected provider's allowance. The hub sends current
weather lookups to Open-Meteo using the city and country identified by the agent.
General answers are short text cards.
The local-only HTTP endpoint returns a shared Fredo view. The input field is
native to macOS. Connecting a physical device's input remains separate work.

### Circular simulator

Swipe up from the face to open the menu. Drag or scroll vertically and click
an icon. Swipe sideways to switch apps. Swipe down in an app to return to the
menu, then tap Fredo on the left edge to go home.

| Keys | Action |
| --- | --- |
| Up | Open menu from face |
| Arrows, Return | Navigate menu and select |
| Left, Right | Switch apps |
| G | Open the component gallery |
| Escape | Go back |
| Space, S | Cycle expressions or fall asleep on the face screen |
| R | Play all 20 expressions with their full timings, ending in sleep. Tap to wake. |
| D | Replay the 8.5-second motion demo and show statistics. A click or another navigation key stops playback. |
| F, Q | Toggle Mac render statistics or quit |

Run `npm run native -- --demo` to start with the demo. The terminal prints
intervals between SDL presents after a 350 ms warm-up. These include host
scheduling and vsync, and do not predict ESP32 panel timing.

## WebAssembly (the virtual robot)

`firmware/web` compiles the same `fredo_ui` to WebAssembly for the virtual robot
(`packages/virtual`). After changing the UI, install Emscripten
(`brew install emscripten`) and run `sh firmware/web/build.sh`; it writes
`packages/virtual/src/wasm/`, which is committed. Then `npm run virtual`.

## Native component gallery

For live MCP views, run `npm run hub` and `npm run native` in separate
terminals. Reuse either process if already running. The macOS host connects
to `ws://127.0.0.1:7777/ws` and reconnects automatically. Look for
`Fredo native LVGL` at `http://127.0.0.1:7777/robots`. Use `fredo_view` to
replace the current view in the same window. The native adapter supports
view content, clear and face expressions. It does not implement the mailbox,
saved modules, view mood or progress metadata. Headless tests stay offline.
Set `FREDO_CAPTURE_VIEW` to an absolute file stem to capture the first incoming
view as a PPM from the simulator framebuffer.

From the repository root, run either command:

```sh
npm run native -- --gallery
npm run native -- --view "$PWD/firmware/native/gallery/06-ajustes.json"
```

Use Left and Right or swipe horizontally away from controls to browse the 18
examples. Press Escape to go back. Tap controls and drag the brightness slider.
The examples use local data and reset when reloaded. The desktop build embeds
the gallery fixtures. The second command reads a single file at startup.

The shared C++ renderer takes a JSON object with a root key and an elements map.
Keep a `fredo::View view` alive while displayed. Call
`if (view.load(json, lv_tick_get())) ui.showView(view);` and register
`view.onChange` to receive the key, index, numeric value and context.
Enable `LV_USE_QRCODE` in the LVGL configuration. The renderer limits input
to 8192 bytes and 32 elements. Validate untrusted views against the application
schema upstream. Network delivery, persistence and hardware actions belong to
the host. The extended component types are currently native only.

## Develop once

Edit the character, gestures, transitions and app rendering in
`components/fredo_ui`. Keep SDL and desktop input translation in `native/main.cpp`.
The asset generator reads the face specs, motion, app icons, palettes and
Lucide shapes at build time. Node and SVG processing stay on the build machine.
Do not edit generated files in the build tree. The lighting generator bakes
a signed distance field from the head outline and, for the round screen, the
flat zones around it (57,122 bytes of constant data). The renderer samples them directly without a blur pass
or a second canvas.

- `npm run test:native` drives LVGL with a simulated clock and an in-memory display.
  It checks navigation, expressions, wake-up and partial updates. Timings exclude
  vsync and physical panel transfer.
- After the first native build, run `npm run check:s3` with the Espressif
  Xtensa ESP32-S3 compiler on PATH (or under `native/build/deps/xtensa-esp-elf/bin`).
  This builds static libraries for the chip with exceptions and RTTI disabled.
  It does not link a bootable firmware image or test the ESP-IDF integration.

## Run on the board

`firmware/board` is the ESP-IDF project for the ESP32-S3-Touch-AMOLED-1.75C.
Waveshare's BSP brings up the panel, touch and LVGL; `main.cpp` hosts the same
`fredo_ui`, forwards touch and saves the appearance settings in NVS. Install
ESP-IDF 6.0.3 once (several GB):

```sh
git clone -b v6.0.3 --depth 1 --recursive --shallow-submodules https://github.com/espressif/esp-idf.git ~/esp/esp-idf-v6.0.3
~/esp/esp-idf-v6.0.3/install.sh esp32s3
```

Connect the board with a USB data cable and run `npm run board`: it builds,
flashes and shows the log (Ctrl+] quits). `npm run board -- --build` only
compiles. `npm run board -- --bench` flashes a build that walks through the UI
by itself and logs frames per second. Set `FREDO_PORT` if there are several
boards. If the Mac does not see the board, connect it while holding BOOT.

Measured on 23 December 2026 with `--bench`, which walks through the menu, the apps
and every expression by itself: all run at 59 frames/s, the panel's own rate, with one
late frame in the whole walk. Each takes 7 to 14 ms to paint, of the 17 there are.
The menu and the apps ran at 22 to 40 before. The menu's icons are painted once and then
copied (`Raster::sprite`): painted on every frame, scrolling fell to 31 (26 December 2026). At rest, while nothing moves, the UI
asks for 30 on purpose. 70 KB of internal RAM and 5.7 MB of PSRAM stay free with the
Wi-Fi on and the hub connected; 55 KB once Fredo has made a sound and opened an app.

### The two buttons

- **The big one, to talk.** Fredo listens while it is held (up to a minute) and thinks
  once it is let go; the answer appears on his screen. `microphone.cpp` sends what one
  microphone hears to the hub, as Opus packets of 60 ms, over the same encrypted link. The hub's
  computer turns it into text and asks the person's agent. The microphones are off the
  rest of the time, and the log only says how long and how loud it was. Until the answer
  comes a light goes round the rim, with what he heard or what the agent does, the time
  after 10 s and, after 30, a tap to cancel (`Robot::drawWorking`). If the person wants, he
  reads the answer aloud (`aloud` in `speaker.cpp`); a button on the screen pauses him and goes on, and either button of the board, or leaving the answer, silences him. The whole answer comes much faster than he says it and waits in PSRAM.
- **The small one (BOOT), like a phone's.** A press turns the screen off at once, and another one
  turns it back on; while he speaks, it only silences him. Held for two seconds, he falls asleep, the
  screen goes off and the chip goes into deep sleep; pressing it again starts him from
  the beginning. It is not a complete power cut: that button is wired to the ESP32, which
  has to stay barely awake to notice it. While he is off, the board is not on USB either.

The big button also belongs to the power chip. Fredo only lets it cut the power after ten
seconds, for when he hangs, and never while someone talks (`buttons.cpp`).

With no power left (a battery just fitted), the ESP32 is off and cannot see the small
button: hold the big one, or plug the cable in.

### The battery

The power chip (AXP2101) charges it by itself while the cable is in. `power.cpp` keeps it
right for the small ones that fit (500 mAh): 300 mA, up to 4.1 V, about two hours for a whole one,
and 200 mA while the power chip is too warm. A battery under 300 mAh needs less. The chip forgets this
only when it is left without any power, so Fredo sets it each time he starts.
The chip counts its percent up to 4.2 V, so what it calls 92 is full here: Fredo shows it as 100 (`ofFull`).

Nobody uses him: the screen fades out after 30 seconds on the battery and 5 minutes on the
cable (Configuración, Pantalla), and the chip naps between looks at the buttons and the Wi-Fi. Either
button wakes him, and so does a question from an agent; a card does not. Asleep he
stays on the Wi-Fi and, if the computer is gone, keeps looking for it: every 2 seconds at first
and up to every 32, or every 2 minutes on the battery (without Wi-Fi, he looks for a network up to
every 5). A computer that sleeps wakes up for some seconds every few minutes, all night: on the
battery, only one that stays for 2 minutes makes him look often again. He only turns
himself off with the battery at 2 % for a minute. Two traps, both seen on the board:

- Light sleep leaves its timer armed, and it would turn him on again seconds after turning
  him off. `buttons::sleep` disables every wake-up source first.
- The panel driver's own sleep loses the panel's memory. `screen::nap` only sends the plain
  sleep command, and `screen::on` blackens the panel before showing it.

On the battery, agents at work do not keep the screen on: they may go on for hours, and the screen
is what drains it. Only what the person asked by voice does, for two minutes at most, and its answer
turns the screen on (`Robot::expecting`).

A sound channel that runs keeps the processor from napping, and the board's library leaves both
running. The first night this was measured, with the screen off, he lasted under 5 hours from 60 %.
`channels.cpp` stops them when nobody uses them.

`diary.cpp` notes each change of the battery's level, and every ten minutes without the cable: how
long the screen was on, how long the processor slept, and the voltage. It tells the computer when it
is there (up to 200 notes meanwhile). The voltage is there because the chip's percent is not even
with this battery: on 2026-12-28 it fell 1 point in 30 minutes at 80 and 1 in 100 seconds at 45, both
with the screen off. They go to `~/.fredo/battery.jsonl`, and
`npm run battery` tells how long it lasts with the screen on and off.

Every 10 seconds the log says how warm the processor and the power chip are.

### The reminders

The hub sends the next ones (`reminders`, about 4 KB of them) and the board keeps them in its
settings, so it rings on time without the computer or the Wi-Fi (`Robot::alarms`). What the person
answers meanwhile is kept too, and told again until the hub's list agrees. He needs the time of day,
which comes from the internet once he is on: just turned on without Wi-Fi, he may not know it, and
then only the hub makes him ring. Turned off with the small button, he does not ring.

### The disk, the meetings and the apps

The last 19.9 MB of the flash are one LittleFS disk (`storage` in `partitions.csv`), shared by
everything. `recorder.cpp` mounts it and is the only one that writes there: meetings, and
`apps.json` with the menu's apps. A meeting is Opus at 16 kbps, 60 ms per packet, each after
its length in two bytes, synced every 5 seconds, so a power cut loses only the last ones. Next
to it, `.txt` has a line every 5 minutes: seconds, battery percent and whether it was plugged in.

`give()` offers each one to the hub (`recording` and `piece` in `packages/protocol`), goes on
from the byte the hub says, and deletes it only after `kept`. Measured on the home network:
63 KB in half a second.

`apps.cpp` brings the public data that `fredo_ui/live.cpp` asks for, over HTTPS. Bitcoin takes
2 s and the weather 6 to 13 s. Recording and asking at once leaves 29 KB of internal RAM.

### The gestures

Swiping down on the face opens the panel: battery, sound, sleep, brightness and volume.
In an app, a swipe along the bottom rim goes to the next one, and up from the rim lifts the
app: a picture of it (`Ui::takePicture`, in PSRAM) shrinks under the finger and flies into its icon.
Anywhere else, a sideways swipe only moves what the app shows.

### The maze

A game only the board has: lean it and the ball rolls to Fredo. `maze.cpp` has the mazes, the
ball and the painting; `motion.cpp` reads the motion sensor (QMI8658), which is on only while a
game is played. The ball follows real gravity, as on a tray: there is nothing to calibrate. The level and the best times
stay in the board. The drawing is `design/fredo-laberinto.html`.

### The hot potato

Also only on the board: Fredo goes from hand to hand and blows up at a random moment, between 15
and 45 seconds. `potato.cpp` has the fuse, the colors and the burst; the face is the usual one.
Kept still for 3 seconds, or shaken, the fuse burns faster, and the ticking tells. During a round
touches do nothing, whatever the computer sends waits for the end, and a press of the small button
leaves. The drawing is `design/fredo-papa.png`.

### ORBIT

An arcade game, also only on the board: a ship goes around a planet, changes between two orbits to
dodge meteors, and picks up crystals for its energy. The drawing is `design/fredo-orbit.png`.

- **Leaning** changes the orbit: lower the ship's side of the screen and it falls outwards, raise it
  and it goes in. How the board is held is learned during the "3, 2, 1", also after a pause. Under
  about 4 degrees nothing happens, and level it stays where it is. Only a lean that is moving counts
  (`Tilt::gesture`): the ship turns, so one that is held would soon mean the opposite. Its numbers
  come from a simulated clumsy hand, in `testOrbit`.
- **A tap** is a boost: 0.9 s, faster and through the meteors, for 20 of the 100 of energy.
- **Control: tocar**, on the first page, is the mode without the sensor: a tap changes the orbit and
  one on the planet boosts. Without readings from the sensor the game works this way by itself.
- A lap gives 50 points, a crystal 10, a meteor left behind 5 and one broken with the boost 10.
  Each lap goes faster, with meteors closer together and energy going down sooner.
- A tap on the score or the small button pauses. A question or an alarm covers the game, which
  counts down again when it comes back.

`orbit.cpp` has the rules (`Orbit`, in steps of 1/120 s whatever the frames take) and the sensor's
filter (`Tilt`); `orbit_paint.cpp` the painting, with the planet and its glow painted once;
`motion.cpp` reads the sensor and `main.cpp` keeps the record (NVS, `orbit`). It allocates no memory of its own.

Try it on the computer with `npm run demo:orbit`: the arrows lean the board and a click is a tap.
To install it, connect the board by USB and run `npm run board`: it builds and writes the whole
firmware, and keeps the settings. `sh firmware/board/run.sh --build` only builds.

`npm run test:native` checks the collisions, points, energy, boost, both controls (with a made-up
sensor), pauses, the record's notice, and that 200 games can be dodged. Only the board can tell the
frames per second (its log says them every 10 s), which way the real sensor leans, how it feels in
the hand, and that the record survives turning it off.

### How a frame is painted

The round UI has no canvas. A dry run of `Ui::paint` first works out what changed and
whatever is computed once per frame; then the same code fills the screen in pieces.
The simulator and the browser let LVGL ask for them. On the board,
`main/screen.cpp` does it without LVGL:

- Both cores take strips of 16 rows, from top to bottom, one each at a time.
- A fingerprint of every tile of 16 x 16 pixels tells what the panel already has. Only
  the columns that differ travel: the bus needs 22 ms for a whole screen, and its
  40 MHz cannot go up (the panel takes 50 at most and the chip's next step is 80).
- The panel says when each scan starts (LCD_TE, on GPIO 13). Every strip leaves right
  behind it, so no frame shows half old and half new.
- The panel's brightness dims the resting face: the pixels stay the same.
- The background of an app fades in on every other frame, all of it at once: strips
  that take turns look like a blind.

To keep it fast when changing `fredo_ui`:

- Code runs from the PSRAM, through a cache that both cores share. What paints most of
  the pixels is marked `FREDO_HOT` and lives in the internal RAM. There is little:
  large tables go to the PSRAM with `FREDO_LARGE`.
- While painting, no `static` inside a function may need code to start, and no
  `snprintf` (`write.hpp` replaces it): each use takes a lock. `test:native` checks the
  first.
- What does not depend on the strip belongs to the dry run, and what a strip does not
  show should leave early (`Raster::covers`).
- Blend each pixel once and fill in runs. A line or an arc (`Raster::line`, `arc`) is not
  drawn dot by dot: between its ends only the distance to it matters.

Fredo's sounds are generated by `fredo_ui/voice.cpp`, with no recordings: they are
those of his film, a hum and bells in a small room (`design/fredo-sonidos.html` has the ones from before). `Ui::onSound` says when; on the
board `main/speaker.cpp` plays them. Settings has a
switch and a volume there. The desktop hosts are still silent.

On the board, Settings > Character picks the resting color among the emotions'
tones (`palettes.json`) and eyes-only mode. Emotions with their own color keep it.

`main/network.cpp` joins the Wi-Fi and sets the clock from `pool.ntp.org`, with
`78/esp-wifi-connect` (the component XiaoZhi uses). Settings > Connection > Wi-Fi shows a QR
code for Fredo's own network, closed with a new WPA2 key each time; its page, at
192.168.4.1, asks for the home network. It opens by itself the first time only.
The board gets the time zone from the computer it is paired with, and `run.sh` signs its program with the key in `~/.fredo-keys` (it makes one if there is none): a board only takes updates signed with the same key.

`main/hub.cpp` links the board to the hub, with the same messages as the other
hosts. Start `fredo` on the computer, open Settings > Connection > Computer on
the board and type there what it shows: `fredo pair abcde-fgh23`. That happens
once: the hub hands over a random key, and from then on the board finds the
computer by itself (mDNS, `_fredo._tcp`) and reconnects. The connection is
WebSocket over TLS with that shared key (ECDHE-PSK), so it is encrypted and only
paired boards get in. On a Mac, the terminal's app needs the Local Network
permission. The microphones, sensors and OTA are also pending.

Away from home (EXPERIMENTAL), after two searches without finding the computer, the
board goes to the relay the hub told it about (`main/away.cpp`, `packages/relay`): the
same TLS connection, inside a WebSocket to a server that cannot read it.

The shared menu includes Calendar, Clock, Timer, Settings and Pomodoro. The board
has one more: the code of its own Wi-Fi, which visitors scan to join. The password
stays on the board; the hub never gets it.
Saved modules appear before them. Clock and Calendar use the host's local time.
Both desktop hosts remember opacity
and eyes-only mode independently. Countdown state lasts for the process lifetime.
See [firmware reuse](../docs/firmware-reuse.md).

## Body motion

Generate the constant C++ tables from the same millisecond poses as the web demo.
Run from the project root with Node 22.21 or newer and a C++17 compiler.

```sh
node firmware/motion/generate.mjs > /tmp/moves.hpp
clang++ -std=c++17 -Ifirmware/motion -I/tmp firmware/motion/test.cpp -o /tmp/fredo-motion-test
/tmp/fredo-motion-test
```

Pass monotonic elapsed milliseconds to `fredo::sample(fredo::happy, elapsed)`.
Apply x/y in 404-unit design coordinates and rotation in degrees around (202,190).
Use scale_x() and scale_y() for the elastic deformation. On interruption, save
the displayed pose once and pass it as the third argument for the next clip.
