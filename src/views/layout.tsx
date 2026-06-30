import type { FC, PropsWithChildren } from "hono/jsx";
import { LOOKER_STUDIO_ADMIN_URL } from "../constants";

export const Layout: FC<PropsWithChildren<{ title: string; nav?: boolean }>> = ({ title, nav = true, children }) => (
  <html>
    <head>
      <script dangerouslySetInnerHTML={{ __html: `(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','GTM-56QMHVF2');` }} />
      <meta charset="utf-8" />
      <title>{title} · Stellapura</title>
      <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
      <style>{`
        body { font-family: system-ui, sans-serif; margin: 0; background: #f5f6f8; color: #1a1a1a; }
        nav { background: #14213d; color: white; padding: 12px 24px; display: flex; gap: 20px; align-items: center; }
        nav a { color: #cdd6e8; text-decoration: none; }
        nav a:hover { color: white; }
        main { max-width: 960px; margin: 32px auto; padding: 0 16px; }
        .panel { background: white; border-radius: 8px; padding: 20px; margin-bottom: 16px; box-shadow: 0 1px 3px rgba(0,0,0,0.08); }
        .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 16px; }
        .badge { display: inline-block; padding: 2px 10px; border-radius: 12px; font-size: 0.8em; font-weight: 600; }
        .badge.ok { background: #e3f6e8; color: #1a7a3c; }
        .badge.warn { background: #fff4e0; color: #a05a00; }
        .badge.error { background: #fde7e7; color: #b3261e; }
        table { width: 100%; border-collapse: collapse; }
        th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #eee; font-size: 0.92em; }
        input, button { font-size: 1em; padding: 8px 10px; border-radius: 6px; border: 1px solid #ccc; }
        button { background: #14213d; color: white; border: none; cursor: pointer; }
        button:hover { background: #233461; }
        form { display: flex; gap: 8px; }
      `}</style>
    </head>
    <body>
      <noscript dangerouslySetInnerHTML={{ __html: `<iframe src="https://www.googletagmanager.com/ns.html?id=GTM-56QMHVF2" height="0" width="0" style="display:none;visibility:hidden"></iframe>` }} />
      {nav && (
        <nav>
          <strong>Stellapura Admin</strong>
          <a href="/admin">Dashboard</a>
          <a href="/admin/payroll">Payrolls</a>
          <a href="/admin/requests">Agent Requests</a>
          <a href="/admin/agents">Agents</a>
          <a href="/admin/admins">Admins</a>
          <a href="/admin/engines">Engines</a>
          <a href="/admin/settings">Settings</a>
          <a href="/admin/reports">Reports</a>
          <a href={LOOKER_STUDIO_ADMIN_URL} target="_blank" rel="noopener noreferrer">Analytics ↗</a>
        </nav>
      )}
      <main>{children}</main>
    </body>
  </html>
);
