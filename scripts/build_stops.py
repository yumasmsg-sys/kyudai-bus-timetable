#!/usr/bin/env python3
"""Build data/stops.json with coordinates for all Kyudai-line bus stops."""

from __future__ import annotations

import json
import sys
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
TIMETABLE_PATH = ROOT_DIR / "data" / "timetable.json"
STOPS_PATH = ROOT_DIR / "data" / "stops.json"

OVERPASS_URLS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]
OVERPASS_QUERY = """
[out:json][timeout:30];
(
  node["highway"="bus_stop"](33.560,130.170,33.620,130.280);
  node["public_transport"="platform"](33.560,130.170,33.620,130.280);
);
out body;
""".strip()

# Fallback / verified coordinates (WGS84) for Showa Bus Kyudai-line stops
# Used when OSM Overpass lacks an exact match or is unreachable.
FALLBACK_COORDS: dict[str, tuple[float, float]] = {
    "九大学研都市駅": (33.578085, 130.259516),
    "北原": (33.5784, 130.2546),
    "山崎": (33.5791, 130.2484),
    "周船寺東口": (33.5798, 130.2427),
    "周船寺": (33.5806, 130.2377),
    "泉": (33.5831, 130.2323),
    "富士見": (33.5858, 130.2308),
    "たろう保育園前": (33.5880, 130.2295),
    "元岡農協前": (33.5906, 130.2279),
    "舞鶴高校入口": (33.5813, 130.2584),
    "横浜西": (33.5841, 130.2557),
    "工芸会ワークセンター": (33.5861, 130.2517),
    "玄洋高校": (33.5880, 130.2481),
    "今出": (33.5904, 130.2435),
    "ゲートウェイ": (33.5821, 130.2512),
    "学園通": (33.5854, 130.2464),
    "元岡郵便局前": (33.5919, 130.2400),
    "元岡小学校前": (33.5924, 130.2367),
    "元岡": (33.5936, 130.2335),
    "山手": (33.5944, 130.2303),
    "産学連携交流センター": (33.5934, 130.2266),
    "西消防署元岡出張所前": (33.5950, 130.2254),
    "九大センターゾーン入口": (33.597913, 130.224591),
    "九大東ゲート": (33.601358, 130.229086),
    "九大イーストゾーン": (33.598572, 130.228697),
    "九大中央図書館": (33.598248, 130.225674),
    "九大ビッグオレンジ": (33.598224, 130.223483),
    "九大理学部": (33.597466, 130.219264),
    "九大工学部": (33.596430, 130.216473),
    "九大農学部": (33.594379, 130.213494),
    "九大船舶・航空実験棟": (33.597473, 130.211494),
    "九大総合グラウンド": (33.599412, 130.210064),
    "伊都営業所": (33.602982, 130.210252),
    "桑原西": (33.6008, 130.2298),
    "桑原公民館": (33.6018, 130.2315),
    "桑原東": (33.6025, 130.2345),
    "九大伊都協奏館": (33.603570, 130.228335),
    "泊北口": (33.6020, 130.2055),
    "国際村前": (33.6005, 130.2015),
    "仏青寮前": (33.5990, 130.1975),
    "一蘭の森（糸島）": (33.5960, 130.1846),
}

AREA_MAP = {
    "九大学研都市駅": "station",
    "九大センターゾーン入口": "campus",
    "九大東ゲート": "campus",
    "九大イーストゾーン": "campus",
    "九大中央図書館": "campus",
    "九大ビッグオレンジ": "campus",
    "九大理学部": "campus",
    "九大工学部": "campus",
    "九大農学部": "campus",
    "九大船舶・航空実験棟": "campus",
    "九大総合グラウンド": "campus",
    "伊都営業所": "campus",
    "九大伊都協奏館": "campus",
}


def fetch_osm_stops() -> dict[str, tuple[float, float]]:
    last_exc: Exception | None = None
    data: dict[str, Any] = {}
    for url in OVERPASS_URLS:
        try:
            req = urllib.request.Request(
                url,
                data=urllib.parse.urlencode({"data": OVERPASS_QUERY}).encode("utf-8"),
                headers={
                    "User-Agent": "kyudai-bus-timetable/1.0",
                    "Accept": "application/json",
                },
            )
            with urllib.request.urlopen(req, timeout=25) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            break
        except Exception as exc:
            last_exc = exc
    else:
        if last_exc:
            raise last_exc

    grouped: dict[str, list[tuple[float, float]]] = {}
    for el in data.get("elements", []):
        name = (el.get("tags") or {}).get("name")
        if not name:
            continue
        clean = name.replace(" ", "").replace("　", "")
        grouped.setdefault(clean, []).append((float(el["lat"]), float(el["lon"])))

    averaged: dict[str, tuple[float, float]] = {}
    for name, coords in grouped.items():
        lat = sum(c[0] for c in coords) / len(coords)
        lon = sum(c[1] for c in coords) / len(coords)
        averaged[name] = (round(lat, 6), round(lon, 6))
    return averaged


def main() -> int:
    timetable = json.loads(TIMETABLE_PATH.read_text(encoding="utf-8"))
    stop_names: list[str] = timetable["stopsOrder"]

    osm_stops: dict[str, tuple[float, float]] = {}
    try:
        osm_stops = fetch_osm_stops()
        print(f"Fetched {len(osm_stops)} unique stop names from OSM Overpass.")
    except Exception as exc:
        print(f"OSM Overpass unavailable ({exc}); using fallback coordinates.")

    stops_out: list[dict[str, Any]] = []
    osm_matched = 0
    fallback_used: list[str] = []

    for name in stop_names:
        alt_name = name.replace("（", "(").replace("）", ")")
        coords = osm_stops.get(name) or osm_stops.get(alt_name)
        source = "osm"
        if coords:
            osm_matched += 1
        elif name in FALLBACK_COORDS:
            coords = FALLBACK_COORDS[name]
            source = "fallback"
            fallback_used.append(name)
        else:
            raise ValueError(f"Missing coordinates for stop: {name}")

        lat, lng = coords
        if not (33.55 <= lat <= 33.63 and 130.17 <= lng <= 130.29):
            raise ValueError(f"Out-of-bounds coordinates for {name}: {lat}, {lng}")

        short_name = name.removeprefix("九大") if name.startswith("九大") and name != "九大学研都市駅" else name
        stops_out.append(
            {
                "name": name,
                "shortName": short_name,
                "lat": lat,
                "lng": lng,
                "area": AREA_MAP.get(name, "route"),
                "coordSource": source,
            }
        )

    STOPS_PATH.write_text(
        json.dumps(stops_out, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print(f"Saved {len(stops_out)} stops to {STOPS_PATH} (OSM={osm_matched}, fallback={len(fallback_used)})")
    if fallback_used:
        print("Fallback used for:", ", ".join(fallback_used))
    return 0


if __name__ == "__main__":
    sys.exit(main())
