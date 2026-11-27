// Planner evidence queue: show private field records and record review decisions.
const reviewClient = window.watershedSupabase;
const reviewQueue = document.querySelector("#field-review-queue");
const reviewCount = document.querySelector("#review-count");
const reviewCountDetail = document.querySelector("#review-count-detail");
let allPlannerRecords = [];
let selectedPlannerArea = null;
let plannerReviewerId = null;
let reviewRenderSequence = 0;
let expandedReviewDetails = null;
let expandedReviewToggle = null;

function pointOnRingSegment(point, start, end) {
  const segmentX = end[0] - start[0];
  const segmentY = end[1] - start[1];
  const lengthSquared = segmentX ** 2 + segmentY ** 2;
  // GeoJSON rings repeat the first coordinate at the end. That creates a
  // zero-length closing segment, which must only match the repeated vertex.
  if (lengthSquared <= 1e-18) {
    return Math.hypot(point[0] - start[0], point[1] - start[1]) <= 1e-9;
  }
  const cross = (point[1] - start[1]) * segmentX - (point[0] - start[0]) * segmentY;
  if (Math.abs(cross) > 1e-9) return false;
  const dot = (point[0] - start[0]) * segmentX + (point[1] - start[1]) * segmentY;
  if (dot < -1e-9) return false;
  return dot <= lengthSquared + 1e-9;
}

function pointInRing(point, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i];
    const b = ring[j];
    if (pointOnRingSegment(point, a, b)) return true;
    const crosses = ((a[1] > point[1]) !== (b[1] > point[1]))
      && point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0];
    if (crosses) inside = !inside;
  }
  return inside;
}

function pointInPolygon(point, rings) {
  if (!Array.isArray(rings) || !rings.length || !pointInRing(point, rings[0])) return false;
  return !rings.slice(1).some((hole) => pointInRing(point, hole));
}

function pointInSelectedArea(record, area) {
  const longitude = Number(record.longitude);
  const latitude = Number(record.latitude);
  if (!Number.isFinite(longitude) || !Number.isFinite(latitude) || Math.abs(longitude) > 180 || Math.abs(latitude) > 90) return false;

  // Approximate place circles are checked by distance, not by polygon rendering math.
  if (Number.isFinite(Number(area?.radiusKm)) && Number.isFinite(Number(area?.center?.latitude)) && Number.isFinite(Number(area?.center?.longitude))) {
    const radians = (degrees) => degrees * Math.PI / 180;
    const lat1 = radians(Number(area.center.latitude));
    const lat2 = radians(latitude);
    const deltaLat = lat2 - lat1;
    const deltaLon = radians(longitude - Number(area.center.longitude));
    const haversine = Math.sin(deltaLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2;
    const distanceKm = 6371.0088 * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
    return distanceKm <= Number(area.radiusKm);
  }

  const geometry = area?.feature?.geometry;
  const point = [longitude, latitude];
  if (geometry?.type === "Polygon") return pointInPolygon(point, geometry.coordinates);
  if (geometry?.type === "MultiPolygon") return geometry.coordinates.some((polygon) => pointInPolygon(point, polygon));
  return false;
}

function renderScopedQueue(records) {
  const renderId = ++reviewRenderSequence;
  expandedReviewDetails = null;
  expandedReviewToggle = null;
  if (!selectedPlannerArea) {
    reviewCount.textContent = "—";
    reviewCountDetail.textContent = "Choose an area to see submissions awaiting review.";
    reviewQueue.replaceChildren(reviewElement("div", "Choose an area above to see its field submissions. No records from other areas are shown.", "empty-state"));
    window.watershedPlannerAreaRecords = [];
    window.dispatchEvent(new CustomEvent("watershed:planner-area-data", { detail: { area: null, records: [] } }));
    return;
  }

  const scopedRecords = records.filter((record) => pointInSelectedArea(record, selectedPlannerArea));
  window.watershedPlannerAreaRecords = scopedRecords;
  window.dispatchEvent(new CustomEvent("watershed:planner-area-data", { detail: { area: selectedPlannerArea, records: scopedRecords } }));
  const pending = scopedRecords.filter((row) => row.status === "submitted" || row.status === "under_review").length;
  reviewCount.textContent = String(pending);
  reviewCountDetail.textContent = `Awaiting review within ${selectedPlannerArea.name}.`;
  reviewQueue.replaceChildren();
  if (!scopedRecords.length) {
    reviewQueue.append(reviewElement("div", `No geotagged field submissions are inside ${selectedPlannerArea.name}. Records without coordinates cannot be assigned to this area.`, "empty-state"));
    return;
  }
  if (!plannerReviewerId) {
    reviewQueue.append(reviewElement("div", "Your Planner role could not be confirmed. Sign in again and refresh the page.", "field-error"));
    return;
  }
  if (renderId !== reviewRenderSequence) return;
  reviewQueue.replaceChildren(...scopedRecords.map((record) => renderReviewFile(record, plannerReviewerId)));
}

function renderReviewFile(record, userId) {
  const file = document.createElement("article");
  file.className = "field-observation-file";
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "field-observation-file-toggle";
  toggle.setAttribute("aria-expanded", "false");
  const summary = document.createElement("span");
  summary.className = "field-observation-file-summary";
  const titleText = String(record.observation_type || "general").replaceAll("_", " ");
  const title = reviewElement("strong", titleText.charAt(0).toUpperCase() + titleText.slice(1));
  const place = reviewElement("span", record.landmark || "Location label not recorded");
  const observed = record.observed_at ? new Date(record.observed_at).toLocaleString() : "Date not recorded";
  const severity = { not_assessed: "Not assessed", low: "Low", medium: "Medium", high: "High" }[record.severity] || "Not recorded";
  const meta = reviewElement("span", `${observed} · ${severity}`);
  summary.append(title, place, meta);
  const status = reviewElement("span", String(record.status || "submitted").replaceAll("_", " "), "project-stage");
  const chevron = reviewElement("span", "⌄", "field-observation-file-chevron");
  chevron.setAttribute("aria-hidden", "true");
  toggle.append(summary, status, chevron);
  const details = document.createElement("div");
  details.className = "field-observation-file-details";
  details.hidden = true;
  toggle.addEventListener("click", async () => {
    if (!details.hidden) {
      details.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
      file.classList.remove("is-open");
      expandedReviewDetails = null;
      expandedReviewToggle = null;
      return;
    }
    if (expandedReviewDetails && expandedReviewDetails !== details) {
      expandedReviewDetails.hidden = true;
      expandedReviewToggle?.setAttribute("aria-expanded", "false");
      expandedReviewToggle?.closest(".field-observation-file")?.classList.remove("is-open");
    }
    expandedReviewDetails = details;
    expandedReviewToggle = toggle;
    details.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
    file.classList.add("is-open");
    if (details.dataset.loaded === "true" || details.dataset.loading === "true") return;
    details.dataset.loading = "true";
    details.append(reviewElement("p", "Opening photo and report details…", "empty-state compact-empty"));
    const detailCard = await renderReviewRecord(record, userId);
    if (!file.isConnected) return;
    details.replaceChildren(detailCard);
    details.dataset.loaded = "true";
    details.dataset.loading = "false";
  });
  file.append(toggle, details);
  return file;
}
function reviewElement(tag, text, className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function reviewButton(label, status, record, userId, noteInput, message) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = status === "rejected" ? "button button-outline" : "button button-primary";
  button.textContent = label;
  button.addEventListener("click", async () => {
    button.disabled = true;
    message.textContent = "Saving review decision…";
    const { error } = await reviewClient.from("field_observations").update({
      status,
      reviewed_by: userId,
      reviewed_at: new Date().toISOString(),
      review_note: noteInput.value.trim() || null,
    }).eq("id", record.id);
    if (error) {
      message.textContent = `Could not save review: ${error.message}`;
      button.disabled = false;
      return;
    }
    message.textContent = `Record marked ${status.replaceAll("_", " ")}.`;
    await loadReviewQueue();
  });
  return button;
}

async function renderReviewRecord(record, userId) {
  const card = document.createElement("article");
  card.className = "field-observation-card";
  const heading = document.createElement("div");
  heading.className = "field-review-heading";
  const titleText = record.observation_type.replaceAll("_", " ");
  const title = reviewElement("h3", titleText.charAt(0).toUpperCase() + titleText.slice(1));
  const status = reviewElement("span", record.status.replaceAll("_", " "), "project-stage");
  heading.append(title, status);
  card.append(heading, reviewElement("p", record.notes));
  if (record.landmark) card.append(reviewElement("p", `Site: ${record.landmark}`, "field-observation-meta"));
  const severityLabel = { not_assessed: "Not assessed", low: "Low", medium: "Medium", high: "High" }[record.severity] || "Not recorded";
  const changeLabel = { first_visit: "First visit", improving: "Improving", unchanged: "No clear change", worsening: "Worsening", unknown: "Not sure" }[record.change_since_previous_visit] || "Not recorded";
  card.append(reviewElement("p", `Severity: ${severityLabel} · Change since last visit: ${changeLabel}`, "field-observation-meta"));
  const accuracy = record.location_accuracy_m == null ? "accuracy not provided" : `GPS ±${Math.round(record.location_accuracy_m)} m`;
  const locationSource = { photo_exif: "GPS from photo metadata", photo_overlay: "Location read from printed photo label", device_gps: "Current device GPS", map_pin: "Manually selected map point" }[record.location_source] || "Selected location";
  card.append(reviewElement("p", `${new Date(record.observed_at).toLocaleString()} · ${locationSource} · ${accuracy}`, "field-observation-meta"));

  if (Number.isFinite(record.latitude) && Number.isFinite(record.longitude)) {
    card.append(reviewElement("p", `GPS point: ${record.latitude.toFixed(5)}, ${record.longitude.toFixed(5)}`, "field-observation-meta"));
  }

  // Signed links expire and are issued only after Storage RLS allows this Planner.
  if (record.photo_path) {
    const { data: photo, error: photoError } = await reviewClient.storage.from("field-photos").createSignedUrl(record.photo_path, 900);
    if (!photoError && photo?.signedUrl) {
      const image = document.createElement("img");
      image.src = photo.signedUrl;
      image.alt = `Field photo for ${titleText} observation`;
      image.loading = "lazy";
      image.className = "field-evidence-photo";
      card.append(image);
    } else {
      card.append(reviewElement("p", "The attached photo could not be opened. Location and notes are still available.", "field-error"));
    }
  } else {
    card.append(reviewElement("p", "No photo attached. Review the selected location and field notes."));
  }

  const noteLabel = document.createElement("label");
  noteLabel.className = "review-note-label";
  noteLabel.append(document.createTextNode("Planner review note (optional)"));
  const noteInput = document.createElement("textarea");
  noteInput.rows = 2;
  noteInput.maxLength = 1000;
  noteInput.value = record.review_note || "";
  noteInput.setAttribute("aria-label", "Planner review note");
  noteLabel.append(noteInput);
  card.append(noteLabel);

  const actions = document.createElement("div");
  actions.className = "planner-project-actions";
  const message = reviewElement("p", "", "project-message");
  actions.append(
    reviewButton("Mark in review", "under_review", record, userId, noteInput, message),
    reviewButton("Approve evidence", "approved", record, userId, noteInput, message),
    reviewButton("Reject evidence", "rejected", record, userId, noteInput, message),
  );
  card.append(actions, message);
  return card;
}

async function loadReviewQueue() {
  if (!reviewClient) return;
  const { data: { session } } = await reviewClient.auth.getSession();
  if (!session) return;
  const { data: profile, error: profileError } = await reviewClient.from("profiles").select("role").eq("user_id", session.user.id).maybeSingle();
  if (profileError || profile?.role !== "planner") return;
  plannerReviewerId = session.user.id;

  reviewQueue.replaceChildren(reviewElement("div", "Loading field submissions…", "empty-state"));
  const { data, error } = await reviewClient.rpc("planner_field_observations_v2");
  if (error) {
    reviewQueue.replaceChildren(reviewElement("p", `Could not load the queue: ${error.message}. Run supabase/field_observation_planning_details.sql in Supabase first.`, "field-error"));
    return;
  }

  allPlannerRecords = data || [];
  window.watershedPlannerRecords = allPlannerRecords;
  window.dispatchEvent(new CustomEvent("watershed:planner-records", { detail: allPlannerRecords }));
  renderScopedQueue(allPlannerRecords);
}

window.addEventListener("watershed:planner-area-selected", (event) => {
  selectedPlannerArea = event.detail || null;
  renderScopedQueue(allPlannerRecords);
});
document.querySelector("#refresh-review-queue").addEventListener("click", loadReviewQueue);
loadReviewQueue();
