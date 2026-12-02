// Create a transparent first planning draft from the selected problem and approved field evidence.
// This is rules-based; no LLM or external watershed datasets are connected yet.
const generatorProject = document.querySelector("#generator-project");
const problemInput = document.querySelector("#planning-problem");
const generateOutlineButton = document.querySelector("#generate-plan-outline");
const generatorMessage = document.querySelector("#plan-generator-message");
const outlineElement = document.querySelector("#plan-outline");
const downloadOutlineButton = document.querySelector("#download-plan-outline");
const copyOutlineButton = document.querySelector("#copy-plan-outline");
let plannerProjects = [];
let areaRecords = [];
let selectedArea = null;
let currentOutline = "";
let rainfallSummary = null;
let liveRainfallSummary = null;
let rainfallYearData = null;

function updateProjectChoices(projects) {
  plannerProjects = Array.isArray(projects) ? projects : [];
  const previousId = generatorProject.value;
  generatorProject.replaceChildren(new Option("No existing project — create one after review", ""));
  for (const project of plannerProjects) {
    const area = project.region ? " — " + project.region : " — area not set";
    generatorProject.add(new Option(project.name + area, project.id));
  }
  if (plannerProjects.some((project) => project.id === previousId)) generatorProject.value = previousId;
  updateGeneratorState();
}

function updateGeneratorState() {
  generateOutlineButton.disabled = !selectedArea;
  if (!selectedArea) {
    generatorMessage.textContent = "Choose the village, town, taluk, or district first. Then describe its water problem to create a draft.";
  } else {
    const approvedCount = areaRecords.filter((record) => record.status === "approved").length;
    const rainfallText = [rainfallSummary && "A prepared IMD history summary is loaded.", rainfallYearData?.years?.length && `${rainfallYearData.years.length} IMD year file(s) are loaded.`, liveRainfallSummary && "Latest IMD daily rainfall is loaded."].filter(Boolean).join(" ");
    generatorMessage.textContent = selectedArea.name + " is selected. The draft will use the problem you enter and " + approvedCount + " approved field report" + (approvedCount === 1 ? "" : "s") + " in this area." + rainfallText + " Other external datasets and an LLM are not connected yet.";
  }
}

function invalidateDraft() {
  if (!currentOutline) return;
  currentOutline = "";
  outlineElement.hidden = true;
  downloadOutlineButton.disabled = true;
  copyOutlineButton.disabled = true;
  generatorMessage.textContent = "Planning information changed. Generate the draft again so it includes the latest area, reports, or datasets.";
}

function observationTypeLabel(value) {
  return ({ water_quality: "Water quality", erosion: "Erosion or bank damage", flooding: "Flooding or drainage", vegetation: "Vegetation", waste: "Waste", general: "General observation" })[value] || "Observation";
}
function severityLabel(value) {
  return ({ high: "High", medium: "Medium", low: "Low", not_assessed: "Not assessed" })[value] || "Not recorded";
}
function changeLabel(value) {
  return ({ first_visit: "First visit", improving: "Improving", unchanged: "Unchanged", worsening: "Worsening", unknown: "Unknown" })[value] || "Unknown";
}
function evidenceAction(type) {
  return ({
    water_quality: "Collect repeat water samples at the reported point using a recorded test method; have a qualified reviewer assess the results before choosing treatment.",
    erosion: "Survey the affected bank or slope and its upstream drainage; have a watershed specialist compare stabilization options before selecting work.",
    flooding: "Map the reported flow path and nearby drains or crossings; check seasonal flood history and infrastructure capacity before proposing changes.",
    vegetation: "Record the affected area and existing plant cover; identify suitable native species and landowner needs before planning restoration.",
    waste: "Document the waste type, location, and likely source; coordinate safe removal and prevention with the responsible local body.",
    general: "Verify the observation on site and collect measurements needed to identify an appropriate response.",
  })[type] || "Verify the reported condition and gather measurements before selecting a response.";
}
function problemActions(problem) {
  const text = problem.toLocaleLowerCase();
  if (/(water shortage|water scarcity|summer.*water|drought|drying|water.*scarce)/.test(text)) {
    return [
      "Measure seasonal water availability and demand, and record when local sources become unreliable.",
      "Map existing ponds, tanks, wells, streams, and supply points; inspect reported structures for repair or silt buildup.",
      "Use rainfall, terrain, drainage, and soil evidence to screen options such as recharge work or small water-storage structures. Treat any mapped locations as candidates for field and engineering review.",
    ];
  }
  if (/(flood|waterlog|heavy rain|overflow)/.test(text)) {
    return [
      "Record flood dates, water depths, affected homes and roads, and the observed flow paths with field staff and residents.",
      "Check rainfall history, elevation, drainage crossings, and land cover before comparing drainage or flood-retention measures.",
      "Mark possible intervention locations for site inspection; do not select structures until flow and downstream impacts are checked.",
    ];
  }
  if (/(water quality|contaminat|pollut|salin|unsafe water)/.test(text)) {
    return [
      "Collect water samples at affected sources using a consistent method and record the date, weather, and source condition.",
      "Map affected sources and nearby land uses or discharge points, then compare repeat test results before identifying causes.",
      "Choose treatment or source-protection actions only after qualified review of the test results.",
    ];
  }
  return [
    "Confirm who and which water sources are affected, when the problem occurs, and how severe it is.",
    "Collect baseline measurements and map the affected locations before choosing a physical intervention.",
    "Compare options using local field evidence, seasonal conditions, land access, maintenance needs, and technical review.",
  ];
}
function makeOutline(problem, records, area, project = null) {
  const sorted = [...records].sort((a, b) => {
    const severityOrder = { high: 0, medium: 1, low: 2, not_assessed: 3 };
    return (severityOrder[a.severity] ?? 4) - (severityOrder[b.severity] ?? 4) || new Date(b.observed_at) - new Date(a.observed_at);
  });
  const typeCounts = new Map();
  for (const record of sorted) typeCounts.set(observationTypeLabel(record.observation_type), (typeCounts.get(observationTypeLabel(record.observation_type)) || 0) + 1);
  const actions = [...new Set([...problemActions(problem), ...sorted.map((record) => evidenceAction(record.observation_type))])];
  const evidenceLines = sorted.length
    ? sorted.map((record, index) => (index + 1) + ". " + observationTypeLabel(record.observation_type) + " · " + severityLabel(record.severity) + " severity · " + changeLabel(record.change_since_previous_visit) + " · " + (record.observed_at ? new Date(record.observed_at).toLocaleDateString() : "date unknown") + " · Site: " + (record.landmark || "not recorded") + "\n   Field note: " + (record.notes || "No note entered."))
    : ["No approved, coordinate-matched reports are inside this area yet. The draft therefore relies on the problem description and lists evidence to collect before choosing a site."];
  const findingSummary = sorted.length ? [...typeCounts].map(([type, count]) => type + ": " + count).join("; ") : "No approved field evidence yet";
  return [
    project?.name || (area.name + " — Watershed Planning Draft"),
    "DRAFT FOR PLANNER REVIEW · RULE-BASED STARTING POINT · NOT LLM-GENERATED",
    "",
    "1. Planning question and area",
    "Problem described by Planner: " + problem,
    "Planning area: " + area.name + " (" + area.type.replaceAll("_", " ") + ")",
    "Area source: " + area.source,
    "Boundary detail: " + (area.geometryAccuracy || "boundary detail not provided") + ".",
    "Watershed: " + (project?.watershed_name || "Not recorded"),
    "",
    "2. Field evidence used",
    "Planner-approved reports inside selected area: " + sorted.length,
    "Observed issue summary: " + findingSummary,
    "Reports were included using their saved coordinates and the selected area geometry. Reports without coordinates are excluded.",
    ...evidenceLines,
    "",
    "3. Initial actions to assess",
    ...actions.map((action, index) => (index + 1) + ". " + action),
    "",
    "4. Dataset evidence and availability",
    "Available now: the Planner's problem description, selected area (" + (area.radiusKm ? "approximate " + area.radiusKm + " km radius" : "administrative boundary") + "), and approved field notes, issue types, severity/change details, and location points.",
    ...(rainfallYearData ? [
      `Requested IMD rainfall range: ${rainfallYearData.fromYear}–${rainfallYearData.toYear}. Successfully loaded year entries: ${rainfallYearData.years.map((item) => item.year).join(", ") || "none"}.`,
      ...rainfallYearData.years.map((item) => item.recordType === "latest_daily"
        ? `IMD latest daily reading for ${item.year} (${item.date}): area-weighted ${Number(item.areaAverageMm).toFixed(2)} mm/day from ${item.cellCount} overlapping cells. This is one daily reading, not a full-year total.`
        : `IMD historical ${item.year}: ${item.monthsAvailable}/12 complete monthly totals; monthly rainfall (mm): ${item.monthly.map((month) => `${month.monthNumber}=${month.meanMonthlyTotalMm == null ? "no data" : Number(month.meanMonthlyTotalMm).toFixed(1)}`).join(", ")}; ${item.cellCount} overlapping cells.`),
      ...(rainfallYearData.statuses.some((item) => item.status !== "loaded") ? ["Year availability check: " + rainfallYearData.statuses.filter((item) => item.status !== "loaded").map((item) => `${item.year} ${item.status}${item.message ? ` (${item.message})` : ""}`).join("; ") + "."] : []),
      "The historical annual archive and current-year live reading are separate IMD products; the current-year daily value must not be compared as if it were a complete annual total.",
    ] : []),
    ...(rainfallSummary?.monthly?.length ? [
      "IMD rainfall summary for " + rainfallSummary.areaName + " (" + rainfallSummary.startYear + "–" + rainfallSummary.endYear + "), using " + rainfallSummary.gridCells + " grid cells overlapping the selected boundary; average monthly totals: " + rainfallSummary.monthly.map((item) => item.month.slice(0, 3) + " " + item.meanMonthlyTotalMm.toFixed(1) + " mm").join(", ") + ".",
      "This is a coarse gridded area estimate, not a site survey or local rain-gauge reading. Check the grid coverage and local records before design.",
    ] : (!rainfallYearData?.years?.length ? ["No prepared multi-year IMD rainfall history is loaded in this draft yet."] : [])),
    ...(liveRainfallSummary ? [
      "Latest available provisional IMD daily rainfall for " + liveRainfallSummary.areaName + " on " + liveRainfallSummary.date + ": area-weighted estimate " + Number(liveRainfallSummary.areaAverageMm).toFixed(2) + " mm/day, using " + liveRainfallSummary.cellCount + " overlapping grid cells.",
      "This live grid is coarse (" + liveRainfallSummary.gridResolution + ") and provisional. It is an area estimate, not a local gauge reading or a confirmed dam/pond site assessment.",
    ] : []),
    "Not connected yet: dam/reservoir inventory, elevation and drainage analysis, satellite imagery, and land-cover datasets. No map-based suitability or engineering calculation has been performed.",
    "Before selecting a site: verify affected settlements and water sources; collect issue-specific measurements; check land access, environmental effects, costs, permissions, and maintenance needs.",
    "",
    "5. Review and monitoring",
    "• Planner: check the area, problem description, and linked field reports; correct or reject anything inaccurate.",
    "• Field team: verify candidate locations and gather missing measurements with the community.",
    "• Qualified technical reviewer: assess hydrology, soil, safety, downstream effects, and approvals before any structure is proposed for construction.",
    "• After an approved action, revisit the same monitoring points and compare measurements and photos over time.",
    "",
    "6. Limitations",
    "This is a transparent rules-based draft, not an LLM analysis. It does not prove the cause of the problem, identify a confirmed dam site, analyze external datasets, calculate flood risk, or replace a hydrology or engineering study. Use it to organize the next investigations, then revise it as verified datasets become available.",
    "",
    "Generated in Watershed360 on " + new Date().toLocaleString() + ".",
  ].join("\n");
}
function showOutline(text) {
  currentOutline = text;
  outlineElement.replaceChildren();
  const pre = document.createElement("pre");
  pre.textContent = text;
  outlineElement.append(pre);
  outlineElement.hidden = false;
  downloadOutlineButton.disabled = false;
  copyOutlineButton.disabled = false;
}

generateOutlineButton.addEventListener("click", () => {
  const problem = problemInput.value.trim();
  if (!selectedArea) { generatorMessage.textContent = "Choose an area and confirm its boundary before generating."; return; }
  if (problem.length < 20) {
    generatorMessage.textContent = "Describe the water problem in at least 20 characters so the draft has a clear planning question.";
    problemInput.focus();
    return;
  }
  const project = plannerProjects.find((item) => item.id === generatorProject.value) || null;
  if (project?.region?.trim()) {
    const normalize = (value) => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase().replace(/\b(district|taluk|taluka|tehsil|subdistrict|village|town|city)\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
    if (normalize(project.region) !== normalize(selectedArea.name)) {
      generatorMessage.textContent = "This existing project is for “" + project.region + "”, while the selected area is “" + selectedArea.name + "”. Choose a matching project or select “No existing project”.";
      return;
    }
  }
  const approved = areaRecords.filter((record) => record.status === "approved");
  showOutline(makeOutline(problem, approved, selectedArea, project));
  const datasetStatus = rainfallSummary || liveRainfallSummary || rainfallYearData?.years?.length
    ? " IMD rainfall data is included; dam, terrain, and land-cover datasets and LLM analysis are not connected yet."
    : " External datasets and LLM analysis are not connected yet.";
  generatorMessage.textContent = "Draft created for " + selectedArea.name + " using your problem description and " + approved.length + " approved field report" + (approved.length === 1 ? "" : "s") + "." + datasetStatus + " Review the evidence gaps before saving a project.";
});

downloadOutlineButton.addEventListener("click", () => {
  if (!currentOutline) return;
  const blob = new Blob([currentOutline], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "watershed360-planning-draft.txt";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
copyOutlineButton.addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(currentOutline); generatorMessage.textContent = "Draft copied. You can paste it into your planning notes for review."; }
  catch { generatorMessage.textContent = "Clipboard access is unavailable. Use Download draft instead."; }
});
window.addEventListener("watershed:planner-projects", (event) => updateProjectChoices(event.detail));
window.addEventListener("watershed:planner-area-selected", (event) => { invalidateDraft(); selectedArea = event.detail || null; updateGeneratorState(); });
window.addEventListener("watershed:planner-area-data", (event) => {
  invalidateDraft();
  selectedArea = event.detail?.area || null;
  areaRecords = Array.isArray(event.detail?.records) ? event.detail.records : [];
  updateGeneratorState();
});
window.addEventListener("watershed:planner-rainfall", (event) => {
  invalidateDraft();
  const detail = event.detail || null;
  rainfallSummary = detail ? { areaName: String(detail.areaName || "selected area"), areaType: String(detail.areaType || "area"), monthly: Array.isArray(detail.monthly) ? detail.monthly : [], startYear: Number(detail.startYear), endYear: Number(detail.endYear), gridCells: Number(detail.gridCells || 0), gridSpacingDegrees: String(detail.gridSpacingDegrees || "") } : null;
  updateGeneratorState();
});
window.addEventListener("watershed:planner-live-rainfall", (event) => {
  invalidateDraft();
  const detail = event.detail || null;
  liveRainfallSummary = detail ? {
    areaName: String(detail.areaName || "selected area"), date: String(detail.date || "date unavailable"),
    areaAverageMm: Number(detail.areaAverageMm), cellCount: Number(detail.cellCount || 0),
    gridResolution: String(detail.gridResolution || "0.25 degree grid"),
  } : null;
  updateGeneratorState();
});
window.addEventListener("watershed:planner-rainfall-years", (event) => {
  invalidateDraft();
  const detail = event.detail;
  rainfallYearData = detail && Array.isArray(detail.years) ? {
    fromYear: Number(detail.fromYear), toYear: Number(detail.toYear),
    years: detail.years, statuses: Array.isArray(detail.statuses) ? detail.statuses : [],
  } : null;
  updateGeneratorState();
});
generatorProject.addEventListener("change", () => { invalidateDraft(); updateGeneratorState(); });
problemInput.addEventListener("input", invalidateDraft);
updateProjectChoices(window.watershedPlannerProjects || []);
selectedArea = window.watershedSelectedPlannerArea || null;
areaRecords = window.watershedPlannerAreaRecords || [];
