// Email-link sign-in for the browser-based Watershed360 website.
const supabaseClient = window.watershedSupabase;
const loginForm = document.querySelector("#email-login-form");
const emailInput = document.querySelector("#email-address");
const message = document.querySelector("#login-message");
const submitButton = document.querySelector("#send-link-button");

// Roles come only from the protected profiles table, never from a form choice.
const rolePages = {
  citizen: "citizen.html",
  field_worker: "field-worker.html",
  planner: "planner.html",
};

function showMessage(text, state = "info") {
  message.textContent = text;
  message.dataset.state = state;
}

async function sendSignInLink(event) {
  event.preventDefault();
  const email = emailInput.value.trim().toLowerCase();

  if (!supabaseClient) {
    showMessage("The website could not load Supabase. Refresh the page and try again.", "error");
    return;
  }

  submitButton.disabled = true;
  submitButton.textContent = "Sending link…";
  showMessage("Sending your sign-in link…");

  try {
    // Supabase sends a one-time email link and returns the browser to this page.
    const { error } = await supabaseClient.auth.signInWithOtp({
      email,
      options: {
        shouldCreateUser: true,
        emailRedirectTo: new URL("login.html", window.location.href).toString(),
      },
    });

    if (error) throw error;

    showMessage("If the email can receive sign-in messages, a link will arrive shortly. Check your inbox and spam folder.", "success");
  } catch (error) {
    // textContent keeps any returned message as plain text, not executable markup.
    showMessage(error.message || "We could not send a sign-in link. Please try again.", "error");
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = "Send sign-in link";
  }
}

async function routeSignedInUser() {
  if (!supabaseClient) return;

  const { data: { session }, error: sessionError } = await supabaseClient.auth.getSession();
  if (sessionError || !session) return;

  // Read only the current user's role; RLS on profiles limits this query.
  const { data: profile, error } = await supabaseClient
    .from("profiles")
    .select("role")
    .eq("user_id", session.user.id)
    .maybeSingle();

  if (error) {
    showMessage("You signed in, but we couldn’t check your dashboard access yet. Please contact the site administrator.", "error");
    return;
  }

  const destination = rolePages[profile?.role];
  if (!destination) {
    showMessage("You are signed in, but your dashboard role is still pending. An administrator must assign your access.", "pending");
    return;
  }

  window.location.replace(destination);
}

if (loginForm) loginForm.addEventListener("submit", sendSignInLink);

// Supabase checks the returned email link and restores the session automatically.
routeSignedInUser();
