#!/usr/bin/env python3
"""Log a box's fuel gauge to CSV once a minute, for the battery runtime test.

Polls the box's web server (the MAX17048 sensors are not on MQTT) and appends
one CSV row per sample. Stops when the voltage reaches the cutoff. See test E in
notes/power-baseline.md.

Usage:
    python3 tools/battery_log.py <box-ip> run.csv [--cutoff 3.3] [--interval 60]
        [--log capture_raw.log]

--log points at a file that `esphome logs` is being written to (for example with
`| tee capture_raw.log`). The last "State changed to" line in it is recorded as
the player state, so gaps in playback show up in the CSV.

Stdlib only. Ctrl-C stops it; rows already written are kept.
"""
import argparse
import csv
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

# Name-based URLs first (current ESPHome web_server v3); object_id URLs are the
# older form, tried if the name form fails.
SENSORS = {
    "voltage_v": ("Battery Voltage", "battery_voltage"),
    "percent": ("Battery", "battery"),
}
STATE = re.compile(r"State changed to (\S+)")


def read_sensor(host, name, object_id):
    for path in (urllib.parse.quote(name), object_id):
        url = f"http://{host}/sensor/{path}"
        try:
            with urllib.request.urlopen(url, timeout=10) as r:
                value = json.load(r).get("value")
            if value is not None:
                return float(value)
        except (urllib.error.URLError, OSError, ValueError):
            continue
    return None


def player_state(log_path):
    """Last player state in the esphome log file, reading only its tail."""
    if not log_path or not os.path.exists(log_path):
        return ""
    with open(log_path, "rb") as f:
        f.seek(0, os.SEEK_END)
        f.seek(max(0, f.tell() - 256_000))
        tail = f.read().decode("utf-8", "replace")
    found = STATE.findall(tail)
    return found[-1] if found else ""


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("host", help="box IP or hostname")
    ap.add_argument("csv", help="output CSV (appended to if it exists)")
    ap.add_argument("--cutoff", type=float, default=3.3, help="stop at this voltage (V)")
    ap.add_argument("--interval", type=int, default=60, help="seconds between samples")
    ap.add_argument("--log", help="esphome log file to read the player state from")
    args = ap.parse_args()

    new = not os.path.exists(args.csv)
    start = time.time()
    misses = 0
    with open(args.csv, "a", newline="") as f:
        w = csv.writer(f)
        if new:
            w.writerow(["timestamp", "elapsed_min", "voltage_v", "percent", "player_state"])
        while True:
            vals = {k: read_sensor(args.host, *v) for k, v in SENSORS.items()}
            elapsed = (time.time() - start) / 60
            state = player_state(args.log)
            row = [
                time.strftime("%Y-%m-%dT%H:%M:%S"),
                f"{elapsed:.1f}",
                "" if vals["voltage_v"] is None else f"{vals['voltage_v']:.2f}",
                "" if vals["percent"] is None else f"{vals['percent']:.0f}",
                state,
            ]
            w.writerow(row)
            f.flush()
            print(", ".join(row), flush=True)

            v = vals["voltage_v"]
            misses = misses + 1 if v is None else 0
            if misses == 5:
                print("box unreachable for 5 samples: rebooted, Wi-Fi down, or dead", file=sys.stderr)
            if v is not None and v <= args.cutoff:
                print(f"\a{v:.2f} V <= cutoff {args.cutoff} V: stop the run and switch the box off")
                return
            time.sleep(args.interval)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
