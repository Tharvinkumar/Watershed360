// Planner evidence queue: show private field records and record review decisions.
const reviewClient = window.watershedSupabase;
const reviewQueue = document.querySelector("#field-review-queue");
const reviewCount = document.querySelector("#review-count");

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

  reviewQueue.replaceChildren(reviewElement("div", "Loading field submissions…", "empty-state"));
  const { data, error } = await reviewClient.rpc("planner_field_observations_v2");
  if (error) {
    reviewQueue.replaceChildren(reviewElement("p", `Could not load the queue: ${error.message}. Run supabase/field_observation_planning_details.sql in Supabase first.`, "field-error"));
    return;
  }

  const records = data || [];
  window.watershedPlannerRecords = records;
  window.dispatchEvent(new CustomEvent("watershed:planner-records", { detail: records }));
  reviewCount.textContent = String(records.filter((row) => row.status === "submitted" || row.status === "under_review").length);
  reviewQueue.replaceChildren();
  if (!records.length) {
    reviewQueue.append(reviewElement("div", "No field observations have been submitted yet. After a Field worker sends one, it will appear here.", "empty-state"));
    return;
  }
  for (const record of records) reviewQueue.append(await renderReviewRecord(record, session.user.id));
}

document.querySelector("#refresh-review-queue").addEventListener("click", loadReviewQueue);
loadReviewQueue();
