// Choose an administrative boundary before showing private field evidence.
const areaLevelInput = document.querySelector("#planning-area-level");
const areaQueryInput = document.querySelector("#planning-area-query");
const areaSearchButton = document.querySelector("#search-planning-area");
const areaMessage = document.querySelector("#planning-area-message");
const areaResults = document.querySelector("#planning-area-results");
const selectedAreaCard = document.querySelector("#selected-planning-area");
const selectedAreaName = document.querySelector("#selected-area-name");
const selectedAreaDetails = document.querySelector("#selected-area-details");
const dataBadge = document.querySelector("#area-data-badge");
const areaStatus = document.querySelector("#planning-area-status");
const areaStatusDetail = document.querySelector("#planning-area-status-detail");
const fieldDataStatus = document.querySelector("#field-data-source-status");
const boundaryDataStatus = document.querySelector("#boundary-source-status");
const previewCaption = document.querySelector("#area-preview-caption");
const previewWrap = document.querySelector("#area-evidence-table-wrap");
const downloadEvidenceButton = document.querySelector("#download-area-evidence");
let activeArea = null;
let areaEvidence = [];
let searchSequence = 0;

function areaText(tag, text, className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function sayAreaMessage(text, state = "info") {
  areaMessage.textContent = text;
  areaMessage.dataset.state = state;
}

function normalizedPlaceName(value) {
  return String(value || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase()
    .replace(/\b(district|taluk|taluka|tehsil|subdistrict|village|town|city)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ").trim();
}

function areaTypeLabel(value) {
  return ({ village: "Village", town_city: "Town / city", taluk: "Taluk", district: "District" })[value] || "Area";
}

function getGeoapifyKey() {
  const key = window.WATERSHED360_GEOAPIFY_KEY?.trim();
  return key && key !== "PASTE_YOUR_GEOAPIFY_KEY_HERE" ? key : "";
}

function setSearchBusy(busy, label = "Searching…") {
  areaSearchButton.disabled = busy;
  areaSearchButton.textContent = busy ? label : "Search area";
}

function renderPlaceCandidates(places, requestId) {
  areaResults.replaceChildren();
  if (!places.length) {
    areaResults.append(areaText("p", "No matching places were found. Try adding the state or district name.", "field-error"));
    return;
  }
  const label = areaText("p", "Choose the matching place. I will load its administrative boundary next.", "area-results-label");
  areaResults.append(label);
  for (const place of places) {
    const properties = place.properties || {};
    if (!properties.place_id) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "area-result-option";
    const title = areaText("strong", properties.name || properties.address_line1 || "Matching place");
    const detail = areaText("span", properties.formatted || "India");
    button.append(title, detail);
    button.addEventListener("click", () => loadPlaceBoundary(place, requestId));
    areaResults.append(button);
  }
}

async function searchArea() {
  const query = areaQueryInput.value.trim();
  if (!query) {
    sayAreaMessage("Type a village, town/city, taluk, or district name first.", "error");
    areaQueryInput.focus();
    return;
  }
  const apiKey = getGeoapifyKey();
  if (!apiKey) {
    sayAreaMessage("Area search needs the local Geoapify key in address-config.js. Save the key there and refresh this page.", "error");
    return;
  }

  if (activeArea) clearArea();
  const requestId = ++searchSequence;
  areaResults.replaceChildren();
  setSearchBusy(true);
  sayAreaMessage("Searching Geoapify for matching places in India…");
  try {
    const params = new URLSearchParams({
      text: query,
      format: "geojson",
      filter: "countrycode:in",
      limit: "5",
      lang: "en",
      apiKey,
    });
    if (areaLevelInput.value === "town_city" || areaLevelInput.value === "village") params.set("type", "city");
    else params.set("type", "locality");
    const response = await fetch(`https://api.geoapify.com/v1/geocode/search?${params}`);
    if (!response.ok) throw new Error(`Place search returned HTTP ${response.status}. Check the Geoapify key and its localhost origin restriction.`);
    const result = await response.json();
    if (requestId !== searchSequence) return;
    const places = (result.features || []).filter((feature) => feature.properties?.place_id);
    renderPlaceCandidates(places, requestId);
    sayAreaMessage(places.length ? "Select the correct result below. The area will not be applied until its boundary is found." : "No matching places were found.", places.length ? "info" : "error");
  } catch (error) {
    if (requestId === searchSequence) sayAreaMessage(`Area search failed: ${error.message}`, "error");
  } finally {
    if (requestId === searchSequence) setSearchBusy(false);
  }
}

function boundaryName(feature) {
  return feature?.properties?.name || feature?.properties?.address_line1 || feature?.properties?.formatted || "Unnamed boundary";
}

function boundaryAdminLevel(feature) {
  const level = feature?.properties?.datasource?.raw?.admin_level;
  return level ? `OpenStreetMap admin level ${level}` : "Administrative boundary";
}

function polygonFeatures(featureCollection) {
  return (featureCollection?.features || []).filter((feature) => ["Polygon", "MultiPolygon"].includes(feature?.geometry?.type));
}

function expectedIndiaAdminLevel(type) {
  // Tamil Nadu administrative boundaries in OpenStreetMap use level 5 for
  // districts and level 6 for taluks. Do not substitute a city or radius.
  return ({ district: "5", taluk: "6" })[type] || "";
}

function featureAdminLevel(feature) {
  const value = feature?.properties?.datasource?.raw?.admin_level ?? feature?.properties?.admin_level;
  return value == null ? "" : String(value).trim();
}

function matchingPolygonFeatures(featureCollection, expectedName, type) {
  const expected = normalizedPlaceName(expectedName);
  const sameName = polygonFeatures(featureCollection).filter((feature) => normalizedPlaceName(boundaryName(feature)) === expected);
  const requiredLevel = expectedIndiaAdminLevel(type);
  return requiredLevel ? sameName.filter((feature) => featureAdminLevel(feature) === requiredLevel) : sameName;
}

function renderBoundaryLevelMismatch(features, place, type) {
  const foundLevels = [...new Set(features.map(featureAdminLevel).filter(Boolean))];
  const found = foundLevels.length ? ` Geoapify returned level${foundLevels.length === 1 ? "" : "s"} ${foundLevels.join(", ")}.` : " Geoapify did not provide an administrative level.";
  const expected = type === "district" ? "Districts in Tamil Nadu use OpenStreetMap admin level 5" : "Taluks in Tamil Nadu use OpenStreetMap admin level 6";
  areaResults.replaceChildren(areaText("p", `I found “${place.properties.name || place.properties.formatted}”, but not a verified ${areaTypeLabel(type).toLowerCase()} boundary. ${expected}; I will not show records using a different boundary.${found}`, "field-error"));
  sayAreaMessage(`No verified ${areaTypeLabel(type).toLowerCase()} boundary was found. Try a fuller name or choose a matching result.`, "error");
}

function renderApproximateChoices(place, type, requestId) {
  if (type === "district" || type === "taluk") {
    areaResults.replaceChildren(areaText("p", `No official ${areaTypeLabel(type).toLowerCase()} boundary was returned for “${place.properties.name || place.properties.formatted}”. A radius could include other areas, so it cannot be used for this scope. Try a fuller name or another matching search result.`, "field-error"));
    sayAreaMessage(`No verified ${areaTypeLabel(type).toLowerCase()} boundary was found. The area filter remains empty.`, "error");
    return;
  }
  const placeName = place.properties.name || place.properties.address_line1 || "Selected place";
  const areaName = areaTypeLabel(type).toLowerCase();
  areaResults.replaceChildren();
  areaResults.append(areaText("p", `No official ${areaName} boundary was returned for “${placeName}”. You may use a planner-chosen radius instead. This approximate circle can include nearby places; check the map before planning.`, "area-results-label"));

  const radiusPanel = document.createElement("div");
  radiusPanel.className = "area-radius-control";
  const radiusLabel = document.createElement("label");
  radiusLabel.htmlFor = "planning-area-radius-km";
  radiusLabel.textContent = "Approximate radius (1–15 km)";
  const radiusInput = document.createElement("input");
  radiusInput.id = "planning-area-radius-km";
  radiusInput.type = "number";
  radiusInput.min = "1";
  radiusInput.max = "15";
  radiusInput.step = "1";
  radiusInput.value = "10";
  radiusInput.inputMode = "numeric";
  radiusInput.setAttribute("aria-describedby", "planning-area-radius-help");
  const radiusHelp = areaText("p", `The circle will be centered on ${placeName}. A 15 km radius reaches 15 km in each direction; it is not an official boundary.`, "area-radius-help");
  radiusHelp.id = "planning-area-radius-help";
  const useRadiusButton = document.createElement("button");
  useRadiusButton.type = "button";
  useRadiusButton.className = "button button-primary";
  useRadiusButton.textContent = "Use approximate radius";
  useRadiusButton.addEventListener("click", () => {
    const radiusKm = Number(radiusInput.value);
    if (!Number.isInteger(radiusKm) || radiusKm < 1 || radiusKm > 15) {
      sayAreaMessage("Enter a whole-number radius from 1 to 15 km.", "error");
      radiusInput.focus();
      return;
    }
    applyApproximateArea(place, type, radiusKm, requestId);
  });
  radiusLabel.append(radiusInput);
  radiusPanel.append(radiusLabel, radiusHelp, useRadiusButton);
  areaResults.append(radiusPanel);
  sayAreaMessage(`No mapped ${areaName} boundary was returned for ${placeName}. Enter an approximate radius from 1 to 15 km, or search for a larger administrative area.`, "error");
}

function makeRadiusFeature(place, radiusKm) {
  const center = place.geometry?.coordinates;
  const longitude = Number(place.properties?.lon ?? center?.[0]);
  const latitude = Number(place.properties?.lat ?? center?.[1]);
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return null;
  const earthRadiusKm = 6371.0088;
  const angularRadius = radiusKm / earthRadiusKm;
  const lat1 = latitude * Math.PI / 180;
  const lon1 = longitude * Math.PI / 180;
  const ring = [];
  for (let step = 0; step <= 64; step += 1) {
    const bearing = step * 2 * Math.PI / 64;
    const lat2 = Math.asin(Math.sin(lat1) * Math.cos(angularRadius) + Math.cos(lat1) * Math.sin(angularRadius) * Math.cos(bearing));
    const lon2 = lon1 + Math.atan2(Math.sin(bearing) * Math.sin(angularRadius) * Math.cos(lat1), Math.cos(angularRadius) - Math.sin(lat1) * Math.sin(lat2));
    ring.push([lon2 * 180 / Math.PI, lat2 * 180 / Math.PI]);
  }
  return { type: "Feature", properties: { name: place.properties.name || place.properties.address_line1 || "Selected place", radius_km: radiusKm }, geometry: { type: "Polygon", coordinates: [ring] } };
}

function applyApproximateArea(place, type, radiusKm, requestId) {
  if (requestId !== searchSequence) return;
  if (!Number.isInteger(radiusKm) || radiusKm < 1 || radiusKm > 15 || type === "district" || type === "taluk") {
    sayAreaMessage("Approximate circles are available only for villages or towns/cities, with a radius from 1 to 15 km.", "error");
    return;
  }
  const feature = makeRadiusFeature(place, radiusKm);
  if (!feature) {
    sayAreaMessage("This place result did not include usable coordinates, so I could not draw an approximate radius.", "error");
    return;
  }
  activateArea({
    name: place.properties.name || place.properties.address_line1 || "Selected place",
    type,
    formatted: place.properties.formatted || place.properties.name || "",
    feature,
    center: { latitude: Number(place.properties?.lat ?? place.geometry?.coordinates?.[1]), longitude: Number(place.properties?.lon ?? place.geometry?.coordinates?.[0]) },
    radiusKm,
    geometryAccuracy: `approximate ${radiusKm} km radius; not an official boundary`,
    source: "Approximate circle around the selected Geoapify place result; not an administrative boundary",
  });
}

function renderBoundaryCandidates(features, place, type, requestId) {
  areaResults.replaceChildren();
  if (!features.length) {
    areaResults.append(areaText("p", `Geoapify did not return a matching administrative boundary for “${place.properties.name || place.properties.formatted}”. I kept the map and evidence list empty so reports from other areas cannot appear by mistake.`, "field-error"));
    sayAreaMessage("No matching boundary was found. Try a different result or a more complete area name.", "error");
    return;
  }

  areaResults.append(areaText("p", features.length === 1 ? "Boundary found. Select it to apply the area filter." : "More than one matching boundary was found. Choose the right boundary level.", "area-results-label"));
  for (const feature of features) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "area-result-option area-boundary-option";
    const raw = feature.properties?.datasource?.raw || {};
    const details = [areaTypeLabel(type), boundaryAdminLevel(feature), raw.name && raw.name !== boundaryName(feature) ? raw.name : ""].filter(Boolean).join(" · ");
    button.append(areaText("strong", boundaryName(feature)), areaText("span", details));
    button.addEventListener("click", () => applyAreaBoundary(feature, place, type, requestId));
    areaResults.append(button);
  }
}

async function loadPlaceBoundary(place, requestId) {
  const apiKey = getGeoapifyKey();
  areaResults.replaceChildren();
  sayAreaMessage("Loading the selected place boundary…");
  try {
    const params = new URLSearchParams({ id: place.properties.place_id, boundaries: "administrative", geometry: "geometry_1000", lang: "en", apiKey });
    const response = await fetch(`https://api.geoapify.com/v1/boundaries/part-of?${params}`);
    if (!response.ok) throw new Error(`Boundary lookup returned HTTP ${response.status}. Check this key’s allowed API and localhost origin.`);
    const featureCollection = await response.json();
    if (requestId !== searchSequence) return;
    const expectedName = place.properties.name || place.properties.address_line1 || "";
    const sameNameFeatures = polygonFeatures(featureCollection).filter((feature) => normalizedPlaceName(boundaryName(feature)) === normalizedPlaceName(expectedName));
    const type = areaLevelInput.value;
    const features = matchingPolygonFeatures(featureCollection, expectedName, type);
    if (features.length) renderBoundaryCandidates(features, place, type, requestId);
    else if (sameNameFeatures.length && expectedIndiaAdminLevel(type)) renderBoundaryLevelMismatch(sameNameFeatures, place, type);
    else renderApproximateChoices(place, type, requestId);
  } catch (error) {
    if (requestId === searchSequence) sayAreaMessage(`Could not load the boundary: ${error.message}`, "error");
  }
}

function applyAreaBoundary(feature, place, type, requestId) {
  if (requestId !== searchSequence) return;
  const requiredLevel = expectedIndiaAdminLevel(type);
  if (requiredLevel && featureAdminLevel(feature) !== requiredLevel) {
    sayAreaMessage(`This boundary is not a verified ${areaTypeLabel(type).toLowerCase()} boundary. Choose the correct boundary level before showing records.`, "error");
    return;
  }
  activateArea({
    name: boundaryName(feature),
    type,
    formatted: place.properties.formatted || boundaryName(feature),
    feature,
    center: {
      latitude: Number(place.properties?.lat ?? place.geometry?.coordinates?.[1]),
      longitude: Number(place.properties?.lon ?? place.geometry?.coordinates?.[0]),
    },
    geometryAccuracy: "generalized about 1 km",
    source: "Geoapify administrative boundaries based on OpenStreetMap data",
  });
}

function activateArea(area) {
  activeArea = area;
  window.watershedSelectedPlannerArea = area;
  selectedAreaName.textContent = area.name;
  const level = area.feature ? featureAdminLevel(area.feature) : "";
  const levelLabel = level ? ` · OpenStreetMap admin level ${level}` : "";
  const detail = area.radiusKm
    ? `${areaTypeLabel(area.type)} · Approximate ${area.radiusKm} km radius around the selected place; not an official village boundary.`
    : `${areaTypeLabel(area.type)}${levelLabel} · Boundary generalized to about 1 km; check records near its edge.`;
  selectedAreaDetails.textContent = detail;
  selectedAreaCard.hidden = false;
  areaStatus.textContent = area.name;
  areaStatusDetail.textContent = area.radiusKm ? `Approximate ${area.radiusKm} km radius selected; verify this area before planning.` : `${areaTypeLabel(area.type)}${levelLabel} boundary selected; records are filtered by saved coordinates.`;
  areaResults.replaceChildren();
  sayAreaMessage(area.radiusKm ? `Approximate ${area.radiusKm} km area around ${area.name} selected. Check that the circle covers the intended site.` : `Area set to ${area.name}. The map and field review list are now limited to points inside this boundary.`, area.radiusKm ? "info" : "success");
  boundaryDataStatus.textContent = area.radiusKm ? `Approximate ${area.radiusKm} km radius · not official` : "Loaded · generalized about 1 km";
  const regionInput = document.querySelector("#project-region");
  if (regionInput && !regionInput.value.trim()) regionInput.value = area.name;
  window.dispatchEvent(new CustomEvent("watershed:planner-area-selected", { detail: area }));
  document.querySelector("#area-data-title")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
}
function clearArea() {
  activeArea = null;
  areaEvidence = [];
  window.watershedSelectedPlannerArea = null;
  selectedAreaCard.hidden = true;
  areaStatus.textContent = "No area selected";
  areaStatusDetail.textContent = "Choose an area to filter reports and the map.";
  areaResults.replaceChildren();
  boundaryDataStatus.textContent = "Not selected";
  sayAreaMessage("Choose an area to filter the map and field evidence. No locations are shown until an area boundary is selected.");
  window.dispatchEvent(new CustomEvent("watershed:planner-area-selected", { detail: null }));
}

function csvCell(value) {
  const text = String(value ?? "").replace(/\r?\n/g, " ");
  return `"${text.replace(/"/g, '""')}"`;
}

function downloadCsv() {
  if (!activeArea || !areaEvidence.length) return;
  const columns = ["id", "observed_at", "observation_type", "severity", "change_since_previous_visit", "status", "landmark", "latitude", "longitude", "location_accuracy_m", "location_source", "notes", "review_note"];
  const lines = [columns.join(","), ...areaEvidence.map((record) => columns.map((column) => csvCell(record[column])).join(","))];
  const blob = new Blob(["\uFEFF", lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `watershed360-${activeArea.name.toLocaleLowerCase().replace(/[^a-z0-9]+/g, "-")}-field-evidence.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderEvidencePreview(records) {
  areaEvidence = records;
  dataBadge.textContent = activeArea ? `${records.length} field record${records.length === 1 ? "" : "s"}` : "Choose an area";
  fieldDataStatus.textContent = activeArea ? `${records.length} records · ${records.filter((record) => record.status === "approved").length} approved` : "Waiting for area";
  previewWrap.replaceChildren();
  if (!activeArea) {
    previewCaption.textContent = "Choose an area to see its records.";
    const empty = document.createElement("div");
    empty.className = "empty-state compact-empty";
    empty.append(areaText("strong", "No area selected"), areaText("p", "Once you choose an area, its field records will be listed here for review."));
    previewWrap.append(empty);
    downloadEvidenceButton.disabled = true;
    return;
  }

  const withoutPoint = (window.watershedPlannerRecords || []).filter((record) => !Number.isFinite(Number(record.latitude)) || !Number.isFinite(Number(record.longitude))).length;
  previewCaption.textContent = `${records.length} records inside ${activeArea.name}; ${withoutPoint} record${withoutPoint === 1 ? " has" : "s have"} no coordinates and cannot be assigned to an area.`;
  boundaryDataStatus.textContent = activeArea.radiusKm ? `Approximate ${activeArea.radiusKm} km radius · not official` : "Loaded · generalized about 1 km";
  downloadEvidenceButton.disabled = records.length === 0;
  if (!records.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state compact-empty";
    empty.append(areaText("strong", `No geotagged field records inside ${activeArea.name}`), areaText("p", "The area boundary is active. Reports without coordinates are not included in this area."));
    previewWrap.append(empty);
    return;
  }

  const table = document.createElement("table");
  table.className = "area-evidence-table";
  const head = document.createElement("thead");
  const headingRow = document.createElement("tr");
  for (const label of ["Date", "Issue", "Severity / change", "Site", "Review", "Field notes"]) headingRow.append(areaText("th", label));
  head.append(headingRow);
  const body = document.createElement("tbody");
  for (const record of records) {
    const row = document.createElement("tr");
    const date = record.observed_at ? new Date(record.observed_at).toLocaleDateString() : "Unknown";
    const issue = String(record.observation_type || "general").replaceAll("_", " ");
    const severity = String(record.severity || "not assessed").replaceAll("_", " ");
    const change = String(record.change_since_previous_visit || "unknown").replaceAll("_", " ");
    for (const value of [date, issue, `${severity} · ${change}`, record.landmark || "Site name not recorded", String(record.status || "submitted").replaceAll("_", " "), record.notes || "No notes"]) {
      const cell = document.createElement("td");
      cell.textContent = value;
      row.append(cell);
    }
    body.append(row);
  }
  table.append(head, body);
  previewWrap.append(table);
}

window.addEventListener("watershed:planner-area-data", (event) => {
  const detail = event.detail || {};
  activeArea = detail.area || null;
  renderEvidencePreview(Array.isArray(detail.records) ? detail.records : []);
});
areaSearchButton.addEventListener("click", searchArea);
areaQueryInput.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); searchArea(); } });
document.querySelector("#clear-planning-area").addEventListener("click", clearArea);
downloadEvidenceButton.addEventListener("click", downloadCsv);
