# Watershed360

Watershed360 is a browser website for watershed planning and monitoring. It contains no example people, measurements, watershed boundaries, observations, or projects. The shared Supabase browser client is configured with the project URL and publishable key; email sign-in and database access still need setup.

## The three dashboard pages

- `citizen.html`: directly shows public plans, maps, updates, and verified outcomes without authentication. No Citizen email is requested for public viewing.
- `field-worker.html`: submit a real site observation using current device GPS, a selected map point, photo GPS metadata, or coordinates printed on a photo label. The browser can read a printed address and coordinates with OCR; the worker checks the result before submission. A photo is optional.
- `planner.html`: review field photos when provided, notes, addresses, GPS/map points, location source, and decisions before using evidence in a plan.
- `index.html`: links to each dashboard page.
- `styles.css`: shared responsive styles, including keyboard focus, skip links, readable text, and reduced-motion support.
- `brand-refresh.css`: visual theme shared by the home page and all three dashboards.
- `supabase-client.js`: creates the shared browser client. It does not grant database access by itself.
- `supabase/setup_profiles.sql`: creates the protected profile table and the allowed roles. Staff accounts stay pending until an administrator assigns a role.
- `supabase/setup_watershed_data.sql`: creates the first PostGIS project and field-observation tables with role-based row security. Run it after `setup_profiles.sql`.
- `supabase/add_project_public_approval.sql`: upgrades an existing watershed projects table so planner approval is required before public publishing.
- `planner-projects.js`: connects the Planner project form to Supabase, saving drafts and separating approval from publication.
- `field-observations.js`: reads optional GPS/time metadata and printed address/coordinates from a selected photo locally, then submits the observation. Printed coordinates are used directly; an address-only label can be geocoded as an approximate point. A photo is optional; current device GPS or a selected map point can also locate a report.
- `planner-observations.js`: loads private field evidence for Planners and records review status and notes. Its authorized records also supply map points to `map-view.js`.
- `map-view.js`: uses MapLibre GL JS with OpenFreeMap and performs a user-triggered Geoapify reverse-geocoding request for a nearby address. Put the browser API key in the ignored local `address-config.js` file; the checked-in `address-config.example.js` shows the format. Restrict the key to the local origin during development.
- `supabase/upgrade_photo_location_sources.sql`: preserves existing observations and adds an audit field for photo EXIF and earlier device GPS records. Run after `setup_field_submissions.sql`.
- `supabase/allow_location_only_submissions.sql`: allows a field report to be saved with its selected location and notes when no photo is attached, and accepts the `photo_overlay` source for coordinates read from a printed label. Run after `field_observation_planning_details.sql` (rerunnable).
- `login.html` and `login.js`: Field workers and Planners sign in with password. A recovery flow lets an existing staff account set or reset its password. Their assigned role is checked before a dashboard is opened.
- `dashboard-auth.js`: checks the signed-in user's role before showing a role dashboard.

Open `index.html` in a browser to review the pages. They deliberately show empty states until real information exists.

To select IMD rainfall by year and load boundary-specific data in the Planner, start the local API server as described in [tools/IMD_LIVE_RAINFALL.md](tools/IMD_LIVE_RAINFALL.md). A static-only server such as `python -m http.server` cannot fetch and clip the IMD grids.

## User accounts and email

The Citizen dashboard is public and does not ask for an email. Keep private and unapproved records out of the public page. Field workers and Planners use accounts created or invited by an administrator, then sign in with a password. Supabase Auth securely manages passwords; never save passwords in `profiles`, SQL files, or website code. Supabase's protected `profiles` table determines staff dashboard access.

Supabase's built-in email sender is intended for setup and testing. Its current limits restrict delivery to project team addresses and two messages per hour. For real users, we will need a custom SMTP email service. [Supabase email sign-in](https://supabase.com/docs/guides/auth/auth-email-passwordless) · [Email delivery limits](https://supabase.com/docs/guides/auth/auth-smtp)

## Next steps

1. Run `supabase/setup_profiles.sql` in the Supabase SQL Editor.
2. Create or invite Field worker and Planner accounts in Supabase Auth, assign each account its role in `profiles`, and use **Forgot password?** on the website to email each staff member a secure password setup link.
3. Citizen public information needs no Supabase role or email verification. Keep unpublished and private records protected in database policies when real records are added. Add Citizen email verification later only if the project needs authenticated Citizen features.
4. Run `supabase/setup_watershed_data.sql` in the Supabase SQL Editor to create the first PostGIS tables and row-level access rules.
5. For projects created before public approval was added, run `supabase/add_project_public_approval.sql` before using the Planner project form.
6. Run `supabase/setup_field_submissions.sql` in the Supabase SQL Editor. It creates a private photo bucket, access rules, and the first GPS submission function.
7. Run `supabase/upgrade_photo_location_sources.sql`. It preserves existing observation rows and adds location source and landmark tracking for photo EXIF GPS and earlier device GPS records. Run this before using the updated Field Worker form.
8. Open the Field worker page while signed in as a Field worker. Select an original photo to read any embedded GPS/time, confirm the displayed coordinates and time, then submit the real observation.
9. Sign in as a Planner and open the Planner page to review the submission. Mark it in review, approved, or rejected and add an optional review note.
10. Save reviewed website changes to GitHub. Keep the Supabase secret key and database password out of GitHub.
11. Add satellite imagery and restricted data sources later, after arranging access and verifying the data source.

Citizens currently view public information without signing in. Field workers and Planners have protected, role-based access. Final data policies will keep private submissions hidden from citizens and require planner review before anything is published.

## Accessibility tools

You do not need to buy a separate tool to begin:

- Use Chrome or Edge DevTools **Lighthouse** for a quick accessibility scan.
- Use the free [NVDA screen reader](https://www.nvaccess.org/download/) on Windows to check how pages are read aloud and used by keyboard.
- Follow the [W3C WCAG 2.2 guidelines](https://www.w3.org/TR/wcag/).

Automated scans help find issues, but they do not prove a page is accessible. We will also check keyboard-only use, visible focus, text contrast, zoom, small screens, and screen-reader labels. [Chrome DevTools accessibility reference](https://developer.chrome.com/docs/devtools/accessibility/reference)

## Save the design to GitHub

After reviewing the three pages, save them from the project folder:

```powershell
git add README.md index.html citizen.html field-worker.html planner.html login.html login.js index-auth.js dashboard-auth.js brand-refresh.css
git commit -m "Clarify public citizen access and staff sign-in"
git push origin main
```

Never commit database passwords, SMTP credentials, or Supabase secret keys.
