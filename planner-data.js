// Load boundary-scoped historical and latest daily IMD rainfall for Planner.
const rainfallStatus = document.querySelector("#rainfall-data-source-status");
const rainfallPanel = document.querySelector("#rainfall-preview");
const rainfallCaption = document.querySelector("#rainfall-preview-caption");
const rainfallContent = document.querySelector("#rainfall-preview-content");
const rainfallDownloadButton = document.querySelector("#download-area-rainfall-csv");
const areaRainfallButton = document.querySelector("#load-area-rainfall");
const boundaryDownloadButton = document.querySelector("#download-area-boundary");
const rainfallFileInput = document.querySelector("#imd-rainfall-file");
const liveRainfallButton = document.querySelector("#load-live-imd-rainfall");
const liveRainfallDownloadButton = document.querySelector("#download-live-imd-csv");
const liveRainfallStatus = document.querySelector("#live-rainfall-status");
const liveRainfallPreview = document.querySelector("#live-rainfall-preview");
const startYearInput = document.querySelector("#rainfall-start-year");
const endYearInput = document.querySelector("#rainfall-end-year");
const loadYearRangeButton = document.querySelector("#load-imd-year-range");
const downloadYearRangeButton = document.querySelector("#download-imd-year-range");
const yearRangeStatus = document.querySelector("#imd-year-range-status");
const rainfallPersistenceStatus = document.querySelector("#imd-persistence-status");
const yearFiles = document.querySelector("#rainfall-year-files");
let rainfallArea = null;
let rainfallRows = [];
let rainfallSummary = null;
let rainfallCsvText = "";
let rainfallAutoSelected = false;
let rainfallRequest = 0;
let liveRainfall = null;
let liveRainfallRequest = 0;
let rainfallYearSummaries = [];
let rainfallYearRequest = 0;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const currentRainfallYear = new Date().getFullYear();
startYearInput.max = String(currentRainfallYear);
endYearInput.max = String(currentRainfallYear);
startYearInput.value = String(Math.max(1901, currentRainfallYear - 4));
endYearInput.value = String(currentRainfallYear);
function rainfallNode(tag, text, className = "") {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) element.className = className;
  return element;
}
function normalizedRainfallName(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
function canonicalJson(value) {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalJson(value[key])]));
  }
  return value;
}
async function rainfallBoundaryHash(area = rainfallArea) {
  if (!area?.feature?.geometry || !window.crypto?.subtle) throw new Error("Secure browser hashing is unavailable; open the site over HTTPS or localhost.");
  const bytes = new TextEncoder().encode(JSON.stringify(canonicalJson(area.feature.geometry)));
  const digest = await window.crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
function rainfallPersistenceClient() {
  return window.watershedSupabase || null;
}
async function persistRainfallYearSummaries(area, summaries) {
  const client = rainfallPersistenceClient();
  if (!client || !summaries.length) return { saved: false, reason: "Supabase client is unavailable." };
  const { data: sessionData, error: sessionError } = await client.auth.getSession();
  if (sessionError || !sessionData?.session) return { saved: false, reason: "Sign in to the Planner account to save rainfall data." };
  const boundaryHash = await rainfallBoundaryHash(area);
  const geometry = area.feature.geometry;
  const { error: areaError } = await client.from("planner_rainfall_areas").upsert({
    boundary_hash: boundaryHash,
    area_name: area.name || "Selected area",
    area_type: area.type || "area",
    boundary_geojson: geometry,
    boundary_source: area.source || "",
    radius_km: area.radiusKm || null,
  }, { onConflict: "boundary_hash" });
  if (areaError) throw areaError;
  const rows = summaries.map((data) => ({
    boundary_hash: boundaryHash,
    data_year: Number(data.year),
    record_type: data.recordType,
    observation_date: data.recordType === "latest_daily" ? data.date : null,
    source: data.source || "India Meteorological Department (IMD)",
    grid_resolution: data.gridResolution || "",
    cell_count: Number(data.cellCount || 0),
    summary: data,
    cached_file_name: data.cachedFile || data.cachedFileName || "",
    cached_file_mb: Number.isFinite(Number(data.cachedFileMb)) ? Number(data.cachedFileMb) : null,
  }));
  const { error } = await client.from("planner_rainfall_years").upsert(rows, { onConflict: "boundary_hash,data_year,record_type" });
  if (error) throw error;
  return { saved: true, count: rows.length };
}
async function restoreRainfallYearSummaries(area) {
  const client = rainfallPersistenceClient();
  if (!client || !area?.feature?.geometry) return;
  const requestId = rainfallYearRequest;
  rainfallPersistenceStatus.textContent = "Checking Supabase for saved rainfall summaries for this boundary…";
  try {
    const boundaryHash = await rainfallBoundaryHash(area);
    const { data, error } = await client.from("planner_rainfall_years")
      .select("data_year, record_type, observation_date, summary, updated_at")
      .eq("boundary_hash", boundaryHash)
      .order("data_year", { ascending: true });
    if (error) throw error;
    if (requestId !== rainfallYearRequest || rainfallArea !== area) return;
    if (!data?.length) {
      rainfallPersistenceStatus.textContent = "No saved rainfall summaries for this exact boundary yet. Load a year range to calculate and save them.";
      return;
    }
    rainfallYearSummaries = data.map((row) => ({ ...row.summary, areaName: area.name, savedInDatabase: true }));
    yearFiles.replaceChildren();
    for (const summary of rainfallYearSummaries) {
      const card = createYearFileCard(summary.year);
      setYearFileCard(card, summary.recordType === "latest_daily" ? `Saved · ${summary.date}` : "Saved in Supabase", summary);
    }
    yearFiles.hidden = false;
    const years = rainfallYearSummaries.map((item) => item.year);
    const fromYear = Math.min(...years), toYear = Math.max(...years);
    window.watershedPlannerRainfallYears = rainfallYearSummaries;
    window.dispatchEvent(new CustomEvent("watershed:planner-rainfall-years", { detail: {
      fromYear, toYear, years: rainfallYearSummaries,
      statuses: rainfallYearSummaries.map((item) => ({ year: item.year, status: "loaded", saved: true })),
    } }));
    downloadYearRangeButton.disabled = false;
    markRainfallDatasetSelected();
    yearRangeStatus.textContent = `${rainfallYearSummaries.length} saved IMD year summaries loaded for ${area.name}. Open a year to see its values or download its CSV.`;
    rainfallStatus.textContent = `${rainfallYearSummaries.length} saved IMD year entries available for ${area.name}.`;
    rainfallPersistenceStatus.textContent = "Saved summaries restored from Supabase. Original IMD NetCDF files remain in the local D: data/raw/imd cache.";
  } catch (error) {
    if (requestId !== rainfallYearRequest || rainfallArea !== area) return;
    const message = String(error.message || error);
    rainfallPersistenceStatus.textContent = /planner_rainfall_(areas|years)|does not exist|schema cache/i.test(message)
      ? "Rainfall summaries are not saved yet. Run supabase/save_planner_rainfall_data.sql in Supabase SQL Editor, then refresh."
      : `Could not restore saved rainfall summaries: ${message}`;
  }
}
function clearRainfallSummary() {
  rainfallRows = [];
  rainfallSummary = null;
  rainfallCsvText = "";
  window.watershedPlannerRainfallSummary = null;
  window.dispatchEvent(new CustomEvent("watershed:planner-rainfall", { detail: null }));
  rainfallPanel.hidden = true;
  rainfallContent.replaceChildren();
  rainfallDownloadButton.disabled = true;
  if (rainfallAutoSelected) {
    const choice = document.querySelector('input[name="planning_data_sources"][value="rainfall"]');
    if (choice) choice.checked = false;
    rainfallAutoSelected = false;
  }
}
function setRainfallArea(area) {
  rainfallRequest += 1;
  rainfallArea = area || null;
  clearRainfallSummary();
  clearLiveRainfall();
  clearRainfallYearFiles();
  rainfallFileInput.value = "";
  const hasPolygon = ["Polygon", "MultiPolygon"].includes(rainfallArea?.feature?.geometry?.type);
  boundaryDownloadButton.disabled = !hasPolygon;
  rainfallFileInput.disabled = !hasPolygon;
  areaRainfallButton.disabled = !hasPolygon;
  liveRainfallButton.disabled = !hasPolygon;
  startYearInput.disabled = !hasPolygon;
  endYearInput.disabled = !hasPolygon;
  loadYearRangeButton.disabled = !hasPolygon;
  areaRainfallButton.textContent = "Show rainfall data for this area";
  rainfallStatus.textContent = rainfallArea
    ? "Boundary selected · show its prepared IMD rainfall summary"
    : "Choose an area first";
  rainfallPersistenceStatus.textContent = rainfallArea
    ? "Rainfall summaries can be saved to Supabase after loading. Raw IMD files stay in the local data/raw/imd cache."
    : "Choose an area to check for saved rainfall summaries.";
  liveRainfallStatus.textContent = rainfallArea
    ? `Selected ${rainfallArea.name}. Use the year range to load historical files and the current year's latest daily value.`
    : "Live data needs the Watershed360 Python server running. It uses IMD's latest available daily grid; those provisional values can be revised.";
  if (hasPolygon) restoreRainfallYearSummaries(rainfallArea);
}
function clearRainfallYearFiles() {
  rainfallYearRequest += 1;
  rainfallYearSummaries = [];
  window.watershedPlannerRainfallYears = [];
  yearFiles.replaceChildren();
  yearFiles.hidden = true;
  downloadYearRangeButton.disabled = true;
  window.dispatchEvent(new CustomEvent("watershed:planner-rainfall-years", { detail: [] }));
}
function markRainfallDatasetSelected() {
  const choice = document.querySelector('input[name="planning_data_sources"][value="rainfall"]');
  if (choice && !choice.checked) { choice.checked = true; rainfallAutoSelected = true; }
}
function clearLiveRainfall() {
  liveRainfallRequest += 1;
  liveRainfall = null;
  window.watershedPlannerLiveRainfall = null;
  liveRainfallPreview.hidden = true;
  liveRainfallPreview.replaceChildren();
  liveRainfallDownloadButton.disabled = true;
  window.dispatchEvent(new CustomEvent("watershed:planner-live-rainfall", { detail: null }));
}
function exportAreaBoundary() {
  if (!rainfallArea?.feature?.geometry) return;
  const feature = {
    type: "Feature",
    properties: {
      name: rainfallArea.name || "Selected area",
      area_type: rainfallArea.type || "area",
      formatted: rainfallArea.formatted || "",
      boundary_source: rainfallArea.source || "",
      geometry_accuracy: rainfallArea.geometryAccuracy || "",
      radius_km: rainfallArea.radiusKm || null,
    },
    geometry: rainfallArea.feature.geometry,
  };
  const blob = new Blob([JSON.stringify(feature, null, 2)], { type: "application/geo+json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "watershed360-boundary-" + normalizedRainfallName(rainfallArea.name).replaceAll(" ", "-") + ".geojson";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function readMetaValue(value) {
  try { return JSON.parse(value); } catch { return value; }
}
function parseImdCsv(text) {
  const metadata = {};
  const dataLines = [];
  for (const line of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (line.startsWith("# ")) {
      const splitAt = line.indexOf("=");
      if (splitAt > 2) metadata[line.slice(2, splitAt)] = readMetaValue(line.slice(splitAt + 1));
    } else if (line.trim()) dataLines.push(line);
  }
  if (metadata.format !== "watershed360_imd_area_summary_v1") throw new Error("This is not a Watershed360 IMD area-summary CSV. Follow the import guide to prepare it.");
  if (!String(metadata.source || "").startsWith("IMD daily gridded rainfall")) throw new Error("The summary metadata does not identify IMD as its source.");
  if (!Number.isInteger(Number(metadata.start_year)) || !Number.isInteger(Number(metadata.end_year)) || Number(metadata.start_year) > Number(metadata.end_year)) {
    throw new Error("The IMD summary is missing a valid year range.");
  }
  const header = dataLines.shift()?.split(",").map((item) => item.trim());
  const index = Object.fromEntries((header || []).map((name, i) => [name, i]));
  for (const field of ["month", "mean_monthly_total_mm", "mean_daily_rate_mm_day", "years_with_data"]) {
    if (!(field in index)) throw new Error("The CSV is missing the required " + field + " column.");
  }
  const numeric = (value) => value?.trim() ? Number(value) : Number.NaN;
  const monthly = dataLines.map((line) => line.split(",")).map((cells) => ({
    monthNumber: numeric(cells[index.month]),
    meanMonthlyTotalMm: numeric(cells[index.mean_monthly_total_mm]),
    meanDailyRateMmPerDay: numeric(cells[index.mean_daily_rate_mm_day]),
    yearsWithData: numeric(cells[index.years_with_data]),
  })).filter((row) => row.monthNumber >= 1 && row.monthNumber <= 12 && Number.isFinite(row.meanMonthlyTotalMm));
  if (!monthly.length) throw new Error("The file has no valid monthly rainfall values.");
  monthly.sort((a, b) => a.monthNumber - b.monthNumber);
  monthly.forEach((row) => { row.month = MONTHS[row.monthNumber - 1]; });
  return { metadata, monthly };
}
function renderRainfallChart(monthly) {
  const ns = "http://www.w3.org/2000/svg";
  const width = 760, height = 250, left = 48, right = 14, top = 18, bottom = 38;
  const plotWidth = width - left - right, plotHeight = height - top - bottom;
  const max = Math.max(1, ...monthly.map((item) => item.meanMonthlyTotalMm));
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Average monthly IMD rainfall for the selected boundary, in millimeters");
  svg.classList.add("rainfall-chart");
  const axis = document.createElementNS(ns, "path");
  axis.setAttribute("d", `M ${left} ${top} V ${top + plotHeight} H ${width - right}`);
  axis.setAttribute("fill", "none"); axis.setAttribute("stroke", "#9aada5"); axis.setAttribute("stroke-width", "1"); svg.append(axis);
  const gap = 8, barWidth = (plotWidth - gap * 11) / 12;
  for (let i = 0; i < monthly.length; i += 1) {
    const item = monthly[i], barHeight = Math.max(1, item.meanMonthlyTotalMm / max * (plotHeight - 18));
    const rect = document.createElementNS(ns, "rect");
    rect.setAttribute("x", String(left + i * (barWidth + gap))); rect.setAttribute("y", String(top + plotHeight - barHeight));
    rect.setAttribute("width", String(barWidth)); rect.setAttribute("height", String(barHeight)); rect.setAttribute("rx", "3"); rect.setAttribute("fill", "#087967");
    const title = document.createElementNS(ns, "title"); title.textContent = item.month + ": " + item.meanMonthlyTotalMm.toFixed(1) + " mm/month"; rect.append(title); svg.append(rect);
    const label = document.createElementNS(ns, "text"); label.setAttribute("x", String(left + i * (barWidth + gap) + barWidth / 2));
    label.setAttribute("y", String(height - 13)); label.setAttribute("text-anchor", "middle"); label.setAttribute("font-size", "11"); label.setAttribute("fill", "#36595b"); label.textContent = item.month.slice(0, 3); svg.append(label);
  }
  const unit = document.createElementNS(ns, "text"); unit.setAttribute("x", "5"); unit.setAttribute("y", "13"); unit.setAttribute("font-size", "11"); unit.setAttribute("fill", "#536d65"); unit.textContent = "mm/month"; svg.append(unit);
  return svg;
}
function renderImdSummary(parsed) {
  const { metadata, monthly } = parsed;
  rainfallSummary = {
    areaName: String(metadata.area_name), areaType: String(metadata.area_type), areaFormatted: String(metadata.area_formatted || ""),
    startYear: Number(metadata.start_year), endYear: Number(metadata.end_year), gridCells: Number(metadata.grid_cells),
    gridSpacingDegrees: String(metadata.grid_spacing_degrees || "0.25 degrees"), aggregation: String(metadata.aggregation || ""), monthly,
  };
  window.watershedPlannerRainfallSummary = rainfallSummary;
  const choice = document.querySelector('input[name="planning_data_sources"][value="rainfall"]');
  if (choice && !choice.checked) { choice.checked = true; rainfallAutoSelected = true; }
  rainfallRows = monthly;
  rainfallPanel.hidden = false;
  rainfallStatus.textContent = `Loaded for ${rainfallSummary.areaName} · ${rainfallSummary.gridCells} overlapping cells · chart below`;
  rainfallCaption.textContent = `${rainfallSummary.areaName} · IMD daily gridded rainfall, ${rainfallSummary.startYear}–${rainfallSummary.endYear}. Monthly totals are averaged across years and weighted by grid-cell overlap with this selected boundary. Grid spacing: ${rainfallSummary.gridSpacingDegrees}.`;
  rainfallContent.replaceChildren();
  const chart = document.createElement("div"); chart.className = "rainfall-chart-wrap"; chart.append(renderRainfallChart(monthly)); rainfallContent.append(chart);
  const table = document.createElement("table"); table.className = "rainfall-summary-table";
  const head = document.createElement("thead"), headRow = document.createElement("tr");
  for (const label of ["Month", "Mean monthly rainfall (mm)", "Mean daily rate (mm/day)", "Years with data"]) headRow.append(rainfallNode("th", label));
  head.append(headRow); const body = document.createElement("tbody");
  for (const row of monthly) {
    const tr = document.createElement("tr");
    tr.append(rainfallNode("td", row.month), rainfallNode("td", row.meanMonthlyTotalMm.toFixed(1)),
      rainfallNode("td", Number.isFinite(row.meanDailyRateMmPerDay) ? row.meanDailyRateMmPerDay.toFixed(2) : "—"), rainfallNode("td", String(row.yearsWithData)));
    body.append(tr);
  }
  table.append(head, body); rainfallContent.append(table);
  rainfallContent.append(rainfallNode("p", `Source: ${metadata.source}. ${metadata.note}. Aggregation: ${metadata.aggregation}. This coarse gridded estimate is not a local rain-gauge measurement or a construction-site suitability result.`, "rainfall-source-note"));
  rainfallDownloadButton.disabled = false;
  areaRainfallButton.textContent = "View rainfall chart and table below";
  rainfallPanel.scrollIntoView({ behavior: "smooth", block: "start" });
  window.dispatchEvent(new CustomEvent("watershed:planner-rainfall", { detail: rainfallSummary }));
}
function validateSummaryArea(metadata) {
  if (normalizedRainfallName(metadata.area_name) !== normalizedRainfallName(rainfallArea.name) || String(metadata.area_type) !== String(rainfallArea.type)) {
    throw new Error(`Prepared data is for ${metadata.area_name} (${metadata.area_type}), but the selected area is ${rainfallArea.name} (${rainfallArea.type}).`);
  }
  if (metadata.area_formatted && rainfallArea.formatted && normalizedRainfallName(metadata.area_formatted) !== normalizedRainfallName(rainfallArea.formatted)) {
    throw new Error("The saved rainfall summary does not match this exact selected boundary. Download and process this boundary first.");
  }
}
async function showRainfallForArea() {
  if (!rainfallArea) return;
  if (rainfallSummary) {
    rainfallPanel.scrollIntoView({ behavior: "smooth", block: "start" });
    return;
  }
  const requestId = ++rainfallRequest;
  areaRainfallButton.disabled = true;
  areaRainfallButton.textContent = "Loading area data…";
  rainfallStatus.textContent = "Finding the saved IMD summary for this boundary…";
  clearRainfallSummary();
  try {
    const areaSlug = normalizedRainfallName(rainfallArea.name).replaceAll(" ", "-");
    const response = await fetch(`data/processed/imd-${areaSlug}-summary.csv`, { cache: "no-store" });
    if (!response.ok) throw new Error("There is no prepared IMD summary for this area yet. Download its boundary, process the IMD yearly file, then import that area's CSV.");
    const text = await response.text();
    if (requestId !== rainfallRequest) return;
    const parsed = parseImdCsv(text);
    validateSummaryArea(parsed.metadata);
    rainfallCsvText = text;
    renderImdSummary(parsed);
  } catch (error) {
    if (requestId !== rainfallRequest) return;
    rainfallPanel.hidden = false;
    rainfallContent.replaceChildren(rainfallNode("p", error.message, "field-error"));
    rainfallStatus.textContent = "Area data not available yet";
  } finally {
    if (requestId === rainfallRequest) {
      areaRainfallButton.disabled = !rainfallArea?.feature?.geometry;
      areaRainfallButton.textContent = rainfallSummary ? "View rainfall chart and table below" : "Show rainfall data for this area";
    }
  }
}
async function importImdSummary() {
  const file = rainfallFileInput.files?.[0];
  if (!file || !rainfallArea) return;
  clearRainfallSummary();
  try {
    const text = await file.text();
    const parsed = parseImdCsv(text);
    const { metadata } = parsed;
    validateSummaryArea(metadata);
    rainfallCsvText = text;
    renderImdSummary(parsed);
  } catch (error) {
    rainfallPanel.hidden = false;
    rainfallContent.replaceChildren(rainfallNode("p", error.message, "field-error"));
    rainfallStatus.textContent = "Import failed · check area and file";
  }
}
function downloadRainfallCsv() {
  if (!rainfallCsvText || !rainfallSummary) return;
  const blob = new Blob([rainfallCsvText], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob), link = document.createElement("a"); link.href = url;
  link.download = "watershed360-imd-" + normalizedRainfallName(rainfallSummary.areaName).replaceAll(" ", "-") + "-summary.csv";
  link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function downloadLiveRainfallCsv() {
  if (!liveRainfall) return;
  const quote = (value) => '"' + String(value ?? "").replace(/"/g, '""') + '"';
  const rows = [
    ["date", "area", "source", "grid_resolution", "area_weighted_rainfall_mm", "cell_latitude", "cell_longitude", "cell_rainfall_mm"],
    ...liveRainfall.cells.map((cell) => [liveRainfall.date, liveRainfall.areaName, liveRainfall.source, liveRainfall.gridResolution, liveRainfall.areaAverageMm, cell.latitude, cell.longitude, cell.rainfallMm]),
  ];
  const csv = rows.map((row) => row.map(quote).join(",")).join("\r\n");
  const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob), link = document.createElement("a");
  link.href = url;
  link.download = "watershed360-imd-live-" + normalizedRainfallName(liveRainfall.areaName).replaceAll(" ", "-") + "-" + liveRainfall.date + ".csv";
  link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function renderLiveRainfall(data) {
  liveRainfall = data;
  window.watershedPlannerLiveRainfall = data;
  liveRainfallPreview.replaceChildren();
  const heading = rainfallNode("h3", `IMD daily rainfall · ${data.areaName}`);
  const summary = rainfallNode("p", `Observation date: ${data.date} · Area-weighted estimate: ${Number(data.areaAverageMm).toFixed(2)} mm/day · ${data.cellCount} overlapping grid cells.`);
  const note = rainfallNode("p", `${data.source}. Grid: ${data.gridResolution}. ${data.note}`, "rainfall-source-note");
  const table = document.createElement("table"); table.className = "rainfall-summary-table";
  const head = document.createElement("thead"), headRow = document.createElement("tr");
  for (const label of ["Grid center latitude", "Grid center longitude", "Rainfall (mm/day)"]) headRow.append(rainfallNode("th", label));
  head.append(headRow);
  const body = document.createElement("tbody");
  for (const cell of data.cells) {
    const row = document.createElement("tr");
    row.append(rainfallNode("td", Number(cell.latitude).toFixed(4)), rainfallNode("td", Number(cell.longitude).toFixed(4)), rainfallNode("td", Number(cell.rainfallMm).toFixed(2)));
    body.append(row);
  }
  table.append(head, body);
  liveRainfallPreview.append(heading, summary, note, table);
  liveRainfallPreview.hidden = false;
  liveRainfallDownloadButton.disabled = false;
  rainfallStatus.textContent = `Live IMD data loaded for ${data.areaName} · ${data.date} · ${data.cellCount} grid cells`;
  liveRainfallStatus.textContent = `Latest available IMD observation: ${data.date}. The result uses only grid cells that overlap the selected boundary.`;
  window.dispatchEvent(new CustomEvent("watershed:planner-live-rainfall", { detail: data }));
}
function createYearFileCard(year) {
  const details = document.createElement("details");
  details.className = "rainfall-year-card";
  const summary = document.createElement("summary");
  const label = rainfallNode("strong", String(year));
  const badge = rainfallNode("span", "Waiting", "rainfall-year-badge");
  summary.append(label, badge);
  const body = document.createElement("div"); body.className = "rainfall-year-card-body";
  details.append(summary, body);
  details.addEventListener("toggle", () => {
    if (details.open) for (const other of yearFiles.querySelectorAll("details[open]")) if (other !== details) other.open = false;
  });
  yearFiles.append(details);
  return { details, label, badge, body };
}
function setYearFileCard(card, state, data = null, message = "") {
  card.badge.textContent = state;
  card.body.replaceChildren();
  if (!data) {
    card.body.append(rainfallNode("p", message || state, state === "Not available at IMD" ? "rainfall-year-unavailable" : ""));
    return;
  }
  card.body.append(rainfallNode("p", data.recordType === "latest_daily"
    ? `Latest available daily reading: ${data.date}. IMD does not provide a completed historical year file for the current year yet.`
    : `${data.monthsAvailable}/12 complete monthly totals · ${data.cellCount} overlapping grid cells${data.savedInDatabase ? " · summary restored from Supabase" : ` · ${data.cachedFileMb} MB raw IMD file cached on this computer`}.`));
  if (data.recordType === "latest_daily") {
    card.body.append(rainfallNode("p", `Area-weighted rainfall: ${Number(data.areaAverageMm).toFixed(2)} mm/day · ${data.gridResolution}. ${data.note}`, "rainfall-source-note"));
    const table = document.createElement("table"); table.className = "rainfall-summary-table";
    const head = document.createElement("thead"), row = document.createElement("tr");
    for (const title of ["Grid center latitude", "Grid center longitude", "Rainfall (mm/day)"]) row.append(rainfallNode("th", title));
    head.append(row); const tbody = document.createElement("tbody");
    for (const cell of data.cells) {
      const tr = document.createElement("tr");
      tr.append(rainfallNode("td", Number(cell.latitude).toFixed(4)), rainfallNode("td", Number(cell.longitude).toFixed(4)), rainfallNode("td", Number(cell.rainfallMm).toFixed(2)));
      tbody.append(tr);
    }
    table.append(head, tbody); card.body.append(table);
  } else {
    const table = document.createElement("table"); table.className = "rainfall-summary-table";
    const head = document.createElement("thead"), row = document.createElement("tr");
    for (const title of ["Month", "Rainfall total (mm)", "Daily average (mm/day)", "Days with data"]) row.append(rainfallNode("th", title));
    head.append(row); const tbody = document.createElement("tbody");
    for (const month of data.monthly) {
      const tr = document.createElement("tr");
      tr.append(rainfallNode("td", MONTHS[month.monthNumber - 1]), rainfallNode("td", month.meanMonthlyTotalMm == null ? "Not available" : Number(month.meanMonthlyTotalMm).toFixed(2)), rainfallNode("td", month.meanDailyRateMmPerDay == null ? "—" : Number(month.meanDailyRateMmPerDay).toFixed(2)), rainfallNode("td", String(month.daysWithData)));
      tbody.append(tr);
    }
    table.append(head, tbody); card.body.append(table);
    card.body.append(rainfallNode("p", `${data.source}. ${data.note}`, "rainfall-source-note"));
  }
  const download = document.createElement("button");
  download.type = "button"; download.className = "button button-outline"; download.textContent = `Download ${data.year} CSV`;
  download.addEventListener("click", () => downloadRainfallYearCsv(data));
  card.body.append(download);
}
function rainfallYearCsvRows(data) {
  const header = ["record_type", "area_name", "year", "observation_date", "month", "monthly_total_mm", "mean_daily_rate_mm_day", "area_weighted_daily_mean_mm", "cell_latitude", "cell_longitude", "cell_rainfall_mm", "grid_cells", "grid_resolution", "source"];
  const rows = data.recordType === "latest_daily"
    ? data.cells.map((cell) => ["latest_daily_grid_cell", data.areaName || rainfallArea?.name, data.year, data.date, "", "", "", data.areaAverageMm, cell.latitude, cell.longitude, cell.rainfallMm, data.cellCount, data.gridResolution, data.source])
    : data.monthly.map((month) => ["historical_month", data.areaName || rainfallArea?.name, data.year, "", MONTHS[month.monthNumber - 1], month.meanMonthlyTotalMm ?? "", month.meanDailyRateMmPerDay ?? "", "", "", "", "", data.cellCount, data.gridResolution, data.source]);
  return [header, ...rows];
}
function downloadRainfallYearCsv(data) {
  const quote = (value) => '"' + String(value ?? "").replace(/"/g, '""') + '"';
  const csv = rainfallYearCsvRows(data).map((row) => row.map(quote).join(",")).join("\r\n");
  const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob), link = document.createElement("a");
  link.href = url; link.download = `watershed360-imd-${data.year}-${normalizedRainfallName(data.areaName).replaceAll(" ", "-")}.csv`;
  link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function downloadRainfallYearRangeCsv() {
  if (!rainfallYearSummaries.length) return;
  const quote = (value) => '"' + String(value ?? "").replace(/"/g, '""') + '"';
  const headerAndRows = rainfallYearSummaries.flatMap((data, index) => {
    const output = rainfallYearCsvRows(data);
    return index ? output.slice(1) : output;
  });
  const csv = headerAndRows.map((row) => row.map(quote).join(",")).join("\r\n");
  const firstYear = Math.min(...rainfallYearSummaries.map((item) => item.year));
  const lastYear = Math.max(...rainfallYearSummaries.map((item) => item.year));
  const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob), link = document.createElement("a");
  link.href = url; link.download = `watershed360-imd-${firstYear}-${lastYear}-${normalizedRainfallName(rainfallArea?.name).replaceAll(" ", "-")}.csv`;
  link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function loadImdYearRange() {
  if (!rainfallArea?.feature?.geometry) return;
  const fromYear = Number(startYearInput.value), toYear = Number(endYearInput.value);
  if (!Number.isInteger(fromYear) || !Number.isInteger(toYear) || fromYear < 1901 || toYear > currentRainfallYear || fromYear > toYear) {
    yearRangeStatus.textContent = `Choose valid years from 1901 to ${currentRainfallYear}, with the starting year no later than the ending year.`;
    return;
  }
  if (toYear - fromYear + 1 > 10) {
    yearRangeStatus.textContent = "Choose up to 10 years at a time. This keeps the downloads manageable.";
    return;
  }
  clearRainfallYearFiles();
  clearLiveRainfall();
  const requestId = ++rainfallYearRequest;
  const years = Array.from({ length: toYear - fromYear + 1 }, (_, index) => fromYear + index);
  yearFiles.hidden = false;
  loadYearRangeButton.disabled = true;
  loadYearRangeButton.textContent = "Checking IMD years…";
  yearRangeStatus.textContent = `Checking IMD and loading ${fromYear}–${toYear} for ${rainfallArea.name}. Yearly files will be downloaded only when available.`;
  rainfallStatus.textContent = `Loading IMD rainfall years for ${rainfallArea.name}…`;
  const cards = new Map(years.map((year) => [year, createYearFileCard(year)]));
  const statuses = years.map((year) => ({ year, status: "checking" }));
  try {
    const availabilityResponse = await fetch("/api/imd/archive-years", { cache: "no-store" });
    if (!availabilityResponse.headers.get("Content-Type")?.includes("application/json")) throw new Error("Start the Watershed360 Python server with python serve_watershed360.py.");
    const availability = await availabilityResponse.json();
    if (!availabilityResponse.ok) throw new Error(availability.error || "Could not check IMD's year list.");
    const archiveYears = new Set(availability.years || []);
    for (const year of years) {
      if (requestId !== rainfallYearRequest) return;
      const card = cards.get(year);
      if (year !== currentRainfallYear && !archiveYears.has(year)) {
        const message = `IMD's historical archive does not list ${year} at the moment.`;
        setYearFileCard(card, "Not available at IMD", null, message);
        statuses.find((item) => item.year === year).status = "unavailable";
        statuses.find((item) => item.year === year).message = message;
        continue;
      }
      setYearFileCard(card, "Downloading and processing…", null, "The selected area's rainfall data is being prepared.");
      yearRangeStatus.textContent = `Loading ${year} of ${toYear} for ${rainfallArea.name}…`;
      try {
        const response = await fetch("/api/imd/rainfall-year", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ areaName: rainfallArea.name, geometry: rainfallArea.feature.geometry, year }), cache: "no-store",
        });
        const result = await response.json();
        if (!response.ok) {
          const unavailable = result.available === false;
          throw Object.assign(new Error(result.error || "Year data could not be loaded."), { unavailable, unavailableReason: result.reason });
        }
        if (requestId !== rainfallYearRequest) return;
        result.areaName = rainfallArea.name;
        rainfallYearSummaries.push(result);
        const status = statuses.find((item) => item.year === year);
        status.status = "loaded";
        setYearFileCard(card, result.recordType === "latest_daily" ? `Latest daily · ${result.date}` : `Loaded · ${result.monthsAvailable}/12 months`, result);
        if (result.recordType === "latest_daily") {
          liveRainfall = result;
          window.watershedPlannerLiveRainfall = result;
          liveRainfallDownloadButton.disabled = false;
          liveRainfallStatus.textContent = `Latest available daily reading: ${result.date}.`;
          window.dispatchEvent(new CustomEvent("watershed:planner-live-rainfall", { detail: result }));
        }
      } catch (error) {
        if (requestId !== rainfallYearRequest) return;
        const status = statuses.find((item) => item.year === year);
        status.status = error.unavailable ? "unavailable" : "error"; status.message = error.message;
        const badge = error.unavailableReason === "not_listed" ? "Not available at IMD" : error.unavailableReason === "no_area_data" ? "No data for this area" : error.unavailable ? "Not published yet" : "Could not load";
        setYearFileCard(card, badge, null, error.message);
      }
    }
    if (requestId !== rainfallYearRequest) return;
    window.watershedPlannerRainfallYears = rainfallYearSummaries;
    window.dispatchEvent(new CustomEvent("watershed:planner-rainfall-years", { detail: { fromYear, toYear, years: rainfallYearSummaries, statuses } }));
    downloadYearRangeButton.disabled = rainfallYearSummaries.length === 0;
    markRainfallDatasetSelected();
    const loaded = rainfallYearSummaries.length, missing = statuses.filter((item) => item.status !== "loaded").length;
    yearRangeStatus.textContent = `${loaded} of ${years.length} year entries loaded for ${rainfallArea.name}${missing ? ` · ${missing} unavailable or failed; open those cards for details` : " · all selected years loaded"}.`;
    rainfallStatus.textContent = `${loaded} IMD year entries loaded for ${rainfallArea.name}.`;
    if (loaded) {
      rainfallPersistenceStatus.textContent = "Saving processed summaries to Supabase…";
      try {
        const saved = await persistRainfallYearSummaries(rainfallArea, rainfallYearSummaries);
        if (requestId !== rainfallYearRequest) return;
        if (saved.saved) {
          rainfallPersistenceStatus.textContent = `${saved.count} processed rainfall summaries saved to Supabase for this exact boundary. Raw NetCDF files remain cached locally.`;
          rainfallYearSummaries.forEach((item) => {
            item.savedInDatabase = true;
            const card = cards.get(Number(item.year));
            if (card) setYearFileCard(card, item.recordType === "latest_daily" ? `Saved · ${item.date}` : "Saved in Supabase", item);
          });
          window.watershedPlannerRainfallYears = rainfallYearSummaries;
        } else rainfallPersistenceStatus.textContent = `Rainfall loaded in this session but not saved: ${saved.reason}`;
      } catch (error) {
        if (requestId === rainfallYearRequest) rainfallPersistenceStatus.textContent = `Rainfall loaded in this session but not saved: ${error.message}. Run supabase/save_planner_rainfall_data.sql in Supabase if this is the first save.`;
      }
    }
  } catch (error) {
    if (requestId === rainfallYearRequest) yearRangeStatus.textContent = `Could not check or load IMD years: ${error.message}`;
  } finally {
    if (requestId === rainfallYearRequest) {
      loadYearRangeButton.disabled = !rainfallArea?.feature?.geometry;
      loadYearRangeButton.textContent = "Check and load years";
    }
  }
}
async function loadLiveRainfall() {
  if (!rainfallArea?.feature?.geometry) return;
  const requestId = ++liveRainfallRequest;
  liveRainfallButton.disabled = true;
  liveRainfallButton.textContent = "Fetching latest IMD grid…";
  liveRainfallDownloadButton.disabled = true;
  liveRainfallStatus.textContent = `Requesting the latest available IMD daily grid for ${rainfallArea.name}…`;
  liveRainfallPreview.hidden = true;
  liveRainfallPreview.replaceChildren();
  try {
    const response = await fetch("/api/imd/latest-rainfall", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ areaName: rainfallArea.name, geometry: rainfallArea.feature.geometry }),
      cache: "no-store",
    });
    if (!response.headers.get("Content-Type")?.includes("application/json")) {
      throw new Error("This server does not support live data. Stop python -m http.server, then start python serve_watershed360.py.");
    }
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "The IMD rainfall request failed.");
    if (requestId !== liveRainfallRequest) return;
    renderLiveRainfall(result);
    markRainfallDatasetSelected();
    const datedResult = { ...result, year: Number(result.year || String(result.date || "").slice(0, 4)), recordType: "latest_daily", areaName: rainfallArea.name };
    if (Number.isInteger(datedResult.year) && datedResult.year > 1900) {
      rainfallPersistenceStatus.textContent = "Saving the latest daily IMD summary to Supabase…";
      try {
        const saved = await persistRainfallYearSummaries(rainfallArea, [datedResult]);
        if (requestId === liveRainfallRequest) rainfallPersistenceStatus.textContent = saved.saved
          ? `Latest daily summary for ${result.date} saved to Supabase. Raw source files remain in the local cache.`
          : `Latest daily data loaded for this session but not saved: ${saved.reason}`;
      } catch (saveError) {
        if (requestId === liveRainfallRequest) rainfallPersistenceStatus.textContent = `Latest daily data loaded for this session but not saved: ${saveError.message}. Run the rainfall migration in Supabase if this is the first save.`;
      }
    }
    liveRainfallPreview.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (error) {
    if (requestId !== liveRainfallRequest) return;
    liveRainfallStatus.textContent = error.message.includes("Failed to fetch")
      ? "Live data needs the Watershed360 Python server. Start it with: python serve_watershed360.py"
      : `Could not load live IMD rainfall: ${error.message}`;
  } finally {
    if (requestId === liveRainfallRequest) {
      liveRainfallButton.disabled = !rainfallArea?.feature?.geometry;
      liveRainfallButton.textContent = "Get latest IMD rainfall";
    }
  }
}
boundaryDownloadButton.addEventListener("click", exportAreaBoundary);
areaRainfallButton.addEventListener("click", showRainfallForArea);
rainfallFileInput.addEventListener("change", importImdSummary);
rainfallDownloadButton.addEventListener("click", downloadRainfallCsv);
liveRainfallButton.addEventListener("click", loadLiveRainfall);
liveRainfallDownloadButton.addEventListener("click", downloadLiveRainfallCsv);
loadYearRangeButton.addEventListener("click", loadImdYearRange);
downloadYearRangeButton.addEventListener("click", downloadRainfallYearRangeCsv);
window.addEventListener("watershed:planner-area-selected", (event) => setRainfallArea(event.detail));
setRainfallArea(window.watershedSelectedPlannerArea || null);
