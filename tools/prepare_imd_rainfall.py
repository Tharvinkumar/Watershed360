"""Prepare an area-specific monthly summary from IMD 0.25-degree daily rainfall NetCDF."""
import argparse
import csv
import json
import math
from pathlib import Path

import numpy as np
import xarray as xr
from shapely.geometry import shape, box, mapping
from shapely.ops import unary_union


def find_name(names, candidates):
    lookup = {name.lower(): name for name in names}
    for candidate in candidates:
        if candidate in lookup:
            return lookup[candidate]
    return None


def load_boundary(path):
    document = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    if document.get("type") == "FeatureCollection":
        features = [f for f in document.get("features", []) if f.get("geometry")]
        if not features:
            raise ValueError("Boundary GeoJSON contains no geometry.")
        geometry = unary_union([shape(f["geometry"]) for f in features])
        properties = features[0].get("properties", {})
    elif document.get("type") == "Feature":
        geometry = shape(document["geometry"])
        properties = document.get("properties", {})
    else:
        geometry = shape(document)
        properties = {}
    if geometry.is_empty or geometry.geom_type not in ("Polygon", "MultiPolygon"):
        raise ValueError("Boundary must be a Polygon or MultiPolygon GeoJSON geometry.")
    return geometry, properties


def pick_rainfall_variable(ds, requested, time_dim, lat_dim, lon_dim):
    if requested:
        if requested not in ds.data_vars:
            raise ValueError(f"Variable {requested!r} was not found. Available: {', '.join(ds.data_vars)}")
        return requested
    required = {time_dim, lat_dim, lon_dim}
    matches = [name for name, var in ds.data_vars.items() if required.issubset(set(var.dims))]
    if len(matches) != 1:
        raise ValueError("Could not uniquely identify the rainfall variable. Re-run with --variable VARIABLE_NAME.")
    return matches[0]


def process_file(path, polygon, variable):
    with xr.open_dataset(path, decode_times=True) as ds:
        lat_name = find_name(list(ds.coords) + list(ds.variables), ("lat", "latitude"))
        lon_name = find_name(list(ds.coords) + list(ds.variables), ("lon", "longitude"))
        time_name = find_name(list(ds.coords) + list(ds.variables), ("time", "date"))
        if not (lat_name and lon_name and time_name):
            raise ValueError(f"{path}: expected latitude, longitude, and time coordinates.")
        lat_coord, lon_coord = ds[lat_name], ds[lon_name]
        if lat_coord.ndim != 1 or lon_coord.ndim != 1:
            raise ValueError(f"{path}: expected one-dimensional latitude and longitude coordinates.")
        lat_dim, lon_dim, time_dim = lat_coord.dims[0], lon_coord.dims[0], ds[time_name].dims[0]
        rain_name = pick_rainfall_variable(ds, variable, time_dim, lat_dim, lon_dim)
        rain = ds[rain_name]
        for dim in list(rain.dims):
            if dim not in (time_dim, lat_dim, lon_dim):
                if rain.sizes[dim] != 1:
                    raise ValueError(f"{path}: unexpected non-singleton dimension {dim!r}.")
                rain = rain.isel({dim: 0})
        values = np.asarray(rain.transpose(time_dim, lat_dim, lon_dim).values, dtype="float64")
        latitudes = np.asarray(lat_coord.values, dtype="float64")
        longitudes = np.asarray(lon_coord.values, dtype="float64")
        if len(latitudes) < 2 or len(longitudes) < 2:
            raise ValueError(f"{path}: grid must contain at least two rows and columns.")
        dy = float(np.median(np.abs(np.diff(np.sort(latitudes)))))
        dx = float(np.median(np.abs(np.diff(np.sort(longitudes)))))
        if not (0 < dy < 2 and 0 < dx < 2):
            raise ValueError(f"{path}: could not determine rainfall grid spacing.")
        lat_ids, lon_ids, weights = [], [], []
        minx, miny, maxx, maxy = polygon.bounds
        for i, lat in enumerate(latitudes):
            if lat + dy / 2 < miny or lat - dy / 2 > maxy:
                continue
            for j, lon in enumerate(longitudes):
                if lon + dx / 2 < minx or lon - dx / 2 > maxx:
                    continue
                cell = box(lon - dx / 2, lat - dy / 2, lon + dx / 2, lat + dy / 2)
                overlap = polygon.intersection(cell).area * max(0.0, math.cos(math.radians(lat)))
                if overlap > 0:
                    lat_ids.append(i)
                    lon_ids.append(j)
                    weights.append(overlap)
        if not weights:
            raise ValueError(f"{path}: no IMD grid cells overlap the selected boundary. Check CRS and coordinates.")
        cell_values = values[:, lat_ids, lon_ids]
        for key in ("_FillValue", "missing_value"):
            nodata = rain.attrs.get(key)
            if nodata is not None:
                cell_values[cell_values == float(nodata)] = np.nan
        cell_values[(cell_values < 0) | ~np.isfinite(cell_values)] = np.nan
        weight_array = np.asarray(weights, dtype="float64")
        valid = np.isfinite(cell_values)
        numerator = np.nansum(cell_values * weight_array[None, :], axis=1)
        denominator = np.sum(valid * weight_array[None, :], axis=1)
        daily_area_mean = np.divide(numerator, denominator, out=np.full_like(numerator, np.nan), where=denominator > 0)
        years = np.asarray(ds[time_name].dt.year.values, dtype="int32")
        months = np.asarray(ds[time_name].dt.month.values, dtype="int8")
        totals, daily_rates = {}, {}
        days_in_month, valid_days_in_month = {}, {}
        for year, month, value in zip(years, months, daily_area_mean):
            month_key = (int(year), int(month))
            days_in_month[month_key] = days_in_month.get(month_key, 0) + 1
            if np.isfinite(value):
                key = month_key
                totals[key] = totals.get(key, 0.0) + float(value)
                valid_days_in_month[key] = valid_days_in_month.get(key, 0) + 1
                daily_rates.setdefault(int(month), []).append(float(value))
        for key, expected_days in days_in_month.items():
            # Do not count a partial month as a complete monthly total.
            if valid_days_in_month.get(key, 0) != expected_days:
                totals.pop(key, None)
        return totals, daily_rates, len(weights), dx, dy


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--netcdf", action="append", required=True, help="IMD yearly NetCDF path; repeat once per year")
    parser.add_argument("--boundary", required=True, help="GeoJSON boundary downloaded from Watershed360")
    parser.add_argument("--output", required=True, help="Output monthly summary CSV")
    parser.add_argument("--variable", help="Rainfall variable name, if it cannot be detected automatically")
    args = parser.parse_args()
    polygon, properties = load_boundary(args.boundary)
    monthly_totals, daily_rates = {}, {}
    grid_cells, dx, dy = 0, None, None
    for filename in args.netcdf:
        totals, rates, cells, file_dx, file_dy = process_file(filename, polygon, args.variable)
        monthly_totals.update(totals)
        for month, values in rates.items():
            daily_rates.setdefault(month, []).extend(values)
        grid_cells = max(grid_cells, cells)
        dx, dy = file_dx, file_dy
    name = str(properties.get("name") or "Selected area")
    area_type = str(properties.get("area_type") or "area")
    formatted = str(properties.get("formatted") or "")
    years_available = [year for year, _ in monthly_totals]
    output = Path(args.output)
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("w", newline="", encoding="utf-8-sig") as handle:
        for key, value in [
            ("format", "watershed360_imd_area_summary_v1"),
            ("source", "IMD daily gridded rainfall 0.25 degree"),
            ("area_name", name), ("area_type", area_type), ("area_formatted", formatted),
            ("start_year", min(years_available)), ("end_year", max(years_available)),
            ("grid_cells", grid_cells), ("grid_spacing_degrees", f"{dx:g} x {dy:g}"),
            ("aggregation", "daily rainfall averaged across intersecting cells weighted by polygon-cell overlap; monthly totals include only complete months"),
            ("note", "Coarse area estimate; not a site measurement or engineering suitability result"),
        ]:
            handle.write("# " + key + "=" + json.dumps(value, ensure_ascii=False) + "\n")
        writer = csv.writer(handle)
        writer.writerow(["month", "mean_monthly_total_mm", "mean_daily_rate_mm_day", "years_with_data"])
        for month in range(1, 13):
            totals = [value for (year, m), value in monthly_totals.items() if m == month]
            rates = daily_rates.get(month, [])
            writer.writerow([month, f"{np.mean(totals):.4f}" if totals else "", f"{np.mean(rates):.4f}" if rates else "", len(totals)])
    print(f"Created {output} for {name} using {grid_cells} overlapping IMD grid cells and years {min(years_available)}–{max(years_available)}.")


if __name__ == "__main__":
    main()
