// Create and review projects using the Supabase row-security rules.
const plannerClient = window.watershedSupabase;
const projectForm = document.querySelector("#project-form");
const projectList = document.querySelector("#project-list");
const projectMessage = document.querySelector("#project-message");
const saveProjectButton = document.querySelector("#save-project-button");
const toggleProjectFormButton = document.querySelector("#toggle-project-form");
const projectCount = document.querySelector("#project-count");
const projectCountDetail = document.querySelector("#project-count-detail");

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

  const details = [project.watershed_name, project.region, project.project_type, project.status]
    .filter(Boolean)
    .join(" · ");
  if (details) card.append(makeTextElement("p", "planner-project-meta", details));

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
    .select("id, name, summary, watershed_name, region, project_type, status, approved_for_public, approved_by, approved_at, is_published, published_at, created_at")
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

  const formData = new FormData(projectForm);
  const newProject = {
    name: formData.get("name").trim(),
    watershed_name: formData.get("watershed_name").trim(),
    region: formData.get("region").trim(),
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

  const { error } = await plannerClient.from("watershed_projects").insert(newProject);
  if (error) {
    showProjectMessage(`Could not save the project: ${error.message}`, "error");
  } else {
    projectForm.reset();
    projectForm.hidden = true;
    toggleProjectFormButton.setAttribute("aria-expanded", "false");
    showProjectMessage("Project saved as a private draft. Review it before approving or publishing.", "success");
    await loadProjects();
  }

  saveProjectButton.disabled = false;
  saveProjectButton.textContent = "Save draft";
}

function openProjectForm() {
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
  projectForm.hidden = true;
  toggleProjectFormButton.setAttribute("aria-expanded", "false");
});
document.querySelectorAll("[data-open-project-form]").forEach((button) => button.addEventListener("click", openProjectForm));

startPlannerProjects();
