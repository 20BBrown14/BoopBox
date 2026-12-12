# Power Baseline Tests

> **Not yet run.** Procedure agreed 2026-12-03. It replaces the earlier
> battery-test draft; that draft's runtime test is test E below.

## Goal

Measure how much current the box draws in each state, so the team can decide
what is good enough for the first version (Christmas 2026). Every number in the
estimate tables below should be replaced by a measurement.

This covers the **current hardware only**:
- EN slide switch to GND as the off switch.
- Amp and ring powered straight from BAT, with no MOSFET switch yet.
- PN532 on 3V.
- Adafruit 2011 LiPo (3.7 V, 2 Ah).

Re-run A–D after any power hardware change, such as the switched BAT rail.

## Estimates to check

Estimates from 2026-12-02. They come from datasheets, not measurements. About
1.8 Ah is usable down to a 3.3 V cutoff.

| State | Estimated draw | Estimated runtime | Test |
|---|---|---|---|
| Switched off (EN low), unplugged | 5–15 mA (mostly the ring idling dark, plus the amp) | 5–14 days on the shelf | A |
| On, idle (Wi-Fi up, NFC polling, ring dark) | 70–145 mA | 12–24 h | B, B2 |
| Playing, medium volume | 140–290 mA | 6–13 h | C, E |
| Playing, loud | 210–410 mA | 4.5–8.5 h | C |
| Charge current | 200 mA assumed (unconfirmed) | 10–12 h from empty | D, F |
| On USB, playing loud | Net drain if the charger is only 200 mA | Slower drain | D2 |

The least certain line items are the PN532's polling current (estimated 20–60 mA)
and the amp's draw on real music.

## Rig

- A **DMM in series with the battery**. Cut one lead of a JST-PH extension
  cable, between the cell and the Feather, so no bare leads are exposed near the cell.
- Use the **mA range only for test A**. In every other test the amp, Wi-Fi bursts
  and the ring can spike the current. Use the **10 A range** for those: it has a
  lower burden voltage, so the box won't brown out.
- **Never change DMM ranges with the box powered.** Changing range briefly breaks
  the circuit and can reboot the box or blow the meter's fuse.
- The DMM averages poorly. For B–D, watch for about 30 s and record the typical
  reading and the peaks you see.
- The KWS USB meter isn't useful here. It only reads on USB and is too coarse.

## Short tests (A–D)

Record the conditions for every test:
- board MAC
- firmware version
- volume
- battery voltage at the start (from the web UI)

| # | Question | Setup | Record |
|---|---|---|---|
| A | How long does a switched-off box last on a shelf? | Battery only, ring **dark** when the slider goes **off**, DMM on mA | Current. Shelf life ≈ 1800 mAh ÷ current. |
| A2 | Same, but switched off while the ring is lit | As A, but slide off while the ring shows a status color (paused, or the volume bar) | Current. The ring freezes on its last frame when EN goes low. |
| B | How long does a box left on and idle last? | Battery only, slider on, booted, idle, ring dark, DMM on 10 A | Typical current and peaks |
| B2 | How much does the PN532 cost? | As B, then power off, pull the PN532's VCC lead and boot again | Current. B − B2 = the PN532's draw. |
| C | How much does playing cost? | As B, playing the test file at volume 20%, 40% (default) and 80% | Typical current at each level |
| D | What does the charger really deliver? | USB plugged in, slider **off**, cell not full | Current *into* the cell (the reading flips sign). Note the cell voltage: charge current drops off near full. |
| D2 | Does it gain or lose charge while plugged in? | USB plugged in, slider on: idle, then playing at 80% | Net current into or out of the cell |

## Runtime test (E)

**Question:** how many hours of continuous playback does a full charge give?

**Conditions (decided):**

| Setting | Value | Why |
|---|---|---|
| Volume | 0.4 (`volume_initial`) | What a kid gets unless they change it. Test C covers the other levels. |
| Ring | Whatever the firmware does (Comet at 30% while playing) | Measures the real product |
| Cutoff | **3.3 V** | Spares the cell. It's near the planned ~3.4 V low-battery shutdown. |
| Wi-Fi and NFC | Normal: Wi-Fi up, PN532 polling every 500 ms | |

**Test file.** One ~12 h stereo MP3. With one long file, playback never goes
idle, so nothing has to restart it. Use real music, not a tone, so the amp
load is realistic. It must be **stereo**: mono MP3 doesn't play on the current
firmware.

```bash
# Loop one track (or a concat of several) to 12 h, re-encoded as stereo 128k MP3.
ffmpeg -stream_loop -1 -i track.mp3 -t 43200 -ac 2 -c:a libmp3lame -b:a 128k battery-12h.mp3
```

1. Add the file to the Jellyfin library.
2. Map a slug to its item id in the server config (`mappings`, `kind: item`;
   see the README).
3. Write a tag with that slug.

Stream tokens expire at the item duration plus `pause_budget_seconds`, so a
12 h item won't expire mid-run.

**Run:**
1. Charge fully on USB, until the Feather's CHG LED goes out.
2. Start the BoopBox server, and check that Jellyfin is reachable.
3. On k2so, capture the box's logs over Wi-Fi to a file:
   ```bash
   esphome -s mqtt_broker 192.168.68.64 -s mqtt_port 1883 \
     -s server_base_url http://192.168.68.72:9685 \
     logs BoopBox_v0.4.1.yaml --device <box-ip> | tee capture_raw.log
   ```
4. Start the logger:
   ```bash
   python3 tools/battery_log.py <box-ip> run_E.csv --log capture_raw.log
   ```
   - It reads the fuel gauge once a minute and writes a CSV row with
     timestamp, elapsed minutes, voltage, percent, and the last player state from
     the log.
   - It beeps and exits at 3.3 V.
5. Unplug USB, and boop the test tag. **This is the start of the run.**
6. When the logger stops, switch the box off and record the runtime.
   - Check the `player_state` column for gaps: any non-PLAYING stretch means
     the stream dropped.
   - Note the gaps rather than restarting the run.

**Gotchas:**
- **Fuel gauge accuracy.** The MAX17048's percentage is unreliable for the
  first few cycles. Treat **voltage as the primary data**. This run also helps
  the gauge learn the cell.
- **Unattended run.** Keep the box away from flammables, and check that the cell
  doesn't get warm.
- The battery sensors only update every 60 s. Don't sample faster than that.

## Charge time (F)

Right after E, plug in USB (slider off) and record the time until the CHG LED
goes out. Run D during this charge, early on, while the cell is low.

## Results

Add a dated entry to `hardware_notes.md`:

```markdown
### Power baseline (YYYY-MM-DD)
Setup: board <MAC>, firmware <version>, cell <age/cycles>, hardware <current / switched rail>.

| Test | Result | Estimate |
|---|---|---|
| A off, unplugged | mA → days | 5–15 mA |
| B idle | mA | 70–145 mA |
| B2 idle, no PN532 | mA (PN532 = B − B2) | PN532 20–60 mA |
| C playing 20/40/80% | mA / mA / mA | 140–410 mA |
| D charge current | mA | 200 mA? |
| D2 on USB idle / loud | +/− mA | |
| E runtime at 0.4 | h, voltage at 25/50/75% | 6–13 h |
| F charge time | h | 10–12 h |

Notes:
```

Optional: a voltage-over-time chart from `run_E.csv`.
