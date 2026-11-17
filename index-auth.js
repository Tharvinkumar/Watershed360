// Supabase can fall back to the Site URL after an email callback. Send password
// recovery sessions from the home page to the password form before showing it.
const indexAuthClient = window.watershedSupabase;

if (indexAuthClient) {
  indexAuthClient.auth.onAuthStateChange((event) => {
    if (event === "PASSWORD_RECOVERY") {
      window.location.replace("login.html?mode=update-password");
    }
  });
}
