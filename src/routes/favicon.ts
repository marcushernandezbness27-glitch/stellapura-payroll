import { Hono } from "hono";

const favicon = new Hono<{ Bindings: Env }>();

// Simple branded mark — navy square, orange "S" — matching the palette used
// across the admin/public layouts. SVG works as a favicon in every modern
// browser, served directly from the Worker rather than needing a static asset pipeline.
const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="12" fill="#14213d"/>
  <text x="32" y="44" font-family="system-ui, sans-serif" font-size="34" font-weight="800" text-anchor="middle" fill="#fca311">S</text>
</svg>`;

favicon.get("/favicon.svg", (c) => {
  return c.body(FAVICON_SVG, 200, { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" });
});

// Browsers request /favicon.ico by default regardless of <link> tags —
// serving the same SVG there works fine in modern browsers.
favicon.get("/favicon.ico", (c) => {
  return c.body(FAVICON_SVG, 200, { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" });
});

export default favicon;
