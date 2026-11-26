// Build an evidence-led planning outline from Planner-approved field reports.
const generatorProject = document.querySelector("#generator-project");
const generateOutlineButton = document.querySelector("#generate-plan-outline");
const generatorMessage = document.querySelector("#plan-generator-message");
const outlineElement = document.querySelector("#plan-outline");
const downloadOutlineButton = document.querySelector("#download-plan-outline");
const copyOutlineButton = document.querySelector("#copy-plan-outline");
let plannerProjects = [];
let areaRecords = [];
let selectedArea = null;
let currentOutline = "";

function updateProjectChoices(projects) {
  plannerProjects = Array.isArray(projects) ? projects : [];
  const previousId = generatorProject.value;
  generatorProject.replaceChildren(new Option("Choose a project", ""));
  for (const project of plannerProjects) {
    const area = project.region ? ` — ${project.region}` : " — area not set";
    generatorProject.add(new Option(`${project.name}${area}`, project.id));
  }
  if (plannerProjects.some((project) => project.id === previousId)) generatorProject.value = previousId;
  updateGeneratorState();
}

function updateGeneratorState() {
  generateOutlineButton.disabled = plannerProjects.length === 0;
  if (!plannerProjects.length) {
    generatorMessage.textContent = "Create and save a project draft first. Then choose it here to start an outline.";
  } else if (!selectedArea) {
    generatorMessage.textContent = "Choose an area above. The map, review list, data preview, and draft will use that boundary.";
  } else {
    generatorMessage.textContent = `Selected area: ${selectedArea.name}. Review the evidence and source availability above before generating. External datasets are not connected yet.`;
  }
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
    water_quality: "Repeat water sampling at the reported point, record the test method and results, then ask a qualified reviewer to assess the cause before choosing a treatment.",
    erosion: "Survey the affected bank or slope and its upstream drainage; compare practical stabilization options with a watershed specialist before selecting work.",
    flooding: "Map the reported flow path and nearby drains or crossings, then check capacity and seasonal flood history before proposing drainage changes.",
    vegetation: "Record the affected area and existing plant cover; identify suitable native species and landowner needs before planning restoration.",
    waste: "Document the waste type, location, and likely source; coordinate a safe removal and prevention approach with the responsible local body.",
    general: "Verify the observation on site and collect the missing measurements needed to identify an appropriate response.",
  })[type] || "Verify the reported condition and gather measurements before selecting a response.";
}
function makeOutline(project, records, area) {
  const sorted = [...records].sort((a, b) => {
    const severityOrder = { high: 0, medium: 1, low: 2, not_assessed: 3 };
    return (severityOrder[a.severity] ?? 4) - (severityOrder[b.severity] ?? 4) || new Date(b.observed_at) - new Date(a.observed_at);
  });
  const typeCounts = new Map();
  for (const record of sorted) typeCounts.set(observationTypeLabel(record.observation_type), (typeCounts.get(observationTypeLabel(record.observation_type)) || 0) + 1);
  const actions = [...new Set(sorted.map((record) => evidenceAction(record.observation_type)))];
  const evidenceLines = sorted.length
    ? sorted.map((record, index) => `${index + 1}. ${observationTypeLabel(record.observation_type)} · ${severityLabel(record.severity)} severity · ${changeLabel(record.change_since_previous_visit)} · ${record.observed_at ? new Date(record.observed_at).toLocaleDateString() : "date unknown"} · Site: ${record.landmark || "not recorded"}\n   Field note: ${record.notes || "No note entered."}`)
    : ["No approved, coordinate-matched reports are inside this area yet. Review submissions in this area or collect more field evidence before planning."];
  const findingSummary = sorted.length ? [...typeCounts].map(([type, count]) => `${type}: ${count}`).join("; ") : "No approved field evidence yet";
  return [
    `${project.name} — Planning outline`,
    "DRAFT FOR PLANNER REVIEW · NOT AN ENGINEERING DESIGN OR AI-GENERATED PLAN",
    "",
    "1. Project and selected area",
    `Planning area: ${area.name} (${area.type.replaceAll("_", " ")})`,
    `Area source: ${area.source}`,
    `Boundary detail: ${area.geometryAccuracy || "boundary detail not provided"}.`,
    `Watershed: ${project.watershed_name || "Not recorded"}`,
    `Project type: ${project.project_type || "To be determined"}`,
    `Purpose: ${project.summary || "Define the watershed issue and intended outcome with local stakeholders."}`,
    "",
    "2. Evidence used",
    `Planner-approved reports inside selected area: ${sorted.length}`,
    `Observed issue summary: ${findingSummary}`,
    "Reports were included using their saved coordinates and the selected area geometry. Reports without coordinates are excluded.",
    ...evidenceLines,
    "",
    "3. Initial actions for technical review",
    ...(actions.length ? actions.map((action, index) => `${index + 1}. ${action}`) : ["1. Confirm the main issue through a site visit and collect baseline evidence before recommending an intervention."]),
    "",
    "4. Data availability and gaps",
    `Available now: Planner-approved field notes, issue type, severity/change details, location points, and the selected area (${area.radiusKm ? `approximate ${area.radiusKm} km radius` : "administrative boundary"}).`,
    "Not connected yet: dam/reservoir inventory, rainfall history, elevation and drainage analysis, satellite imagery, and land-cover datasets. This outline does not claim to have downloaded or analyzed these sources.",
    "Before finalizing: confirm the boundary and affected settlements; collect issue-specific measurements, local knowledge, permissions, cost estimates, and maintenance needs.",
    "",
    "5. Suggested workflow and monitoring",
    "• Verify mapped locations and baseline conditions with field staff and the community.",
    "• Compare candidate actions with qualified technical staff, local authorities, costs, and environmental safeguards.",
    "• Record the selected action, responsible team, schedule, and approval before implementation.",
    "• Revisit the same points and compare measurements and photos over time; update the plan from verified results.",
    "",
    "6. Limitations and review",
    `This outline summarizes project details and Planner-approved field notes within the selected area. It does not analyze satellite images, prove causes, calculate flood risk, or replace hydrology/engineering studies. Area note: ${area.geometryAccuracy || "verify the selected area"}. A qualified Planner must review the evidence and add missing datasets before approving recommendations.`,
    "",
    `Generated in Watershed360 on ${new Date().toLocaleString()}.`,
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
  const project = plannerProjects.find((item) => item.id === generatorProject.value);
  if (!project) { generatorMessage.textContent = "Choose a saved project first."; return; }
  if (!selectedArea) { generatorMessage.textContent = "Choose an area and confirm its boundary before generating."; return; }
  if (!project.region?.trim()) { generatorMessage.textContent = "Add the planning city or village to this project before generating its outline."; return; }
  const normalize = (value) => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase().replace(/\b(district|taluk|taluka|tehsil|subdistrict|village|town|city)\b/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
  if (normalize(project.region) !== normalize(selectedArea.name)) {
    generatorMessage.textContent = `This project is for “${project.region}”, while the selected area is “${selectedArea.name}”. Update the project area or select the matching boundary first.`;
    return;
  }
  const approved = areaRecords.filter((record) => record.status === "approved");
  showOutline(makeOutline(project, approved, selectedArea));
  generatorMessage.textContent = `Draft created using ${approved.length} approved report${approved.length === 1 ? "" : "s"} inside ${selectedArea.name}. Rainfall, dam, terrain, and land-cover data are not connected yet; review the source panel and draft limitations.`;
});

downloadOutlineButton.addEventListener("click", () => {
  if (!currentOutline) return;
  const blob = new Blob([currentOutline], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "watershed360-planning-outline.txt";
  link.click();
  URL.revokeObjectURL(url);
});
copyOutlineButton.addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(currentOutline); generatorMessage.textContent = "Draft copied. You can paste it into your planning notes for review."; }
  catch { generatorMessage.textContent = "Clipboard access is unavailable. Use Download draft instead."; }
});
window.addEventListener("watershed:planner-projects", (event) => updateProjectChoices(event.detail));
window.addEventListener("watershed:planner-area-selected", (event) => { selectedArea = event.detail || null; updateGeneratorState(); });
window.addEventListener("watershed:planner-area-data", (event) => {
  selectedArea = event.detail?.area || null;
  areaRecords = Array.isArray(event.detail?.records) ? event.detail.records : [];
  updateGeneratorState();
});
generatorProject.addEventListener("change", updateGeneratorState);
updateProjectChoices(window.watershedPlannerProjects || []);
selectedArea = window.watershedSelectedPlannerArea || null;
areaRecords = window.watershedPlannerAreaRecords || [];
