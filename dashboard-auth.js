// Protect each role page and route users according to their admin-assigned role.
const client = window.watershedSupabase;
const expectedRole = document.body.dataset.requiredRole;
const rolePages = {
  citizen: "citizen.html",
  field_worker: "field-worker.html",
  planner: "planner.html",
};

async function guardDashboard() {
  if (!client || !expectedRole) {
    window.location.replace("login.html");
    return;
  }

  const { data: { session }, error: sessionError } = await client.auth.getSession();
  if (sessionError || !session) {
    window.location.replace("login.html");
    return;
  }

  // The database policy returns only this signed-in user's role.
  const { data: profile, error } = await client
    .from("profiles")
    .select("role")
    .eq("user_id", session.user.id)
    .maybeSingle();

  if (error || !profile?.role || !rolePages[profile.role]) {
    // Returning to sign-in displays the pending-role or access-check message.
    window.location.replace("login.html");
    return;
  }

  if (profile.role !== expectedRole) {
    window.location.replace(rolePages[profile.role]);
    return;
  }

  // Show page content only after the database confirms the required role.
  document.body.classList.remove("auth-checking");
  const accountLabel = document.querySelector("[data-account-label]");
  const signOutButton = document.querySelector("[data-sign-out]");
  if (accountLabel) accountLabel.textContent = session.user.email || "Signed in";
  if (signOutButton) signOutButton.hidden = false;
}

const signOutButton = document.querySelector("[data-sign-out]");
if (signOutButton) {
  signOutButton.addEventListener("click", async () => {
    signOutButton.disabled = true;
    const { error } = await client.auth.signOut();
    if (error) {
      signOutButton.disabled = false;
      return;
    }
    window.location.replace("login.html");
  });
}

guardDashboard();
