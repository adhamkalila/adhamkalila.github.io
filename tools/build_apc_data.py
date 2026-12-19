"""Build compact map data for the All Possible Commutes project page.

Usage:
    python tools/build_apc_data.py /path/to/wri-numo_access-analysis

Reads data/<City>/level_i_ii/accessibility_results.geojson and
zones_w_micromobility_providers.geojson from the analysis repository and
writes one JSON file per city to projects/all-possible-commutes/data/.

Output format (kept small on purpose):
    {"fields": [...column names without the jobs_tt_ prefix...],
     "cells": [{"g": [[lng, lat, lng, lat, ...], ...],   # outer rings
                "v": [value per field, whole percent or null],
                "m": 1 if micromobility is available in or next to the zone}]}
"""
import json
import os
import sys

CITIES = {
    "cairo": "Cairo",
    "cdmx": "Mexico City",
    "msp": "Minneapolis",
    "sf": "San Francisco",
}
OUT = os.path.join(os.path.dirname(__file__), "..", "projects", "all-possible-commutes", "data")


def build(repo, key, folder):
    base = os.path.join(repo, "data", folder, "level_i_ii")
    with open(os.path.join(base, "accessibility_results.geojson")) as f:
        results = json.load(f)
    with open(os.path.join(base, "zones_w_micromobility_providers.geojson")) as f:
        zones = json.load(f)

    served = {}
    for feat in zones["features"]:
        p = feat["properties"]
        served[p.get("cell_id")] = int((p.get("docked_service") or 0) > 0 or (p.get("dockless_service") or 0) > 0)

    feats = results["features"]
    fields = sorted({k for f in feats for k in f["properties"] if k.startswith("jobs_tt_")})
    cells = []
    for feat in feats:
        geom = feat["geometry"]
        polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
        rings = [[round(c, 5) for pt in poly[0] for c in pt[:2]] for poly in polys]
        props = feat["properties"]
        values = [None if props.get(k) is None else round(props[k]) for k in fields]
        cells.append({"g": rings, "v": values, "m": served.get(props.get("cell_id"), 0)})

    out = {"fields": [k[len("jobs_tt_"):] for k in fields], "cells": cells}
    path = os.path.join(OUT, key + ".json")
    with open(path, "w") as f:
        json.dump(out, f, separators=(",", ":"))
    print(f"{key}: {len(cells)} zones, {os.path.getsize(path) // 1024} KB")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    os.makedirs(OUT, exist_ok=True)
    for key, folder in CITIES.items():
        build(sys.argv[1], key, folder)
