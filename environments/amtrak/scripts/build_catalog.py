#!/usr/bin/env python3
"""Build src/catalog.json from Amtrak's public GTFS feed.

Usage:
    python3 scripts/build_catalog.py [path/to/GTFS.zip]

If no path is given the feed is downloaded from
https://content.amtrak.com/content/gtfs/GTFS.zip.

Only intercity rail routes (route_type 2) are kept; Thruway buses, charters and
commuter rail are dropped. Times in the feed are in the agency time zone
(America/New_York) and are kept as minutes after midnight of the run day, which can
exceed 1440 for overnight trains. Each station carries its local time zone so the
site can display local times.
"""
import csv
import io
import json
import math
import sys
import urllib.request
import zipfile
from datetime import date, timedelta
from pathlib import Path

FEED_URL = "https://content.amtrak.com/content/gtfs/GTFS.zip"
WINDOW_START = date(2026, 12, 2)
WINDOW_END = date(2027, 2, 28)
EXCLUDED_ROUTES = {"Commuter Rail", "Auto Train", "Winter Park Express"}

# Winter (standard time) offsets from Eastern time, in minutes. The service window
# ends before daylight saving time starts, so fixed offsets are exact.
TZ_OFFSET = {
    "America/New_York": 0, "America/Detroit": 0, "America/Indiana/Indianapolis": 0,
    "America/Toronto": 0, "America/Montreal": 0,
    "America/Chicago": -60, "America/Winnipeg": -60,
    "America/Denver": -120, "America/Phoenix": -120, "America/Boise": -120,
    "America/Los_Angeles": -180, "America/Vancouver": -180,
}

LONG_DISTANCE = {
    "California Zephyr", "Cardinal", "City of New Orleans", "Coast Starlight", "Crescent",
    "Empire Builder", "Lake Shore Limited", "Silver Meteor", "Southwest Chief",
    "Sunset Limited", "Texas Eagle", "Floridian",
}
COACH_ONLY = {"Amtrak Hartford Line", "Valley Flyer", "Capitol Corridor", "Heartland Flyer", "Borealis"}


def gtfs_minutes(t):
    h, m, _ = (int(x) for x in t.split(":"))
    return h * 60 + m


def main():
    src = sys.argv[1] if len(sys.argv) > 1 else None
    if src:
        data = Path(src).read_bytes()
    else:
        with urllib.request.urlopen(FEED_URL, timeout=120) as r:
            data = r.read()
    z = zipfile.ZipFile(io.BytesIO(data))

    def table(name):
        return list(csv.DictReader(io.TextIOWrapper(z.open(name), encoding="utf-8-sig")))

    feed = table("feed_info.txt")[0]
    routes = {r["route_id"]: r for r in table("routes.txt")}
    cal = {c["service_id"]: c for c in table("calendar.txt")}
    stops = {s["stop_id"]: s for s in table("stops.txt")}

    def route_kind(name):
        if name == "Acela":
            return "acela"
        if name in LONG_DISTANCE:
            return "longdistance"
        return "corridor"

    def classes_for(name):
        k = route_kind(name)
        if k == "acela":
            return ["business", "first"]
        if k == "longdistance":
            return ["coach", "roomette", "bedroom"]
        if name in COACH_ONLY:
            return ["coach"]
        return ["coach", "business"]

    def active_days(c):
        """Return the set of ISO dates in the window this calendar row runs."""
        flags = [c[d] == "1" for d in ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")]
        s = date(int(c["start_date"][:4]), int(c["start_date"][4:6]), int(c["start_date"][6:]))
        e = date(int(c["end_date"][:4]), int(c["end_date"][4:6]), int(c["end_date"][6:]))
        out = []
        d = max(s, WINDOW_START)
        while d <= min(e, WINDOW_END):
            if flags[d.weekday()]:
                out.append(d.isoformat())
            d += timedelta(days=1)
        return out

    trips = {}
    for t in table("trips.txt"):
        r = routes[t["route_id"]]
        if r["route_type"] != "2" or r["route_long_name"] in EXCLUDED_ROUTES:
            continue
        if not t["trip_short_name"].isdigit():
            continue
        days = active_days(cal[t["service_id"]])
        if not days:
            continue
        trips[t["trip_id"]] = {"trip": t, "route": r["route_long_name"], "days": days, "stops": []}

    for st in table("stop_times.txt"):
        tr = trips.get(st["trip_id"])
        if tr:
            tr["stops"].append(st)

    trains = {}
    for tr in trips.values():
        tr["stops"].sort(key=lambda s: int(s["stop_sequence"]))
        stop_list = []
        for s in tr["stops"]:
            arr = gtfs_minutes(s["arrival_time"])
            dep = gtfs_minutes(s["departure_time"])
            stop_list.append([s["stop_id"], arr, dep, 0 if s["pickup_type"] == "1" else 1, 0 if s["drop_off_type"] == "1" else 1])
        if len(stop_list) < 2:
            continue
        no = tr["trip"]["trip_short_name"]
        train = trains.setdefault(no, {"no": no, "route": tr["route"], "headsign": tr["trip"]["trip_headsign"], "variants": [], "_days": set()})
        # one variant per distinct stop pattern; a run day belongs to the first variant listing it
        key = json.dumps(stop_list)
        days = [d for d in tr["days"] if d not in train["_days"]]
        if not days:
            continue
        train["_days"].update(days)
        for v in train["variants"]:
            if v["_key"] == key:
                v["days"].extend(days)
                break
        else:
            train["variants"].append({"_key": key, "stops": stop_list, "days": days})

    used = set()
    out_trains = []
    for no in sorted(trains, key=int):
        t = trains[no]
        variants = []
        for v in t["variants"]:
            v["days"].sort()
            variants.append({"days": v["days"], "stops": v["stops"]})
            used.update(s[0] for s in v["stops"])
        out_trains.append({"no": no, "route": t["route"], "headsign": t["headsign"], "variants": variants})

    stations = {}
    for code in sorted(used):
        s = stops[code]
        tz = s["stop_timezone"] or "America/New_York"
        stations[code] = {
            "name": s["stop_name"],
            "tz": tz,
            "offset": TZ_OFFSET.get(tz, 0),
            "lat": round(float(s["stop_lat"]), 5),
            "lon": round(float(s["stop_lon"]), 5),
        }

    route_names = sorted({t["route"] for t in out_trains})
    catalog = {
        "version": f"gtfs-{feed['feed_version']}",
        "source": "Amtrak public GTFS feed (https://content.amtrak.com/content/gtfs/GTFS.zip); fares and inventory are simulated",
        "window": {"start": WINDOW_START.isoformat(), "end": WINDOW_END.isoformat()},
        "stations": stations,
        "routes": {n: {"kind": route_kind(n), "classes": classes_for(n)} for n in route_names},
        "trains": out_trains,
    }
    out = Path(__file__).resolve().parent.parent / "src" / "catalog.json"
    out.write_text(json.dumps(catalog, separators=(",", ":")))
    runs = sum(len(v["days"]) for t in out_trains for v in t["variants"])
    print(f"wrote {out} ({out.stat().st_size // 1024} KB): {len(stations)} stations, {len(route_names)} routes, {len(out_trains)} trains, {runs} train runs")


if __name__ == "__main__":
    main()
