// Role-aware sign-in for the browser-based Watershed360 website.
const supabaseClient = window.watershedSupabase;
const loginForm = document.querySelector("#login-form");
const passwordUpdateForm = document.querySelector("#password-update-form");
const emailInput = document.querySelector("#email-address");
const passwordInput = document.querySelector("#password");
const message = document.querySelector("#login-message");
const submitButton = document.querySelector("#submit-button");
const roleChoices = document.querySelector("#role-choices");
const passwordGroup = document.querySelector("#password-group");
const forgotPasswordButton = document.querySelector("#forgot-password-button");
const updatePasswordButton = document.querySelector("#update-password-button");
const pageParams = new URLSearchParams(window.location.search);
const isPasswordUpdate = pageParams.get("mode") === "update-password";
const isCitizenPublicCallback = pageParams.get("mode") === "citizen-public";
const requestedRole = ["field_worker", "planner"].includes(pageParams.get("role"))
  ? pageParams.get("role")
  : null;

// The database profile, not the selected radio button, determines the real role.
const rolePages = {
  citizen: "citizen.html",
  field_worker: "field-worker.html",
  planner: "planner.html",
};

function showMessage(text, state = "info") {
  message.textContent = text;
  message.dataset.state = state;
}

function selectedRole() {
  return document.querySelector('input[name="access-role"]:checked')?.value;
}

function configureSignInMethod() {
  const isField = selectedRole() === "field_worker";

  passwordGroup.hidden = false;
  passwordInput.required = true;
  submitButton.textContent = "Sign in with password";

  const description = document.querySelector("#login-description");
  description.textContent = `${isField ? "Field workers" : "Planners"} sign in with an approved email and password.`;
}

function setBusy(isBusy, buttonText) {
  submitButton.disabled = isBusy;
  if (isBusy) submitButton.textContent = buttonText;
  else configureSignInMethod();
}

async function routeSignedInUser() {
  if (!supabaseClient) return;

  const { data: { session }, error: sessionError } = await supabaseClient.auth.getSession();
  if (sessionError || !session) return;

  // Recovery links return here too. Let the user choose a password before routing.
  if (isPasswordUpdate) return;

  // Citizen plans are public; the email link proves inbox access but grants no staff role.
  if (isCitizenPublicCallback) {
    window.location.replace("citizen.html?verified=1");
    return;
  }

  const { data: profile, error } = await supabaseClient
    .from("profiles")
    .select("role")
    .eq("user_id", session.user.id)
    .maybeSingle();

  if (error) {
    showMessage("You signed in, but we could not check your dashboard access. Please contact the site administrator.", "error");
    return;
  }

  const destination = rolePages[profile?.role];
  if (!destination) {
    showMessage("You are signed in, but your dashboard role is still pending. An administrator must assign it in Supabase.", "pending");
    return;
  }

  // A home-page role link must match the role stored in the protected profile.
  if (requestedRole && profile.role !== requestedRole) {
    await supabaseClient.auth.signOut();
    showMessage(`This email is assigned to ${profile.role.replace("_", " ")}. Choose that role on the home page to sign in.`, "error");
    return;
  }

  // Route using the role protected by Supabase Row Level Security.
  window.location.replace(destination);
}

async function signIn(event) {
  event.preventDefault();
  if (!supabaseClient) {
    showMessage("Supabase did not load. Check your connection and refresh the page.", "error");
    return;
  }

  const email = emailInput.value.trim().toLowerCase();
  const role = selectedRole();
  setBusy(true, "Signing in…");
  showMessage("Checking your sign-in…");

  try {
    // Staff accounts must already exist; this form does not create staff accounts.
    const { error } = await supabaseClient.auth.signInWithPassword({
      email,
      password: passwordInput.value,
    });
    if (error) throw error;

    showMessage("Sign-in succeeded. Checking your assigned dashboard…", "success");
    await routeSignedInUser();
  } catch (error) {
    showMessage(error.message || "We could not complete sign-in. Check your details and try again.", "error");
  } finally {
    setBusy(false);
  }
}

async function requestPasswordReset() {
  if (!supabaseClient) {
    showMessage("Supabase did not load. Check your connection and refresh the page.", "error");
    return;
  }
  const email = emailInput.value.trim().toLowerCase();
  if (!emailInput.reportValidity()) return;

  forgotPasswordButton.disabled = true;
  showMessage("Requesting a password setup/reset email…");
  try {
    const redirectTo = new URL("login.html?mode=update-password", window.location.href).toString();
    const { error } = await supabaseClient.auth.resetPasswordForEmail(email, { redirectTo });
    if (error) throw error;
    showMessage("If this account can receive recovery emails, a password setup link will arrive. Open it on this device to choose a password.", "success");
  } catch (error) {
    showMessage(error.message || "We could not request a password email. Please try again later.", "error");
  } finally {
    forgotPasswordButton.disabled = false;
  }
}

async function updatePassword(event) {
  event.preventDefault();
  if (!supabaseClient) return;

  const newPassword = document.querySelector("#new-password").value;
  const confirmation = document.querySelector("#confirm-password").value;
  if (newPassword !== confirmation) {
    showMessage("The two passwords do not match. Please enter them again.", "error");
    return;
  }

  updatePasswordButton.disabled = true;
  showMessage("Saving your password…");
  try {
    // Supabase stores and protects the password; the website never writes it to profiles.
    const { error } = await supabaseClient.auth.updateUser({ password: newPassword });
    if (error) throw error;
    showMessage("Password saved. Sign in with your email and new password.", "success");
    await supabaseClient.auth.signOut();
    window.history.replaceState({}, "", "login.html");
    passwordUpdateForm.hidden = true;
    loginForm.hidden = false;
    document.querySelector("#login-title").textContent = "Sign in to your dashboard";
    showMessage("Password saved. Choose your role and sign in with your email and new password.", "success");
  } catch (error) {
    showMessage(error.message || "We could not save your password. Open the newest recovery email and try again.", "error");
  } finally {
    updatePasswordButton.disabled = false;
  }
}

if (isPasswordUpdate) {
  loginForm.hidden = true;
  passwordUpdateForm.hidden = false;
  roleChoices.hidden = true;
  document.querySelector("#login-title").textContent = "Set your password";
  document.querySelector("#login-description").textContent = "Choose a password for your approved staff account.";
} else if (requestedRole) {
  // The home page chooses which form to show; it never grants the chosen role.
  document.querySelector(`input[name="access-role"][value="${requestedRole}"]`).checked = true;
  roleChoices.hidden = true;
  document.querySelector("#login-title").textContent = `${requestedRole === "field_worker" ? "Field worker" : requestedRole[0].toUpperCase() + requestedRole.slice(1)} sign in`;
}

document.querySelectorAll('input[name="access-role"]').forEach((input) => {
  input.addEventListener("change", configureSignInMethod);
});
loginForm.addEventListener("submit", signIn);
forgotPasswordButton.addEventListener("click", requestPasswordReset);
passwordUpdateForm.addEventListener("submit", updatePassword);

configureSignInMethod();
// Existing sessions are sent to their real role page, except during password recovery.
routeSignedInUser();
