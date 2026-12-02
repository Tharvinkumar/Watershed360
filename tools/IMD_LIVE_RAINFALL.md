# Live IMD rainfall in the Planner

The Planner asks for a year range and checks IMD's live year list. Historical years are downloaded one at a time, clipped to the selected boundary, and shown as collapsed year cards with a monthly table and per-year CSV button. The current year card contains only the newest available daily reading, not a full-year total. The current daily product is provisional and may be revised. The historical archive and provisional live product are separate IMD products, so the Planner labels them separately.

Each grid cell is 0.25° (roughly 25–28 km). Area values are overlap-weighted estimates, not local rain-gauge readings or site suitability decisions. Original annual NetCDF files are cached on D: under the ignored `data/raw/imd` folder and are not committed to GitHub. Compact processed summaries for the exact selected boundary are saved to Supabase and restored when that area is selected again. The saved summaries can be passed into the rules-based Planner draft; this is not an LLM recommendation yet.

## Enable saved rainfall summaries in Supabase

Run `supabase/save_planner_rainfall_data.sql` in the Supabase SQL Editor after `setup_profiles.sql` and `setup_watershed_data.sql`. The migration creates private Planner-only tables protected by row-level security. It stores the selected boundary and processed yearly summaries, not raw NetCDF files. After it succeeds, refresh the Planner page; loaded year ranges will save automatically and return when the exact same boundary is selected.

## Start the local app

1. Stop an older `python -m http.server 8000` in the VS Code terminal with **Ctrl+C**.
2. In the VS Code terminal opened at `D:\GitHub\Watershed360`, install the rainfall-processing packages once:

   `python -m pip install -r tools/requirements-live.txt`

3. Start the app and keep this terminal open:

   `python serve_watershed360.py`

4. Open `http://localhost:8000/planner.html`, sign in, select an area boundary, enter **From year** and **To year**, then click **Check and load years**. Open any year card to see its data and download that year's CSV. Use **Download loaded range CSV** to save all available cards in one file. Missing or unavailable years are clearly marked. The current-year card shows the latest daily reading only.

The local endpoint checks IMD's published year list, downloads a selected annual NetCDF file when available, and clips it on the computer. It requests the latest daily grid for the current year. The source files are cached in `data/raw/imd`; the browser sends only compact processed area summaries to Supabase.

Data source: [IMD real-time daily rainfall download](https://imdpune.gov.in/cmpg/Realtimedata/Rainfall/Rain_Download.html).
