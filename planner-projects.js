// Create and review projects using the Supabase row-security rules.
const plannerClient = window.watershedSupabase;
const projectForm = document.querySelector("#project-form");
const projectList = document.querySelector("#project-list");
const projectMessage = document.querySelector("#project-message");
const saveProjectButton = document.querySelector("#save-project-button");
const toggleProjectFormButton = document.querySelector("#toggle-project-form");
const projectCount = document.querySelector("#project-count");
const projectCountDetail = document.querySelector("#project-count-detail");
const projectScopeArea = document.querySelector("#project-scope-area");
const projectScopeEvidence = document.querySelector("#project-scope-evidence");

function refreshProjectScope() {
  const area = window.watershedSelectedPlannerArea;
  const records = window.watershedPlannerAreaRecords || [];
  const regionInput = document.querySelector("#project-region");
  if (!area) {
    projectScopeArea.textContent = "Choose a village, town, taluk, or district above";
    projectScopeEvidence.textContent = "The project needs a selected area so field reports can be matched by their GPS coordinates.";
    if (regionInput) regionInput.value = "";
    return;
  }
  projectScopeArea.textContent = `${area.name} · ${area.type.replaceAll("_", " ")}`;
  const photoCount = records.filter((record) => Boolean(record.photo_path)).length;
  projectScopeEvidence.textContent = `${records.length} field report${records.length === 1 ? "" : "s"} match this area, including ${photoCount} private photo${photoCount === 1 ? "" : "s"}. Unassigned reports will link to this project; reports already assigned elsewhere will stay with their current project.`;
  if (regionInput) regionInput.value = area.name;
}

function selectedGeometryWkt(area) {
  const geometry = area?.feature?.geometry;
  const polygons = geometry?.type === "Polygon" ? [geometry.coordinates]
    : geometry?.type === "MultiPolygon" ? geometry.coordinates : null;
  if (!polygons?.length) throw new Error("The selected area does not contain a usable boundary.");
  const polygonText = polygons.map((rings) => `(${rings.map((ring) => {
    if (!Array.isArray(ring) || ring.length < 4) throw new Error("The selected area boundary is incomplete.");
    return `(${ring.map((coordinate) => {
      const longitude = Number(coordinate[0]);
      const latitude = Number(coordinate[1]);
      if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) throw new Error("The selected area has invalid coordinates.");
      return `${longitude} ${latitude}`;
    }).join(", ")})`;
  }).join(", ")})`).join(", ");
  return `SRID=4326;MULTIPOLYGON(${polygonText})`;
}
function showProjectMessage(text, state = "info") {
  projectMessage.textContent = text;
  projectMessage.dataset.state = state;
}

function makeTextElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = text;
  return element;
}

function projectStage(project) {
  if (project.is_published && project.approved_for_public) return "Published for citizens";
  if (project.approved_for_public) return "Approved · Draft";
  return "Private draft";
}

function makeActionButton(label, className, handler) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  button.addEventListener("click", handler);
  return button;
}

function renderProject(project) {
  const card = document.createElement("article");
  card.className = "planner-project-card";

  const heading = document.createElement("div");
  heading.className = "planner-project-heading";
  const title = makeTextElement("h3", "", project.name);
  const stage = makeTextElement("span", "project-stage", projectStage(project));
  heading.append(title, stage);
  card.append(heading);

  if (project.summary) card.append(makeTextElement("p", "planner-project-summary", project.summary));

  const details = [project.watershed_name, project.region, project.planning_area_type, project.project_type, project.status]
    .filter(Boolean)
    .join(" · ");
  if (details) card.append(makeTextElement("p", "planner-project-meta", details));
  if (project.planning_area_accuracy) card.append(makeTextElement("p", "planner-project-meta", `Area detail: ${project.planning_area_accuracy}`));
  if (project.planning_data_sources?.length) {
    const sourceLabels = { dams_reservoirs: "Dams/reservoirs", rainfall: "Rainfall", elevation_drainage: "Elevation/drainage", land_cover: "Land cover/satellite" };
    card.append(makeTextElement("p", "planner-project-meta", `Data to connect: ${project.planning_data_sources.map((source) => sourceLabels[source] || source).join(", ")} · not downloaded yet`));
  }

  const actions = document.createElement("div");
  actions.className = "planner-project-actions";

  if (!project.approved_for_public) {
    actions.append(makeActionButton("Approve for public", "button button-outline", () => updateProjectApproval(project, true)));
  } else {
    actions.append(makeActionButton("Withdraw approval", "button button-outline", () => updateProjectApproval(project, false)));
    if (!project.is_published) {
      actions.append(makeActionButton("Publish for citizens", "button button-primary", () => updateProjectPublication(project, true)));
    }
  }

  if (project.is_published) {
    actions.append(makeActionButton("Unpublish", "button button-outline", () => updateProjectPublication(project, false)));
  }

  card.append(actions);
  return card;
}

function renderProjects(projects) {
  window.watershedPlannerProjects = projects;
  window.dispatchEvent(new CustomEvent("watershed:planner-projects", { detail: projects }));
  projectList.replaceChildren();
  projectCount.textContent = String(projects.length);
  const published = projects.filter((project) => project.is_published && project.approved_for_public).length;
  const drafts = projects.length - published;
  projectCountDetail.textContent = `${drafts} draft${drafts === 1 ? "" : "s"} · ${published} published`;

  if (!projects.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state compact-empty";
    empty.append(
      makeTextElement("strong", "", "No projects have been added"),
      makeTextElement("p", "", "Create a real project draft to begin planning. No example records are included.")
    );
    projectList.append(empty);
    return;
  }

  for (const project of projects) projectList.append(renderProject(project));
}

async function loadProjects() {
  if (!plannerClient) {
    showProjectMessage("Supabase did not load. Refresh the page and check your connection.", "error");
    return;
  }

  const { data, error } = await plannerClient
    .from("watershed_projects")
    .select("id, name, summary, watershed_name, region, planning_area_type, planning_area_accuracy, planning_data_sources, project_type, status, approved_for_public, approved_by, approved_at, is_published, published_at, created_at")
    .order("created_at", { ascending: false });

  if (error) {
    showProjectMessage(`Could not load projects: ${error.message}`, "error");
    return;
  }

  renderProjects(data || []);
}

async function updateProjectApproval(project, approve) {
  const { data: { session } } = await plannerClient.auth.getSession();
  const update = approve
    ? { approved_for_public: true, approved_by: session?.user.id, approved_at: new Date().toISOString() }
    : { approved_for_public: false, approved_by: null, approved_at: null, is_published: false, published_at: null };

  showProjectMessage(approve ? "Recording planner approval…" : "Withdrawing approval…");
  const { error } = await plannerClient.from("watershed_projects").update(update).eq("id", project.id);
  if (error) {
    showProjectMessage(`Could not update approval: ${error.message}`, "error");
    return;
  }
  showProjectMessage(approve ? "Project approved. Publish it separately when ready." : "Approval withdrawn; the project is now private.", "success");
  await loadProjects();
}

async function updateProjectPublication(project, publish) {
  if (publish && !project.approved_for_public) {
    showProjectMessage("Approve this project before publishing it.", "error");
    return;
  }

  const update = publish
    ? { is_published: true, published_at: new Date().toISOString() }
    : { is_published: false, published_at: null };

  showProjectMessage(publish ? "Publishing project for citizens…" : "Removing project from the public page…");
  const { error } = await plannerClient.from("watershed_projects").update(update).eq("id", project.id);
  if (error) {
    showProjectMessage(`Could not update publication: ${error.message}`, "error");
    return;
  }
  showProjectMessage(publish ? "Project published for citizens." : "Project unpublished and now private.", "success");
  await loadProjects();
}

async function saveProject(event) {
  event.preventDefault();
  if (!projectForm.reportValidity()) return;

  const area = window.watershedSelectedPlannerArea;
  if (!area?.feature?.geometry) {
    showProjectMessage("Choose a district, taluk, town, or village above before saving. This connects the draft to the matching field reports.", "error");
    document.querySelector("#planning-area-title")?.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  const formData = new FormData(projectForm);
  let boundary;
  try {
    boundary = selectedGeometryWkt(area);
  } catch (error) {
    showProjectMessage(error.message, "error");
    return;
  }
  const newProject = {
    name: formData.get("name").trim(),
    watershed_name: formData.get("watershed_name").trim(),
    region: area.name,
    planning_area_type: area.type,
    planning_area_accuracy: area.geometryAccuracy || "boundary detail not provided",
    planning_data_sources: formData.getAll("planning_data_sources"),
    boundary,
    project_type: formData.get("project_type").trim(),
    summary: formData.get("summary").trim(),
    status: formData.get("status"),
    // Every project starts private; approval and publication are separate actions.
    approved_for_public: false,
    is_published: false,
  };

  saveProjectButton.disabled = true;
  saveProjectButton.textContent = "Saving draft…";
  showProjectMessage("Saving the project to Supabase…");

  const { data: project, error } = await plannerClient.from("watershed_projects").insert(newProject).select("id").single();
  if (error) {
    showProjectMessage(`Could not save the project: ${error.message}`, "error");
  } else {
    const matchingRecords = window.watershedPlannerAreaRecords || [];
    const matchingIds = [...new Set(matchingRecords.map((record) => record.id).filter(Boolean))];
    let linkMessage = "No matching field reports were available to link.";
    if (matchingIds.length) {
      let linkedCount = 0;
      let unassignedCount = 0;
      let linkError = null;
      for (let offset = 0; offset < matchingIds.length; offset += 100) {
        const idBatch = matchingIds.slice(offset, offset + 100);
        const { data: currentLinks, error: lookupError } = await plannerClient
          .from("field_observations")
          .select("id, project_id")
          .in("id", idBatch);
        if (lookupError) { linkError = lookupError; break; }
        const unassignedIds = (currentLinks || []).filter((record) => !record.project_id).map((record) => record.id);
        unassignedCount += unassignedIds.length;
        if (!unassignedIds.length) continue;
        const { data: linked, error: updateError } = await plannerClient
          .from("field_observations")
          .update({ project_id: project.id })
          .in("id", unassignedIds)
          .is("project_id", null)
          .select("id");
        if (updateError) { linkError = updateError; break; }
        linkedCount += linked?.length || 0;
      }
      linkMessage = linkError
        ? `The project was saved, but field-report linking stopped after ${linkedCount} reports: ${linkError.message}`
        : linkedCount
          ? `${linkedCount} unassigned field report${linkedCount === 1 ? "" : "s"} linked to the project.`
          : unassignedCount === 0
            ? "Matching reports were already linked to another project, so they were left there."
            : "No reports were linked. Refresh the area and try again.";
    }
    projectForm.reset();
    refreshProjectScope();
    projectForm.hidden = true;
    toggleProjectFormButton.setAttribute("aria-expanded", "false");
    const linkFailed = linkMessage.startsWith("The project was saved, but") || linkMessage.startsWith("No reports were linked");
    showProjectMessage(`Project saved as a private draft. ${linkMessage} Requested dataset layers are saved as a checklist only; they are not downloaded yet.`, linkFailed ? "error" : "success");
    await loadProjects();
  }

  saveProjectButton.disabled = false;
  saveProjectButton.textContent = "Save draft";
}

function openProjectForm() {
  refreshProjectScope();
  projectForm.hidden = false;
  toggleProjectFormButton.setAttribute("aria-expanded", "true");
  document.querySelector("#project-name").focus();
  projectForm.scrollIntoView({ behavior: "smooth", block: "center" });
}

async function startPlannerProjects() {
  if (!plannerClient) return;

  const { data: { session } } = await plannerClient.auth.getSession();
  if (!session) return;
  const { data: profile, error } = await plannerClient
    .from("profiles")
    .select("role")
    .eq("user_id", session.user.id)
    .maybeSingle();

  // Keep data controls inactive unless Supabase confirms the Planner role.
  if (error || profile?.role !== "planner") return;
  await loadProjects();
}

projectForm.addEventListener("submit", saveProject);
toggleProjectFormButton.addEventListener("click", () => {
  if (projectForm.hidden) openProjectForm();
  else {
    projectForm.hidden = true;
    toggleProjectFormButton.setAttribute("aria-expanded", "false");
  }
});
document.querySelector("#cancel-project-button").addEventListener("click", () => {
  projectForm.reset();
  refreshProjectScope();
  projectForm.hidden = true;
  toggleProjectFormButton.setAttribute("aria-expanded", "false");
});
document.querySelectorAll("[data-open-project-form]").forEach((button) => button.addEventListener("click", openProjectForm));

window.addEventListener("watershed:planner-area-selected", refreshProjectScope);
window.addEventListener("watershed:planner-area-data", refreshProjectScope);
refreshProjectScope();
startPlannerProjects();
