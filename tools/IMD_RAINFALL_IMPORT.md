# Prepare IMD rainfall for the selected Planner boundary

Watershed360 cannot ask IMD for a village-only file directly. IMD publishes yearly India-wide 0.25-degree NetCDF grids. This helper keeps only grid cells that overlap the selected boundary and creates a monthly area summary CSV for the Planner preview.

## Steps

1. In the Planner, select the area and click **Download selected boundary GeoJSON**.
2. Open the [IMD 0.25-degree rainfall page](https://imdpune.gov.in/cmpg/Griddata/Rainfall_25_NetCDF.html) and download the yearly NetCDF files for the years you need. Save them in a folder; do not put the large raw files in GitHub.
3. In PowerShell, from the Watershed360 folder, install the helper packages once:

   `python -m pip install -r tools/requirements-imd.txt`

4. Run the helper. Repeat `--netcdf` for each annual file:

   `python tools/prepare_imd_rainfall.py --boundary "Downloads\watershed360-boundary.geojson" --netcdf "Downloads\ind2015_rfp25.nc" --netcdf "Downloads\ind2016_rfp25.nc" --output "data\processed\imd-<area-name>-summary.csv"`

   Use the actual filenames and extension of the files you downloaded. If the script cannot identify the rainfall variable, add `--variable VARIABLE_NAME`.

5. In the Planner, select the same area and import `imd-area-summary.csv`.

The summary is a coarse grid estimate for the chosen boundary, not a precise measurement at a pond or dam site. Check the data period, overlapping cell count, and local rain-gauge records before technical design. Keep the original IMD files and the processed summary together with their source and year details for review.
