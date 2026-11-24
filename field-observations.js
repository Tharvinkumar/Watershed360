// Field submission page: read optional photo tags and keep the chosen site point explicit.
const fieldClient = window.watershedSupabase;
const observationForm = document.querySelector("#observation-form");
const photoInput = document.querySelector("#field-photo");
const readPhotoLocationButton = document.querySelector("#read-photo-location");
const photoLocationReadResult = document.querySelector("#photo-location-read-result");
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
  const sourceLabel = {
    photo_exif: "GPS from photo",
    photo_overlay: "Location read from photo label",
    device_gps: "Current device GPS",
    map_pin: "Approximate map point",
  }[source] || "Selected location";
  const accuracyText = accuracy == null ? "accuracy not provided" : `accuracy about ±${Math.round(accuracy)} m`;
  locationResult.textContent = `${sourceLabel}: ${latitude.toFixed(6)}, ${longitude.toFixed(6)} (${accuracyText}). Check the map point before submitting.`;
  locationMessage.textContent = "Location selected. You can submit without a photo; use the address button to fill in the nearby street or place.";
  gpsSummary.textContent = sourceLabel;
  submitObservationButton.disabled = false;
  submitObservationButton.textContent = "Submit observation for Planner review";
}

// The shared map sends selected current-GPS, map-pin, or photo locations here.
window.addEventListener("watershed:field-location-selected", (event) => {
  const point = event.detail;
  if (!point || !Number.isFinite(point.latitude) || !Number.isFinite(point.longitude)) return;
  selectLocation(point);
});

function clearSelectedLocation(message) {
  selectedLocation = null;
  window.watershedFieldPoint = null;
  window.watershedAddressLookupPoint = null;
  window.dispatchEvent(new CustomEvent("watershed:address-point", { detail: null }));
  window.dispatchEvent(new CustomEvent("watershed:field-point", { detail: null }));
  locationResult.textContent = "No location selected yet. Use current location, click a point on the map, or choose a photo with GPS tags.";
  gpsSummary.textContent = "Not captured";
  submitObservationButton.disabled = true;
  submitObservationButton.textContent = "Select a location before submitting";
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
  readPhotoLocationButton.disabled = !photo;
  if (!photo) {
    locationMessage.textContent = selectedLocation
      ? "Photo removed. Your selected location is still available; a photo is optional."
      : "A photo is optional. Select a location using current GPS or the map before submitting.";
    return;
  }

  locationMessage.textContent = "Checking the photo for an optional capture time and GPS point…";

  if (!window.exifr) {
    locationMessage.textContent = "The photo metadata reader did not load. You can still submit with the selected current location; photo GPS is optional.";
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
        ? "This photo has a capture time but no GPS coordinates. The selected device/map location will be used."
        : "No GPS coordinates were found in this photo. That is okay; the selected device/map location will be used.";
    }
  } catch (error) {
    locationMessage.textContent = "Could not read optional photo tags. You can still submit with the selected device/map location.";
  }
}

function readPrintedCoordinates(text) {
  const latitudeMatch = text.match(/\blat(?:itude)?\s*[:=]?\s*(-?\d{1,2}(?:\.\d+)?)/i);
  const longitudeMatch = text.match(/\b(?:long(?:itude)?|lon|lng)\s*[:=]?\s*(-?\d{1,3}(?:\.\d+)?)/i);
  if (!latitudeMatch || !longitudeMatch) return null;

  const latitude = Number(latitudeMatch[1]);
  const longitude = Number(longitudeMatch[1]);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)
    || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return null;
  return { latitude, longitude };
}

function readPrintedAddress(text) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const pinIndex = lines.findIndex((line) => /\b[1-9]\d{5}\b/.test(line));
  if (pinIndex < 0) return "";

  const parts = lines.slice(Math.max(0, pinIndex - 2), pinIndex + 1)
    .filter((line) => !/(?:\blat\b|\blong\b|\blon\b|\bgps\s*map\s*camera\b|\bgoogle\b|\bgmt\s*[+-]|\b(?:am|pm)\b)/i.test(line))
    .join(", ")
    .split(/[,|•]/)
    .map((part) => part.replace(/[^\p{L}\p{N}+# .'-]/gu, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const uniqueParts = parts.filter((part, index) => parts.findIndex((candidate) => candidate.toLowerCase() === part.toLowerCase()) === index);
  return uniqueParts.join(", ").slice(0, 160);
}

async function mapPrintedAddress(address) {
  const geoapifyKey = window.WATERSHED360_GEOAPIFY_KEY?.trim();
  if (!geoapifyKey || geoapifyKey === "PASTE_YOUR_GEOAPIFY_KEY_HERE") {
    photoLocationReadResult.textContent = "I read the address, but no GPS coordinates were printed. Add a map point manually, or configure Geoapify to place the address on the map.";
    return false;
  }

  const params = new URLSearchParams({ text: address, format: "json", limit: "1", apiKey: geoapifyKey });
  const response = await fetch(`https://api.geoapify.com/v1/geocode/search?${params.toString()}`, { headers: { Accept: "application/json" } });
  if (!response.ok) throw new Error(response.status === 401 || response.status === 403
    ? "Geoapify rejected the key. Check that it allows http://localhost:8000."
    : `Address-to-map lookup returned error ${response.status}.`);
  const result = await response.json();
  const place = result.results?.[0];
  if (!place || !Number.isFinite(Number(place.lat)) || !Number.isFinite(Number(place.lon))) {
    photoLocationReadResult.textContent = "I read the address, but could not find a map point for it. Check the address or place a point on the map manually.";
    return false;
  }

  selectLocation({ latitude: Number(place.lat), longitude: Number(place.lon), accuracy: null, source: "photo_overlay" });
  photoLocationReadResult.textContent = `I matched the printed address to an approximate map point: ${Number(place.lat).toFixed(6)}, ${Number(place.lon).toFixed(6)}. Check the pin; OCR or address matching can be wrong.`;
  return true;
}

async function cropPhotoLocationLabel(photo) {
  const bitmap = await createImageBitmap(photo);
  try {
    const sourceY = Math.floor(bitmap.height * 0.58);
    const sourceHeight = bitmap.height - sourceY;
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width * 2;
    canvas.height = sourceHeight * 2;
    const context = canvas.getContext("2d");
    context.drawImage(bitmap, 0, sourceY, bitmap.width, sourceHeight, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    bitmap.close();
  }
}

async function readPhotoLocationOverlay() {
  const photo = photoInput.files[0];
  if (!photo) {
    photoLocationReadResult.textContent = "Choose a photo first.";
    return;
  }
  if (!window.Tesseract?.createWorker) {
    photoLocationReadResult.textContent = "The photo text reader did not load. Check your internet connection and refresh the page.";
    return;
  }

  readPhotoLocationButton.disabled = true;
  readPhotoLocationButton.textContent = "Reading photo label…";
  photoLocationReadResult.textContent = "Reading the printed address and coordinates in this browser. This can take a few seconds…";
  let worker;
  try {
    worker = await window.Tesseract.createWorker("eng");
    const labelImage = await cropPhotoLocationLabel(photo);
    const { data: { text } } = await worker.recognize(labelImage);
    const address = readPrintedAddress(text);
    if (address) document.querySelector("#landmark").value = address;

    const coordinates = readPrintedCoordinates(text);
    if (coordinates) {
      selectLocation({ ...coordinates, accuracy: null, source: "photo_overlay" });
      photoLocationReadResult.textContent = address
        ? `Read this address from the photo: ${address}. Placed its printed coordinates on the map; check both before submitting.`
        : `Found printed coordinates ${coordinates.latitude.toFixed(6)}, ${coordinates.longitude.toFixed(6)} and placed them on the map. Check the pin before submitting.`;
      locationMessage.textContent = "The point uses coordinates printed on the photo, not verified EXIF metadata. Check the map and address before submitting.";
    } else if (address) {
      photoLocationReadResult.textContent = `Read this address from the photo: ${address}. Trying to match it to a map point…`;
      await mapPrintedAddress(address);
      locationMessage.textContent = "The map point was matched from the printed address, so it may be approximate. Check the pin before submitting.";
    } else {
      photoLocationReadResult.textContent = "I could not read a printed address or Lat/Long coordinates. Try a clearer original photo, or choose the location on the map.";
    }
  } catch (error) {
    photoLocationReadResult.textContent = error.message || "Could not read the photo label. Try again or select the point on the map.";
  } finally {
    if (worker) await worker.terminate();
    readPhotoLocationButton.disabled = !photoInput.files[0];
    readPhotoLocationButton.textContent = "Read address and coordinates from photo";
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
    showFieldMessage("Choose your current location or select a point on the map first.", "error");
    return;
  }

  const photo = photoInput.files[0];
  const allowedTypes = ["image/jpeg", "image/png", "image/webp"];
  if (photo && (!allowedTypes.includes(photo.type) || photo.size > 10 * 1024 * 1024)) {
    showFieldMessage("Choose a JPG, PNG, or WebP photo smaller than 10 MB.", "error");
    return;
  }

  submitObservationButton.disabled = true;
  submitObservationButton.textContent = photo ? "Uploading photo and saving…" : "Saving observation…";
  showFieldMessage(photo ? "Saving your photo and selected location securely…" : "Saving your location, address, and notes securely…");

  const { data: { session } } = await fieldClient.auth.getSession();
  if (!session) {
    showFieldMessage("Your sign-in session ended. Sign in again and retry.", "error");
    submitObservationButton.disabled = false;
    submitObservationButton.textContent = "Submit observation for Planner review";
    return;
  }

  let photoPath = null;
  if (photo) {
    const extension = photo.type === "image/jpeg" ? "jpg" : photo.type === "image/png" ? "png" : "webp";
    photoPath = `${session.user.id}/${crypto.randomUUID()}.${extension}`;
    const { error: uploadError } = await fieldClient.storage.from("field-photos").upload(photoPath, photo, { contentType: photo.type, upsert: false });
    if (uploadError) {
      showFieldMessage(`Photo upload failed: ${uploadError.message}. Try again or remove the optional photo and submit the location and notes.`, "error");
      submitObservationButton.disabled = false;
      submitObservationButton.textContent = "Submit observation for Planner review";
      return;
    }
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
    if (photoPath) await fieldClient.storage.from("field-photos").remove([photoPath]);
    showFieldMessage(`Observation was not saved: ${insertError.message}. Run supabase/allow_location_only_submissions.sql in Supabase, then retry.`, "error");
    submitObservationButton.disabled = false;
    submitObservationButton.textContent = "Submit observation for Planner review";
    return;
  }

  observationForm.reset();
  observedAtInput.value = toLocalDateTimeValue(new Date());
  clearSelectedLocation("Your observation was sent. Select a location for your next report.");
  showFieldMessage(photo
    ? "Observation submitted privately. A Planner can review the photo, address, map point, and notes."
    : "Observation submitted privately without a photo. A Planner can review the address, map point, and notes.", "success");
  await loadMyObservations();
}

observedAtInput.value = toLocalDateTimeValue(new Date());
photoInput.addEventListener("change", readPhotoMetadata);
readPhotoLocationButton.addEventListener("click", readPhotoLocationOverlay);
observedAtInput.addEventListener("change", () => {
  if (selectedLocation) selectedLocation.observedAt = getObservationTimestamp();
});
observationForm.addEventListener("submit", submitObservation);
document.querySelector("#refresh-observations").addEventListener("click", loadMyObservations);
loadMyObservations();
