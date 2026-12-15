#!/usr/bin/env python3
"""Fetch and parse Showa Bus Kyudai-line PDF timetable into structured JSON."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import urllib.request
from datetime import datetime, timezone, timedelta
from pathlib import Path
from typing import Any

import pdfplumber

TIMETABLE_INDEX_URL = "https://www.showa-bus.jp/bus_timetable/"
DEFAULT_PDF_PATTERN = re.compile(
    r'href=["\']([^"\']*3_14_kyudai[^"\']*\.pdf)["\']', re.IGNORECASE
)
TIME_RE = re.compile(r"\b(\d{1,2}):(\d{2})\b")
REVISION_RE = re.compile(r"(\d{4}年\d{1,2}月\d{1,2}日改正)")

JST = timezone(timedelta(hours=9))
ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
TIMETABLE_PATH = DATA_DIR / "timetable.json"
META_PATH = DATA_DIR / "meta.json"

ROUTE_META: dict[str, dict[str, str]] = {
    "1": {"via": "周船寺・産学連携交流センター", "platform": "1"},
    "1A": {"via": "周船寺・九大イーストゾーン", "platform": "1"},
    "1H": {"via": "周船寺・産学連携交流センター（学内通過）", "platform": "1"},
    "1C": {"via": "周船寺・産学連携交流センター（学内行きません）", "platform": "1"},
    "2": {"via": "横浜西・産学連携交流センター", "platform": "2"},
    "2A": {"via": "横浜西・九大イーストゾーン", "platform": "2"},
    "2M": {"via": "横浜西・元岡", "platform": "2"},
    "3": {"via": "学園通（理系）", "platform": "3"},
    "3快速": {"via": "快速（理系・一部通過）", "platform": "3"},
    "3C": {"via": "学園通（学内行きません）", "platform": "3"},
    "4": {"via": "学園通（文系・中央図書館/東ゲート）", "platform": "4"},
}

STOP_NAME_NORMALIZATION = {
    "九大ｾﾝﾀｰｿﾞｰﾝ入口": "九大センターゾーン入口",
}


def fetch_bytes(url: str) -> bytes:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "Mozilla/5.0 (compatible; KyudaiBusTimetableBot/1.0)"
        },
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.read()


def discover_latest_pdf_url() -> str:
    html = fetch_bytes(TIMETABLE_INDEX_URL).decode("utf-8", errors="replace")
    matches = DEFAULT_PDF_PATTERN.findall(html)
    if not matches:
        raise RuntimeError(
            f"Could not find 3_14_kyudai PDF link on {TIMETABLE_INDEX_URL}"
        )
    url = matches[0]
    if url.startswith("/"):
        url = f"https://www.showa-bus.jp{url}"
    return url


def normalize_stop_name(name: str) -> str:
    cleaned = re.sub(r"\s+", "", name)
    return STOP_NAME_NORMALIZATION.get(cleaned, cleaned)


def time_to_minutes(time_str: str) -> int:
    h, m = map(int, time_str.split(":"))
    return h * 60 + m


def detect_page_context(page_text: str) -> tuple[str, str, str | None]:
    if "【平日】" in page_text:
        day_type = "weekday"
    elif "【土日祝】" in page_text:
        day_type = "holiday"
    else:
        raise ValueError("Unable to detect day type (平日 / 土日祝) from page text")

    if "九大学研都市駅⇒九州大学" in page_text:
        direction = "to_kyudai"
    elif "九州大学⇒九大学研都市" in page_text:
        direction = "to_station"
    else:
        raise ValueError("Unable to detect direction from page text")

    rev_match = REVISION_RE.search(page_text)
    revision = rev_match.group(1) if rev_match else None
    return day_type, direction, revision


def parse_table(
    page: pdfplumber.page.Page,
    table: pdfplumber.table.Table,
    words: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    t_x0, t_y0, t_x1, t_y1 = table.bbox
    anchors = [
        w
        for w in words
        if w["text"] == "行先番号"
        and w["x0"] < 200
        and (t_y0 - 30) <= w["top"] <= (t_y0 + 5)
    ]
    if not anchors:
        raise ValueError(f"Could not find 行先番号 header above table {table.bbox}")
    anchor_top = anchors[0]["top"]

    data_cols = [c for c in table.columns if c.bbox[0] >= 175]
    if not data_cols:
        raise ValueError(f"No data columns found in table {table.bbox}")
    first_data_x = data_cols[0].bbox[0]

    routes: list[str] = []
    for col in data_cols:
        cx0, _, cx1, _ = col.bbox
        route_words = [
            w
            for w in words
            if (cx0 - 3) <= (w["x0"] + w["x1"]) / 2 <= (cx1 + 3)
            and abs(w["top"] - anchor_top) <= 8
            and w["text"] != "行先番号"
        ]
        route_words.sort(key=lambda w: w["x0"])
        route = "".join(w["text"] for w in route_words).strip()
        routes.append(route)

    row_stops: list[tuple[tuple[float, float], str]] = []
    for row in table.rows:
        ry0, ry1 = row.bbox[1], row.bbox[3]
        stop_words = [
            w
            for w in words
            if w["x1"] <= first_data_x + 2
            and (ry0 - 2) <= (w["top"] + w["bottom"]) / 2 <= (ry1 + 2)
        ]
        stop_words.sort(key=lambda w: w["x0"])
        stop_name = normalize_stop_name("".join(w["text"] for w in stop_words))
        if not stop_name:
            raise ValueError(f"Empty stop name at row bbox {row.bbox}")
        row_stops.append(((ry0, ry1), stop_name))

    trips: list[dict[str, Any]] = []
    for col_idx, col in enumerate(data_cols):
        cx0, _, cx1, _ = col.bbox
        route = routes[col_idx]
        if not route:
            continue

        col_words = [
            w
            for w in words
            if (cx0 - 2) <= (w["x0"] + w["x1"]) / 2 <= (cx1 + 2)
            and (t_y0 - 2) <= (w["top"] + w["bottom"]) / 2 <= (t_y1 + 2)
        ]

        stop_times: list[dict[str, Any]] = []
        for (ry0, ry1), stop_name in row_stops:
            cell_words = [
                w
                for w in col_words
                if (ry0 - 2) <= (w["top"] + w["bottom"]) / 2 <= (ry1 + 2)
            ]
            cell_words.sort(key=lambda w: w["x0"])
            cell_text = " ".join(w["text"] for w in cell_words)
            m = TIME_RE.search(cell_text)
            if not m:
                continue
            time_str = f"{int(m.group(1))}:{m.group(2)}"
            stop_times.append(
                {
                    "stop": stop_name,
                    "time": time_str,
                    "min": time_to_minutes(time_str),
                }
            )

        if len(stop_times) < 2:
            continue

        trips.append(
            {
                "route": route,
                "origin": stop_times[0]["stop"],
                "destination": stop_times[-1]["stop"],
                "startMin": stop_times[0]["min"],
                "stops": stop_times,
            }
        )

    return trips


def build_timetable(pdf_path: Path, source_url: str, pdf_sha256: str) -> dict[str, Any]:
    raw_trips: dict[str, dict[str, list[dict[str, Any]]]] = {
        "weekday": {"to_kyudai": [], "to_station": []},
        "holiday": {"to_kyudai": [], "to_station": []},
    }
    stops_order_map: dict[str, list[str]] = {}
    revision = None

    with pdfplumber.open(pdf_path) as pdf:
        for page in pdf.pages:
            page_text = page.extract_text() or ""
            day_type, direction, page_rev = detect_page_context(page_text)
            if page_rev and not revision:
                revision = page_rev

            words = page.extract_words(keep_blank_chars=False)
            tables = [t for t in page.find_tables() if len(t.rows) >= 30]
            if not tables:
                raise ValueError(f"No timetable tables found on page {page.page_number}")

            for table in tables:
                parsed_trips = parse_table(page, table, words)
                raw_trips[day_type][direction].extend(parsed_trips)

                if direction not in stops_order_map:
                    first_col_x = min(c.bbox[0] for c in table.columns if c.bbox[0] >= 175)
                    ordered: list[str] = []
                    for row in table.rows:
                        ry0, ry1 = row.bbox[1], row.bbox[3]
                        sw = sorted(
                            [
                                w
                                for w in words
                                if w["x1"] <= first_col_x + 2
                                and (ry0 - 2) <= (w["top"] + w["bottom"]) / 2 <= (ry1 + 2)
                            ],
                            key=lambda w: w["x0"],
                        )
                        name = normalize_stop_name("".join(w["text"] for w in sw))
                        if name and name not in ordered:
                            ordered.append(name)
                    stops_order_map[direction] = ordered

    schedules: dict[str, dict[str, Any]] = {"weekday": {}, "holiday": {}}
    all_stops_unique: list[str] = []
    for direction_key in ("to_kyudai", "to_station"):
        for s in stops_order_map.get(direction_key, []):
            if s not in all_stops_unique:
                all_stops_unique.append(s)

    for day_type in ("weekday", "holiday"):
        for direction in ("to_kyudai", "to_station"):
            trips = raw_trips[day_type][direction]
            trips.sort(key=lambda t: (t["startMin"], t["route"]))
            by_stop: dict[str, list[dict[str, Any]]] = {}
            trips_out: list[dict[str, Any]] = []

            for idx, trip in enumerate(trips, start=1):
                trip_id = f"{day_type[0]}_{'k' if direction == 'to_kyudai' else 's'}_{idx:03d}"
                route = trip["route"]
                route_info = ROUTE_META.get(route, {"via": "", "platform": ""})
                total_stops = len(trip["stops"])

                trips_out.append(
                    {
                        "id": trip_id,
                        "route": route,
                        "origin": trip["origin"],
                        "destination": trip["destination"],
                        "stops": trip["stops"],
                    }
                )

                for stop_idx, st in enumerate(trip["stops"]):
                    stop_name = st["stop"]
                    by_stop.setdefault(stop_name, []).append(
                        {
                            "tripId": trip_id,
                            "route": route,
                            "time": st["time"],
                            "min": st["min"],
                            "origin": trip["origin"],
                            "destination": trip["destination"],
                            "via": route_info["via"],
                            "platform": route_info["platform"] if (direction == "to_kyudai" and stop_name == "九大学研都市駅") else "",
                            "isLast": stop_idx == total_stops - 1,
                        }
                    )

            for deps in by_stop.values():
                deps.sort(key=lambda d: (d["min"], d["route"]))

            schedules[day_type][direction] = {
                "tripCount": len(trips_out),
                "byStop": by_stop,
            }

    validate_output(schedules, all_stops_unique)

    now_iso = datetime.now(JST).isoformat(timespec="seconds")
    return {
        "meta": {
            "lineName": "昭和バス 九大線",
            "revision": revision or "不明",
            "sourceUrl": source_url,
            "timetableIndexUrl": TIMETABLE_INDEX_URL,
            "pdfSha256": pdf_sha256,
            "updatedAt": now_iso,
            "routeMeta": ROUTE_META,
        },
        "stopsOrder": all_stops_unique,
        "schedules": schedules,
    }


def validate_output(schedules: dict[str, Any], all_stops: list[str]) -> None:
    required_stops = {
        "九大学研都市駅",
        "九大ビッグオレンジ",
        "九大中央図書館",
        "九大工学部",
        "九大イーストゾーン",
        "九大東ゲート",
    }
    missing = required_stops - set(all_stops)
    if missing:
        raise ValueError(f"Missing required stops: {missing}")

    for day_type in ("weekday", "holiday"):
        for direction in ("to_kyudai", "to_station"):
            bucket = schedules[day_type][direction]
            if bucket["tripCount"] < 20:
                raise ValueError(
                    f"Too few trips in {day_type}.{direction}: {bucket['tripCount']}"
                )
            if "九大学研都市駅" not in bucket["byStop"]:
                raise ValueError(
                    f"九大学研都市駅 missing from {day_type}.{direction}.byStop"
                )


def main() -> int:
    parser = argparse.ArgumentParser(description="Update Showa Bus Kyudai timetable JSON")
    parser.add_argument("--pdf", type=Path, help="Local PDF file path instead of downloading")
    parser.add_argument("--source-url", help="Override source URL metadata when using --pdf")
    parser.add_argument("--force", action="store_true", help="Force regeneration even if SHA256 matches")
    args = parser.parse_args()

    DATA_DIR.mkdir(parents=True, exist_ok=True)

    if args.pdf:
        pdf_bytes = args.pdf.read_bytes()
        source_url = args.source_url or discover_latest_pdf_url()
        pdf_path = args.pdf
    else:
        source_url = discover_latest_pdf_url()
        pdf_bytes = fetch_bytes(source_url)
        pdf_path = DATA_DIR / "_tmp_kyudai.pdf"
        pdf_path.write_bytes(pdf_bytes)

    pdf_sha256 = hashlib.sha256(pdf_bytes).hexdigest()

    if not args.force and META_PATH.exists() and TIMETABLE_PATH.exists():
        try:
            existing_meta = json.loads(META_PATH.read_text(encoding="utf-8"))
            if (
                existing_meta.get("pdf_sha256") == pdf_sha256
                and existing_meta.get("source_url") == source_url
            ):
                print("Timetable PDF is unchanged. Skipping update.")
                if not args.pdf and pdf_path.exists():
                    pdf_path.unlink()
                return 0
        except json.JSONDecodeError:
            pass

    try:
        timetable = build_timetable(pdf_path, source_url, pdf_sha256)
    finally:
        if not args.pdf and pdf_path.exists():
            pdf_path.unlink()

    TIMETABLE_PATH.write_text(
        json.dumps(timetable, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    meta_out = {
        "source_url": source_url,
        "pdf_sha256": pdf_sha256,
        "revision": timetable["meta"]["revision"],
        "updated_at": timetable["meta"]["updatedAt"],
        "stops_count": len(timetable["stopsOrder"]),
        "trips_summary": {
            f"{dt}.{dr}": timetable["schedules"][dt][dr]["tripCount"]
            for dt in ("weekday", "holiday")
            for dr in ("to_kyudai", "to_station")
        },
    }
    META_PATH.write_text(
        json.dumps(meta_out, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    print("Updated timetable.json and meta.json:")
    print(json.dumps(meta_out, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
