// Admin analytics dashboard. Agents get their own scoped view via /portal
// directly (earnings, history, holdback) rather than a separate Looker Studio
// report — Looker Studio's URL-parameter filtering proved unreliable to wire
// up without live UI access, and /portal already does the same job, verified working.
export const LOOKER_STUDIO_ADMIN_URL = "https://datastudio.google.com/reporting/cfc1fd44-2fdf-43f2-8835-16e3c758b88d/page/L101F";
