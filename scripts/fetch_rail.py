#!/usr/bin/env python3
"""MOT GTFS -> compact rail timetable JSON for apps/rail-seat/data.json.
Streams the 143MB feed, keeps rail only (route_type=2), next 3 service days."""
import csv, io, json, sys, urllib.request, zipfile
from datetime import date, timedelta, datetime, timezone

URL = "https://gtfs.mot.gov.il/gtfsfiles/israel-public-transportation.zip"
OUT = "apps/rail-seat/data.json"

def rows(z, name):
    with z.open(name) as f:
        yield from csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig", newline=""))

def main():
    src = sys.argv[1] if len(sys.argv) > 1 else None
    if src:
        z = zipfile.ZipFile(src)
    else:
        print("downloading GTFS...")
        urllib.request.urlretrieve(URL, "/tmp/gtfs.zip")
        z = zipfile.ZipFile("/tmp/gtfs.zip")
    rail_routes = {r["route_id"] for r in rows(z, "routes.txt") if r["route_type"] == "2"}
    print("rail routes", len(rail_routes))
    today = date.today()
    days_wanted = [(today + timedelta(days=i)) for i in range(3)]
    # calendar.txt: service_id -> weekday flags + range
    services = {}
    for r in rows(z, "calendar.txt"):
        services[r["service_id"]] = r
    def active(sid, d):
        r = services.get(sid)
        if not r: return False
        if not (r["start_date"] <= d.strftime("%Y%m%d") <= r["end_date"]): return False
        return r[["monday","tuesday","wednesday","thursday","friday","saturday","sunday"][d.weekday()]] == "1"
    trips = {}  # trip_id -> (num, headsign, [dates])
    for r in rows(z, "trips.txt"):
        if r["route_id"] in rail_routes:
            ds = [d.isoformat() for d in days_wanted if active(r["service_id"], d)]
            if ds:
                trips[r["trip_id"]] = (r.get("trip_short_name") or r.get("trip_headsign") or "", ds)
    print("rail trips next 3 days", len(trips))
    stops_meta = {}
    for r in rows(z, "stops.txt"):
        stops_meta[r["stop_id"]] = r["stop_name"]
    per_trip = {}
    used_stations = {}
    for r in rows(z, "stop_times.txt"):
        tid = r["trip_id"]
        if tid in trips:
            per_trip.setdefault(tid, []).append(
                (int(r["stop_sequence"]), r["stop_id"], r["arrival_time"][:5], r["departure_time"][:5]))
            used_stations[r["stop_id"]] = stops_meta.get(r["stop_id"], r["stop_id"])
    days = {}
    for tid, (num, ds) in trips.items():
        st = sorted(per_trip.get(tid, []))
        if len(st) < 2: continue
        train = {"num": num, "stops": [{"s": s, "arr": a, "dep": d} for _, s, a, d in st]}
        for d in ds:
            days.setdefault(d, []).append(train)
    for d in days:
        days[d].sort(key=lambda t: t["stops"][0]["dep"])
    out = {"updated_at": datetime.now(timezone.utc).isoformat(),
           "stations": [{"id": k, "name": v} for k, v in sorted(used_stations.items(), key=lambda x: x[1])],
           "days": days}
    import os; os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print("stations", len(out["stations"]), {d: len(v) for d, v in days.items()},
          "bytes", os.path.getsize(OUT))

if __name__ == "__main__":
    main()
