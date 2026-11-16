# Watershed360

Watershed360 is a browser website for watershed planning and monitoring. It contains no example people, measurements, watershed boundaries, observations, or projects. The shared Supabase browser client is configured with the project URL and publishable key; email sign-in and database access still need setup.

## The three dashboard pages

- `citizen.html`: search and filter approved public projects; view public maps, updates, and verified outcomes.
- `field-worker.html`: prepare observations with notes and photos; confirm location using photo GPS, device location at the site, or a manually placed map pin.
- `planner.html`: review submissions, manage planning layers, create projects, record constraints and progress, and prepare plan approvals.
- `index.html`: links to each dashboard page.
- `styles.css`: shared responsive styles, including keyboard focus, skip links, readable text, and reduced-motion support.
- `brand-refresh.css`: visual theme shared by the home page and all three dashboards.
- `supabase-client.js`: creates the shared browser client. It does not grant database access by itself.
- `supabase/setup_profiles.sql`: creates the protected profile table and the three allowed roles. New accounts stay pending until an administrator assigns a role.
- `login.html` and `login.js`: email-link sign-in; users are routed only after their assigned role is read from `profiles`.
- `dashboard-auth.js`: checks the signed-in user's role before showing a role dashboard.

Open `index.html` in a browser to review the pages. They deliberately show empty states until real information exists.

## User accounts and email

People sign in with their own email addresses. Supabase Auth can send a one-time code or sign-in link; it does not create email inboxes. A website administrator will assign each account one of these roles: Citizen, Field worker, or Planner. Users must not be able to choose or change their own role.

Supabase's built-in email sender is intended for setup and testing. Its current limits restrict delivery to project team addresses and two messages per hour. For real users, we will need a custom SMTP email service. [Supabase email sign-in](https://supabase.com/docs/guides/auth/auth-email-passwordless) · [Email delivery limits](https://supabase.com/docs/guides/auth/auth-smtp)

## Next steps

1. Run `supabase/setup_profiles.sql` in the Supabase SQL Editor.
2. Build and test email sign-in, then assign each account a role.
3. Create the database tables and access rules before storing or showing watershed records.
4. Connect the observation form and map to real project data.
5. Save the reviewed website changes to GitHub.
6. Add satellite and other restricted data sources later, after arranging access.

The planning PDF originally specified public citizen map access without sign-in. The latest project direction is three email-based user roles, so the pages are being designed around those roles. Final access rules will keep private submissions hidden from citizens and require planner review before anything is published.

## Accessibility tools

You do not need to buy a separate tool to begin:

- Use Chrome or Edge DevTools **Lighthouse** for a quick accessibility scan.
- Use the free [NVDA screen reader](https://www.nvaccess.org/download/) on Windows to check how pages are read aloud and used by keyboard.
- Follow the [W3C WCAG 2.2 guidelines](https://www.w3.org/TR/wcag/).

Automated scans help find issues, but they do not prove a page is accessible. We will also check keyboard-only use, visible focus, text contrast, zoom, small screens, and screen-reader labels. [Chrome DevTools accessibility reference](https://developer.chrome.com/docs/devtools/accessibility/reference)

## Save the design to GitHub

After reviewing the three pages, save them from the project folder:

```powershell
git add .gitignore README.md index.html citizen.html field-worker.html planner.html styles.css brand-refresh.css supabase-client.js
git commit -m "Refresh Watershed360 dashboard design"
git push origin main
```

Never commit database passwords, SMTP credentials, or Supabase secret keys.
