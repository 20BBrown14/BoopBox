# BoopBox — Wiring

Bench checklist for building or rewiring a box: Feather ESP32-S3 + MAX98357A amp,
PN532 NFC, three touch pads, a NeoPixel Ring 12 and a LiPo. Battery build.

**Which source wins:**
- **GPIO numbers:** the `substitutions:` in `firmware/BoopBox_v0.4.1.yaml`. If
  anything disagrees with them, they win; fix the others.
- **Drawing:** the KiCad schematic in `hardware/boopbox-proto/`.
- **This doc:** the hands-on checklist, plus the gotchas.

Why things are wired this way (the I2S move, BAT instead of USB, touch tuning) is in
[hardware_notes.md](hardware_notes.md).

## Power rails

| Rail | Comes from | Feeds | Notes |
|---|---|---|---|
| BAT (3.7–4.2V) | LiPo on the JST jack (Adafruit 2011, 2 Ah) | Q1 source (the switched rail), Feather BAT | The battery node itself. Live on battery and on USB. |
| SW_BAT | BAT through Q1 (AO3401A) | Amp VIN, ring VCC | Off when the ESP32 is off (slider/EN low) or GPIO10 is low. See [Switched rail](#switched-rail-sw_bat). |
| 3V (3.3V) | Feather regulator, 500 mA peak | PN532 VCC | Also powers the ESP32-S3 itself, so the budget is shared. |
| USB (5V) | USB-C | Nothing | Dead on battery. Don't hang loads on it. |
| GND | Common | Everything | One common ground rail. |

- Keep a battery connected, even on USB. With no cell, BAT is only fed by the
  charger, so the amp and ring have no proper supply. (Inferred from Adafruit's
  description of BAT. Not tested on the bench.)
- On USB, loads on BAT draw through the battery, and the charger tops it up.
  Loud playback slows charging.

## Amp (MAX98357A)

| Feather | MAX98357A | Signal | Firmware |
|---|---|---|---|
| RX / GPIO38 | BCLK | I2S bit clock | `i2s_bclk_pin` |
| TX / GPIO39 | LRC | I2S word select | `i2s_lrclk_pin` |
| MI / GPIO37 | DIN | I2S data | `i2s_dout_pin` |
| BAT | VIN | Power | |
| GND | GND | Ground | |
| GND | GAIN | Gain = 12 dB | Floating (9 dB) was too quiet. |
| — | SD | Floating = (L+R)/2 mono | GPIO12 is reserved for mute later. |

| Part | Connection | Notes |
|---|---|---|
| C1, 1000µF 10V electrolytic | + to amp VIN, − to amp GND | Right at the amp pins. Mind the polarity. |
| Speaker 4Ω 3W (+) | Amp SPK+ (`+` screw terminal) | |
| Speaker 4Ω 3W (−) | Amp SPK− (`−` screw terminal) | |

## NFC (PN532)

| Feather | PN532 | Firmware |
|---|---|---|
| 3V | VCC | |
| GND | GND | |
| SDA / GPIO3 | SDA | `i2c_sda_pin` |
| SCL / GPIO4 | SCL | `i2c_scl_pin` |

- Set the PN532's DIP switch to **I2C** before powering up.
- The Feather has its own pull-ups on SDA/SCL. They're powered from GPIO7, which the
  firmware drives high at boot. The PN532 board's pull-ups in parallel are fine.

## Touch pads

| Pad | Feather | Firmware |
|---|---|---|
| Vol + | D5 / GPIO5 | `touch_vol_up_pin` |
| Vol − | D6 / GPIO6 | `touch_vol_down_pin` |
| Play/Pause | A4 / GPIO14 | `touch_play_pin` |

- No series resistors in the current build.
- Route the pad leads away from the amp, its I2S lines and the speaker wiring.
  Re-tune with [touch_tuning.md](touch_tuning.md) after any pad or wiring change.

## LED ring (NeoPixel Ring 12)

| Feather / rail | Ring | Notes |
|---|---|---|
| BAT | VCC | Not USB. |
| GND | GND | |
| A0 / GPIO18 | DIN | Through a 330–470Ω series resistor. `led_ring_pin` |
| — | DOUT | Unused (only chains a second ring). |

| Part | Connection | Notes |
|---|---|---|
| C2, 1000µF 10V electrolytic | + to ring VCC, − to ring GND | Right at the ring. |

- No level shifter is needed while VCC is on BAT. It's only needed if the ring moves to 5V.

## Pins: reserved, avoid, spare

| Pin | Status |
|---|---|
| GPIO7 | Powers the I2C pull-ups / STEMMA QT port (and the MAX17048 fuel gauge at 0x36). Don't use. |
| GPIO12 (D12) | Amp SD through JP1 (open by default). Open-drain only, never drive high. |
| GPIO13 (D13) | Red LED on the Feather. Avoid. |
| GPIO21, GPIO33 | The Feather's own NeoPixel and its power. Avoid. |
| GPIO8 (A5) | Spare touch-capable pin. |
| GPIO10 (D10) | RAIL_EN: switched rail enable. |
| GPIO9, GPIO11 (D9, D11) | Free. |

## Switched rail (SW_BAT)

Drawn in the schematic (2026-12-03). Breadboarded and verified 2026-12-12 with generic AO3401s (marked A19T, on a breakout): SW_BAT follows GPIO10. Firmware 0.4.1 turns GPIO10 on early in boot, so older firmware leaves the amp and ring unpowered.

| Part | Connection | Notes |
|---|---|---|
| Q1 AO3401A (P-channel, SOT-23 on a breakout) | S → BAT, D → SW_BAT, G → RAIL_G | Check the breakout's pinout. SOT-23 is G=1, S=2, D=3. |
| R2 100k | BAT → RAIL_G | Holds Q1 off by default. |
| C3 1µF | BAT → RAIL_G | With R3, slows turn-on (~10 ms) to limit inrush into C1 and C2. |
| R3 10k | RAIL_G → Q2 drain | |
| Q2 2N7000 (or an NPN, see below) | D → R3, S → GND, G → RAIL_EN_G | |
| R4 1k | GPIO10 → Q2 gate | |
| R5 100k | Q2 gate → GND | Keeps the rail off during boot and whenever the ESP32 is off. |

- Amp VIN, C1, ring VCC, C2 and J2 pin 1 all move from BAT to SW_BAT.
- NPN instead of the 2N7000 (2N2222, 2N3904, BC547): collector → R3, emitter → GND,
  base ← GPIO10 through 10k, 100k base → GND.
- Scope BAT at turn-on. If the Feather resets, raise C3.

## PCB footprints

For the hand-soldered carrier board: the Feather and amp plug into 2.54 mm sockets,
and the NFC reader, ring, buttons and switch connect by cable. Custom footprints
live in `hardware/boopbox-proto/boopbox-proto.pretty`. Before ordering a board, print
`hardware/fit-check-1to1.pdf` at 100% scale and lay the real modules on it.

| Part | Footprint |
|---|---|
| U1 Feather | `Feather_ESP32-S3_Socket` (custom): 1×16 + 1×12 sockets, M2.5 holes at the USB end, M2 at the antenna end |
| U3 amp | `MAX98357A_Breakout_Socket` (custom): 1×7 socket, two M2.5 holes. The speaker uses the module's screw terminal; pads 8/9 under it are optional. |
| J1–J4 | JST-XH vertical, 2.5 mm pitch |
| Q1 | SOT-23, hand-solder pads |
| Q2 | TO-92, wide (2.54 mm) pitch |
| R1–R5 | 1/4 W axial, 10.16 mm pitch |
| C1, C2 | 10 mm radial, holes at 2.5 and 5 mm pitch |
| C3 | 5 mm ceramic disc, 5 mm pitch |
| JP1 | Solder jumper, open |

Cable connectors:

| Connector | Pin 1 | Pin 2 | Pin 3 | Pin 4 |
|---|---|---|---|---|
| J1 NFC | GND | 3V | SDA | SCL |
| J2 ring | SW_BAT | GND | DIN (after R1) | |
| J3 buttons | GND | Vol + | Vol − | Play/Pause |
| J4 power switch | EN | GND | | |

- These are XH, not PH, on purpose: the LiPo uses PH, so it can't be plugged into the
  switch connector by mistake.
- The symbol's Feather pin numbers match KiCad's stock Feather footprints: 17 is SDA
  and 28 is BAT.

## Planned, not built

- **Switching the rail off in firmware** (deep sleep, later). Firmware 0.4.1
  only turns GPIO10 on at boot. Before turning it off, hold the ring data line
  low and stop I2S, so they don't back-power the unpowered ring and amp.
- Firmware for GPIO12 → amp SD (mute/sleep): open-drain, never driven high.

## Gotchas

- **SW_BAT reads 0V?** Check GPIO10 first. If it's low, the box isn't running 0.4.1,
  or the `on_boot` block that turns `rail_en` on runs at priority 800 or higher: a gpio
  output's own setup (also 800) drives its pin low, undoing it. 0.4.1 uses 700.
- **Speaker outputs are bridge-tied.** Never connect SPK+ or SPK− to GND, including a
  scope ground clip.
- **Don't drive SD high from a GPIO.** A solid 3.3V selects the LEFT channel only. For
  mute, pull it low; to play, release it (open-drain).
- Firmware sends mono as the same sample in both I2S slots, so the amp's L+R mix plays it
  at full level.
