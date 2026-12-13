"""Build small web data files from the Vonter/bmtc-gtfs dataset (ODbL).

Usage: python3 scripts/build_data.py <bmtc-gtfs repo dir> <extracted gtfs dir> <output dir>
Writes routes.json and stops.json for the map.
"""
import csv
import json
import sys
from collections import defaultdict

from shapely.geometry import LineString

csv.field_size_limit(10**9)

REPO, GTFS, OUT = sys.argv[1], sys.argv[2], sys.argv[3]

TYPES = ["Ordinary", "Express", "Vajra", "Vayu Vajra", "Metro Feeder", "Big Circle"]


def to_min(t):
    h, m, s = t.split(":")
    return int(h) * 60 + int(m) + int(s) / 60


def encode(coords):
    """Google polyline encoding, precision 5. coords are (lon, lat)."""
    out, plat, plon = [], 0, 0
    for lon, lat in coords:
        ilat, ilon = round(lat * 1e5), round(lon * 1e5)
        for v in (ilat - plat, ilon - plon):
            v = ~(v << 1) if v < 0 else (v << 1)
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1F)) + 63))
                v >>= 5
            out.append(chr(v + 63))
        plat, plon = ilat, ilon
    return "".join(out)


def classify(name, desc):
    n = name.upper()
    if n.startswith("KIA") or "Vayu Vajra" in desc:
        return 3
    if n.startswith("MF"):
        return 4
    if n.startswith("BC") or n.startswith("MBS"):
        return 5
    if "Vajra" in desc or n.startswith("V-") or n.startswith("VV"):
        return 2
    if "Express" in desc or n.startswith("EXP"):
        return 1
    return 0


# Route descriptions (service type)
desc = {r["route_id"]: r["route_desc"] for r in csv.DictReader(open(f"{GTFS}/routes.txt"))}

# trip -> (route_id, direction)
trip_info = {}
for r in csv.DictReader(open(f"{GTFS}/trips.txt")):
    trip_info[r["trip_id"]] = (r["route_id"], r["direction_id"])

# trip start/end from stop_times (streamed)
start, end = {}, {}
for r in csv.DictReader(open(f"{GTFS}/stop_times.txt")):
    t = r["trip_id"]
    a = to_min(r["arrival_time"])
    if t not in start or a < start[t]:
        start[t] = a
    if t not in end or a > end[t]:
        end[t] = a

trips_by_route = defaultdict(list)
for t, (rid, d) in trip_info.items():
    if t in start:
        trips_by_route[(rid, d)].append((round(start[t]), max(1, round(end[t] - start[t]))))

# Stops
stops_gj = json.load(open(f"{REPO}/geojson/stops.geojson"))
stops, stop_index = [], {}
for f in stops_gj["features"]:
    p, (lon, lat) = f["properties"], f["geometry"]["coordinates"]
    if p["name"] not in stop_index:
        stop_index[p["name"]] = len(stops)
    stops.append({"n": p["name"], "c": [round(lat, 5), round(lon, 5)], "t": p["trip_count"], "r": p["route_list"]})

# Routes
routes_gj = json.load(open(f"{REPO}/geojson/routes.geojson"))
routes = []
for f in routes_gj["features"]:
    p, g = f["properties"], f["geometry"]
    coords = g["coordinates"] if g["type"] == "LineString" else [c for part in g["coordinates"] for c in part]
    if len(coords) < 2:
        continue
    simple = list(LineString(coords).simplify(0.00012, preserve_topology=False).coords)
    key = (p["id"], str(p["direction_id"]))
    trips = sorted(trips_by_route.get(key, []))
    routes.append({
        "n": p["name"],
        "f": p["full_name"],
        "y": classify(p["name"], desc.get(p["id"], "")),
        "s": [stop_index.get(s, -1) for s in p["stop_list"]],
        "g": encode(simple),
        "tr": trips,
    })

routes.sort(key=lambda r: (r["n"]))
json.dump({"types": TYPES, "routes": routes}, open(f"{OUT}/routes.json", "w"), separators=(",", ":"))
json.dump(stops, open(f"{OUT}/stops.json", "w"), separators=(",", ":"))
print(f"{len(routes)} routes, {len(stops)} stops, {sum(len(r['tr']) for r in routes)} trips")
