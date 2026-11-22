// Field submission page: read optional photo tags and keep the chosen site point explicit.
const fieldClient = window.watershedSupabase;
const observationForm = document.querySelector("#observation-form");
const photoInput = document.querySelector("#field-photo");
const observedAtInput = document.querySelector("#observed-at");
const submitObservationButton = document.querySelector("#submit-observation");
const locationMessage = document.querySelector("#location-message");
const locationResult = document.querySelector("#location-result");
const fieldMessage = document.querySelector("#field-message");
const gpsSummary = document.querySelector("#gps-summary");
const myObservations = document.querySelector("#my-observations");
let selectedLocation = null;

function showFieldMessage(message, state = "info") {
  fieldMessage.textContent = message;
  fieldMessage.dataset.state = state;
}

function element(tag, text, className = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

// Convert a Date into the browser-local format required by a datetime-local input.
function toLocalDateTimeValue(date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function getObservationTimestamp() {
  const value = observedAtInput.value;
  return value ? new Date(value).toISOString() : new Date().toISOString();
}

function selectLocation(location) {
  selectedLocation = location;
  window.watershedFieldPoint = { ...location };
  window.watershedAddressLookupPoint = { latitude: location.latitude, longitude: location.longitude, source: location.source, accuracy: location.accuracy };
  window.dispatchEvent(new CustomEvent("watershed:address-point", { detail: window.watershedAddressLookupPoint }));
  window.dispatchEvent(new CustomEvent("watershed:field-point", { detail: window.watershedFieldPoint }));
  selectedLocation.observedAt = getObservationTimestamp();
  const { latitude, longitude, accuracy, source } = selectedLocation;
  const sourceLabel = "GPS from photo";
  const accuracyText = accuracy == null ? "accuracy not provided" : `accuracy about ±${Math.round(accuracy)} m`;
  locationResult.textContent = `${sourceLabel}: ${latitude.toFixed(6)}, ${longitude.toFixed(6)} (${accuracyText}).`;
  gpsSummary.textContent = sourceLabel;
  submitObservationButton.disabled = false;
  submitObservationButton.textContent = "Submit observation for Planner review";
}

function clearSelectedLocation(message) {
  selectedLocation = null;
  window.watershedFieldPoint = null;
  window.watershedAddressLookupPoint = null;
  window.dispatchEvent(new CustomEvent("watershed:address-point", { detail: null }));
  window.dispatchEvent(new CustomEvent("watershed:field-point", { detail: null }));
  locationResult.textContent = "No location selected. Choose an original photo with embedded GPS coordinates first.";
  gpsSummary.textContent = "Not captured";
  submitObservationButton.disabled = true;
  submitObservationButton.textContent = "Choose a geotagged photo first";
  if (message) locationMessage.textContent = message;
}

function parseExifDate(value, timezoneOffset) {
  let parts;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    // exifr revives EXIF dates using the browser's local time zone; keep the camera's displayed date parts.
    parts = [value.getFullYear(), value.getMonth() + 1, value.getDate(), value.getHours(), value.getMinutes(), value.getSeconds()];
  } else if (typeof value === "string") {
    // EXIF commonly stores YYYY:MM:DD HH:mm:ss; this timestamp may have no timezone tag.
    const match = value.match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
    if (match) parts = match.slice(1).map(Number);
  }
  if (!parts) return null;

  const [year, month, day, hour, minute, second] = parts;
  // OffsetTimeOriginal lets us convert camera-local time to an exact instant when available.
  const offsetMatch = typeof timezoneOffset === "string" && timezoneOffset.match(/^([+-])(\d{2}):(\d{2})$/);
  if (offsetMatch) {
    const sign = offsetMatch[1] === "+" ? 1 : -1;
    const offsetMinutes = sign * (Number(offsetMatch[2]) * 60 + Number(offsetMatch[3]));
    return new Date(Date.UTC(year, month - 1, day, hour, minute, second) - offsetMinutes * 60000);
  }

  // If the photo has no offset tag, retain its local camera time and let the user verify it.
  return new Date(year, month - 1, day, hour, minute, second);
}

async function readPhotoMetadata() {
  const photo = photoInput.files[0];
  clearSelectedLocation("Checking the photo for embedded GPS and capture time…");
  if (!photo) return;

  if (!window.exifr) {
    locationMessage.textContent = "Photo metadata reader did not load. Reload the page and choose the original geotagged photo again.";
    return;
  }

  try {
    // EXIF is read locally in this browser; it is not sent to a metadata service.
    const [gps, tags] = await Promise.all([
      window.exifr.gps(photo),
      window.exifr.parse(photo, ["DateTimeOriginal", "CreateDate", "OffsetTimeOriginal"]),
    ]);
    const photoDate = parseExifDate(tags?.DateTimeOriginal || tags?.CreateDate, tags?.OffsetTimeOriginal);
    if (photoDate) observedAtInput.value = toLocalDateTimeValue(photoDate);

    if (gps && Number.isFinite(gps.latitude) && Number.isFinite(gps.longitude)) {
      selectLocation({ latitude: gps.latitude, longitude: gps.longitude, accuracy: null, source: "photo_exif" });
      locationMessage.textContent = photoDate
        ? "Found the original GPS coordinates and capture time in this photo. Check them before submitting."
        : "Found GPS coordinates in this photo. No capture-time tag was found; check or enter the time.";
    } else {
      locationMessage.textContent = photoDate
        ? "This photo has a capture time but no GPS coordinates. Choose the original geotagged photo."
        : "No GPS coordinates were found. Choose the original geotagged photo; enter the observation time if needed.";
    }
  } catch (error) {
    locationMessage.textContent = "Could not read photo tags. Choose the original geotagged photo and try again.";
  }
}

function renderMyObservations(rows) {
  myObservations.replaceChildren();
  document.querySelector("#field-count").textContent = String(rows.length);
  if (!rows.length) {
    myObservations.append(element("div", "No field submissions yet. Submit your first real site observation.", "empty-state"));
    return;
  }
  for (const row of rows) {
    const card = document.createElement("article");
    card.className = "field-observation-card";
    const title = row.observation_type.replaceAll("_", " ");
    card.append(element("h3", title.charAt(0).toUpperCase() + title.slice(1)));
    if (row.landmark) card.append(element("p", `Site: ${row.landmark}`, "field-observation-meta"));
    const severityLabel = { not_assessed: "Not assessed", low: "Low", medium: "Medium", high: "High" }[row.severity] || "Not recorded";
    const changeLabel = { first_visit: "First visit", improving: "Improving", unchanged: "No clear change", worsening: "Worsening", unknown: "Not sure" }[row.change_since_previous_visit] || "Not recorded";
    card.append(element("p", `Severity: ${severityLabel} · Change: ${changeLabel}`, "field-observation-meta"));
    card.append(element("p", row.notes));
    const accuracy = row.location_accuracy_m == null ? "accuracy not provided" : `accuracy ±${Math.round(row.location_accuracy_m)} m`;
    card.append(element("p", `${new Date(row.observed_at).toLocaleString()} · ${row.location_source.replaceAll("_", " ")} · ${accuracy} · ${row.status.replaceAll("_", " ")}`, "field-observation-meta"));
    myObservations.append(card);
  }
}

async function loadMyObservations() {
  if (!fieldClient) return;
  const { data: { session } } = await fieldClient.auth.getSession();
  if (!session) return;
  const { data: profile, error: profileError } = await fieldClient.from("profiles").select("role").eq("user_id", session.user.id).maybeSingle();
  if (profileError || profile?.role !== "field_worker") return;
  const { data, error } = await fieldClient.from("field_observations")
    .select("id, observation_type, notes, landmark, severity, change_since_previous_visit, status, observed_at, location_accuracy_m, location_source")
    .order("observed_at", { ascending: false });
  if (error) {
    myObservations.replaceChildren(element("p", `Could not load your submissions: ${error.message}`, "field-error"));
    return;
  }
  renderMyObservations(data || []);
}

async function submitObservation(event) {
  event.preventDefault();
  if (!observationForm.reportValidity()) return;
  if (!selectedLocation) {
    showFieldMessage("Choose an original photo that contains GPS coordinates.", "error");
    return;
  }

  const photo = photoInput.files[0];
  const allowedTypes = ["image/jpeg", "image/png", "image/webp"];
  if (!photo || !allowedTypes.includes(photo.type) || photo.size > 10 * 1024 * 1024) {
    showFieldMessage("Choose a JPG, PNG, or WebP photo smaller than 10 MB.", "error");
    return;
  }

  submitObservationButton.disabled = true;
  submitObservationButton.textContent = "Uploading private photo…";
  showFieldMessage("Saving your photo and selected location securely…");

  const { data: { session } } = await fieldClient.auth.getSession();
  if (!session) {
    showFieldMessage("Your sign-in session ended. Sign in again and retry.", "error");
    return;
  }
  const extension = photo.type === "image/jpeg" ? "jpg" : photo.type === "image/png" ? "png" : "webp";
  const photoPath = `${session.user.id}/${crypto.randomUUID()}.${extension}`;
  const { error: uploadError } = await fieldClient.storage.from("field-photos").upload(photoPath, photo, { contentType: photo.type, upsert: false });
  if (uploadError) {
    showFieldMessage(`Photo upload failed: ${uploadError.message}. Check that the field storage SQL was run.`, "error");
    submitObservationButton.disabled = false;
    return;
  }

  const formData = new FormData(observationForm);
  const { error: insertError } = await fieldClient.rpc("submit_field_observation_v2", {
    p_observation_type: formData.get("observation_type"),
    p_notes: formData.get("notes").trim(),
    p_landmark: formData.get("landmark").trim(),
    p_location_geojson: { type: "Point", coordinates: [selectedLocation.longitude, selectedLocation.latitude] },
    p_photo_path: photoPath,
    p_location_accuracy_m: selectedLocation.accuracy,
    p_observed_at: getObservationTimestamp(),
    p_location_source: selectedLocation.source,
    p_severity: formData.get("severity"),
    p_change_since_previous_visit: formData.get("change_since_previous_visit"),
  });

  if (insertError) {
    // Avoid leaving an orphaned image when the database rejects its observation row.
    await fieldClient.storage.from("field-photos").remove([photoPath]);
    showFieldMessage(`Observation was not saved: ${insertError.message}. Check that upgrade_photo_location_sources.sql was run.`, "error");
    submitObservationButton.disabled = false;
    submitObservationButton.textContent = "Submit observation for Planner review";
    return;
  }

  observationForm.reset();
  observedAtInput.value = toLocalDateTimeValue(new Date());
  clearSelectedLocation("Choose an original geotagged photo to read its GPS tags.");
  showFieldMessage("Observation submitted privately. A Planner can now review the photo, location source, and time.", "success");
  await loadMyObservations();
}

observedAtInput.value = toLocalDateTimeValue(new Date());
photoInput.addEventListener("change", readPhotoMetadata);
observedAtInput.addEventListener("change", () => {
  if (selectedLocation) selectedLocation.observedAt = getObservationTimestamp();
});
observationForm.addEventListener("submit", submitObservation);
document.querySelector("#refresh-observations").addEventListener("click", loadMyObservations);
loadMyObservations();
