/*
 * Shared Supabase browser client for the plain HTML Watershed360 website.
 * The publishable key is designed for browser use. Never put an sb_secret_ key
 * or database password in this file. Keep Row Level Security enabled and add
 * safe policies before storing or showing real records.
 */

// Public project settings identify which Supabase project this website uses.
const SUPABASE_URL = "https://vtfdoxsbbmqvdbjgxrua.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_lATS6ODVZJtJHVNFtJnWyQ_E3qeYIal";

// The Supabase JavaScript library is loaded from the official CDN by each page.
if (!window.supabase?.createClient) {
  // A clear console message helps diagnose a failed CDN load later.
  console.error("Supabase library did not load. Check your connection and refresh.");
} else {
  // Keep one reusable client available to the pages that need Supabase features.
  window.watershedSupabase = window.supabase.createClient(
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY,
  );
}
