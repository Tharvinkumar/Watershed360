"""Serve Watershed360 locally and provide a boundary-clipped IMD live-rain API."""
from __future__ import annotations

import json
import math
import re
import struct
from datetime import date, datetime, timedelta
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlparse
from urllib.request import Request, urlopen

import xarray as xr
from shapely.geometry import box, shape
from tools.prepare_imd_rainfall import process_file


ROOT = Path(__file__).resolve().parent
IMD_URL = "https://imdpune.gov.in/cmpg/Realtimedata/Rainfall/rain.php"
IMD_ARCHIVE_PAGE = "https://imdpune.gov.in/cmpg/Griddata/Rainfall_25_NetCDF.html"
IMD_ARCHIVE_DOWNLOAD = "https://imdpune.gov.in/cmpg/Griddata/RF25.php"
N_COLS, N_ROWS = 135, 129
GRID_CELLS = N_COLS * N_ROWS
GRID_BYTES = GRID_CELLS * 4
WEST_CENTER, SOUTH_CENTER, STEP = 66.5, 6.5, 0.25
NO_DATA = -999.0
ARCHIVE_YEAR_CACHE: tuple[datetime, list[int]] | None = None


def get_imd_grid(day: date) -> bytes:
    encoded = f"rain={day:%d%m%Y}".encode("ascii")
    request = Request(
        IMD_URL,
        data=encoded,
        method="POST",
        headers={
            "Content-Type": "application/x-www-form-urlencoded",
            "User-Agent": "Watershed360/1.0 (local planner data preview)",
            "Origin": "https://imdpune.gov.in",
        },
    )
    with urlopen(request, timeout=45) as response:
        raw = response.read(GRID_BYTES + 8)
    # IMD's control file specifies a 135 x 129 float grid. Allow one leading
    # Fortran marker only when it yields the exact expected number of values.
    if len(raw) == GRID_BYTES + 4:
        raw = raw[4:]
    if len(raw) != GRID_BYTES:
        raise ValueError(f"IMD returned {len(raw):,} bytes; expected a complete {GRID_CELLS:,}-cell daily grid.")
    return raw


def summarize_boundary(raw: bytes, geometry_json: dict) -> dict:
    geometry = shape(geometry_json)
    if geometry.is_empty or geometry.geom_type not in ("Polygon", "MultiPolygon"):
        raise ValueError("The selected area must have a valid polygon boundary.")
    if not geometry.is_valid:
        geometry = geometry.buffer(0)
    if geometry.is_empty:
        raise ValueError("The selected boundary could not be used for rainfall clipping.")

    values = struct.unpack(f"<{GRID_CELLS}f", raw)
    min_x, min_y, max_x, max_y = geometry.bounds
    half_cell = STEP / 2
    first_col = max(0, math.floor((min_x - WEST_CENTER + half_cell) / STEP))
    last_col = min(N_COLS - 1, math.floor((max_x - WEST_CENTER + half_cell) / STEP))
    first_row = max(0, math.floor((min_y - SOUTH_CENTER + half_cell) / STEP))
    last_row = min(N_ROWS - 1, math.floor((max_y - SOUTH_CENTER + half_cell) / STEP))
    cells = []
    weighted_sum = 0.0
    total_weight = 0.0

    for row in range(first_row, last_row + 1):
        latitude = SOUTH_CENTER + row * STEP
        for col in range(first_col, last_col + 1):
            longitude = WEST_CENTER + col * STEP
            cell_shape = box(longitude - STEP / 2, latitude - STEP / 2,
                             longitude + STEP / 2, latitude + STEP / 2)
            overlap = geometry.intersection(cell_shape).area
            if overlap <= 0:
                continue
            value = float(values[row * N_COLS + col])
            if not math.isfinite(value) or value <= NO_DATA + 0.01 or value < 0:
                continue
            weight = overlap * math.cos(math.radians(latitude))
            weighted_sum += value * weight
            total_weight += weight
            cells.append({"latitude": round(latitude, 4), "longitude": round(longitude, 4), "rainfallMm": round(value, 2)})

    if not cells or total_weight <= 0:
        raise ValueError("IMD has no valid grid cells overlapping this boundary for the returned date.")
    cells.sort(key=lambda cell: (cell["latitude"], cell["longitude"]))
    return {
        "areaAverageMm": round(weighted_sum / total_weight, 2),
        "cellCount": len(cells),
        "cells": cells,
        "gridResolution": "0.25° (roughly 25–28 km per cell)",
        "source": "India Meteorological Department (IMD), provisional daily gridded rainfall",
        "note": "Area value is an overlap-weighted estimate from coarse grid cells, not a local rain-gauge measurement. IMD may revise provisional values.",
    }


def get_archive_years() -> list[int]:
    global ARCHIVE_YEAR_CACHE
    if ARCHIVE_YEAR_CACHE and datetime.now() - ARCHIVE_YEAR_CACHE[0] < timedelta(hours=6):
        return ARCHIVE_YEAR_CACHE[1]
    request = Request(IMD_ARCHIVE_PAGE, headers={"User-Agent": "Watershed360/1.0"})
    with urlopen(request, timeout=30) as response:
        page = response.read(2_000_000).decode("utf-8", errors="replace")
    years = sorted({int(value) for value in re.findall(r"<option\b[^>]*\bvalue\s*=\s*[\"']?([0-9]{4})", page, re.I)})
    if not years:
        raise ValueError("IMD did not provide its historical year list.")
    ARCHIVE_YEAR_CACHE = (datetime.now(), years)
    return years


def download_archive_year(year: int) -> Path:
    raw_dir = ROOT / "data" / "raw" / "imd"
    raw_dir.mkdir(parents=True, exist_ok=True)
    path = raw_dir / f"imd-rainfall-{year}.nc"
    if path.is_file() and path.stat().st_size > 1024:
        try:
            with xr.open_dataset(path, decode_times=True, engine="netcdf4") as dataset:
                if dataset.data_vars:
                    return path
        except Exception:
            path.unlink(missing_ok=True)
    request = Request(
        IMD_ARCHIVE_DOWNLOAD,
        data=urlencode({"RF25": str(year)}).encode("ascii"),
        method="POST",
        headers={"Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Watershed360/1.0", "Origin": "https://imdpune.gov.in"},
    )
    with urlopen(request, timeout=180) as response:
        raw = response.read(200_000_001)
    if len(raw) <= 1024 or len(raw) > 200_000_000:
        raise ValueError(f"IMD did not return a usable annual NetCDF file for {year}.")
    part = path.with_suffix(path.suffix + ".part")
    try:
        part.write_bytes(raw)
        with xr.open_dataset(part, decode_times=True, engine="netcdf4") as dataset:
            if not dataset.data_vars:
                raise ValueError(f"IMD's {year} file contains no rainfall variables.")
        part.replace(path)
    finally:
        if part.exists():
            part.unlink()
    return path


def summarize_archive_year(path: Path, year: int, geometry_json: dict) -> dict:
    geometry = shape(geometry_json)
    if geometry.is_empty or geometry.geom_type not in ("Polygon", "MultiPolygon"):
        raise ValueError("The selected area must have a valid polygon boundary.")
    if not geometry.is_valid:
        geometry = geometry.buffer(0)
    totals, daily_rates, cell_count, dx, dy = process_file(path, geometry, None)
    months = []
    for month in range(1, 13):
        total = totals.get((year, month))
        rates = daily_rates.get(month, [])
        months.append({
            "monthNumber": month,
            "meanMonthlyTotalMm": round(float(total), 2) if total is not None else None,
            "meanDailyRateMmPerDay": round(sum(rates) / len(rates), 3) if rates else None,
            "daysWithData": len(rates),
        })
    available_months = [row for row in months if row["meanMonthlyTotalMm"] is not None]
    if not available_months:
        raise ValueError(f"IMD has no valid rainfall values overlapping this area for {year}.")
    return {
        "year": year,
        "recordType": "historical_year",
        "source": "IMD long-period daily gridded rainfall (0.25°)",
        "gridResolution": f"{dx:g}° × {dy:g}° (roughly 25–28 km per cell)",
        "cellCount": cell_count,
        "monthsAvailable": len(available_months),
        "annualTotalMm": round(sum(row["meanMonthlyTotalMm"] for row in available_months), 2) if len(available_months) == 12 else None,
        "monthly": months,
        "note": "Monthly rainfall is area-weighted from overlapping grid cells. This coarse estimate is not a local gauge reading or a site suitability decision.",
        "cachedFile": path.name,
        "cachedFileMb": round(path.stat().st_size / (1024 * 1024), 1),
    }


def latest_live_summary(area_name: str, geometry: dict, required_year: int | None = None) -> dict:
    failures = []
    for offset in range(0, 8):
        observation_day = date.today() - timedelta(days=offset)
        if required_year and observation_day.year != required_year:
            break
        try:
            raw = get_imd_grid(observation_day)
            summary = summarize_boundary(raw, geometry)
            summary.update({"areaName": area_name, "date": observation_day.isoformat(), "year": observation_day.year, "recordType": "latest_daily"})
            return summary
        except (HTTPError, URLError, TimeoutError, ValueError) as error:
            failures.append(f"{observation_day:%d %b}: {error}")
    raise ValueError("No complete IMD daily grid was available for this year. " + (failures[-1] if failures else ""))


class WatershedHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def _send_json(self, status: int, document: dict) -> None:
        body = json.dumps(document, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if urlparse(self.path).path == "/api/imd/archive-years":
            try:
                self._send_json(200, {"years": get_archive_years(), "currentYear": date.today().year})
            except (HTTPError, URLError, TimeoutError, ValueError) as error:
                self._send_json(502, {"error": f"Could not check IMD's available historical years: {error}"})
            return
        super().do_GET()

    def do_POST(self) -> None:
        route = urlparse(self.path).path
        if route not in ("/api/imd/latest-rainfall", "/api/imd/rainfall-year"):
            self._send_json(404, {"error": "API route not found."})
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if size < 1 or size > 2_000_000:
                raise ValueError("Request body is empty or too large.")
            payload = json.loads(self.rfile.read(size).decode("utf-8"))
            area_name = str(payload.get("areaName") or "Selected area")[:120]
            geometry = payload.get("geometry")
            if not isinstance(geometry, dict):
                raise ValueError("Choose an area boundary in Planner first.")
            if route == "/api/imd/latest-rainfall":
                return self._send_json(200, latest_live_summary(area_name, geometry))

            try:
                year = int(payload.get("year"))
            except (TypeError, ValueError):
                raise ValueError("Enter a valid rainfall year.")
            if year < 1901 or year > date.today().year:
                raise ValueError(f"Choose a year from 1901 to {date.today().year}.")
            if year == date.today().year:
                try:
                    return self._send_json(200, latest_live_summary(area_name, geometry, required_year=year))
                except ValueError as error:
                    return self._send_json(404, {"available": False, "reason": "no_current_year_daily", "year": year, "error": f"IMD has not published a usable daily rainfall reading for {year} yet. {error}"})
            archive_years = get_archive_years()
            if year not in archive_years:
                return self._send_json(404, {"available": False, "reason": "not_listed", "year": year, "error": f"IMD's historical archive does not currently list {year}."})
            path = download_archive_year(year)
            try:
                summary = summarize_archive_year(path, year, geometry)
            except ValueError as error:
                return self._send_json(404, {"available": False, "reason": "no_area_data", "year": year, "error": f"The {year} IMD file is listed, but it has no usable rainfall values for this selected boundary. {error}"})
            summary["areaName"] = area_name
            return self._send_json(200, summary)
        except (UnicodeDecodeError, json.JSONDecodeError, TypeError, ValueError) as error:
            self._send_json(400, {"error": str(error)})
        except (HTTPError, URLError, TimeoutError, OSError, RuntimeError) as error:
            self._send_json(502, {"error": f"IMD rainfall could not be loaded: {error}"})
        except Exception as error:
            self._send_json(500, {"error": f"Could not process the IMD file: {error}"})

    def log_message(self, format: str, *args) -> None:
        print(f"[{datetime.now():%H:%M:%S}] {format % args}")


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", 8000), WatershedHandler)
    print("Watershed360 is serving at http://localhost:8000")
    print("Open http://localhost:8000/planner.html for the Planner.")
    print("Press Ctrl+C to stop the local server.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nWatershed360 server stopped.")
    finally:
        server.server_close()
