import type { FC, PropsWithChildren } from "hono/jsx";

export const PublicLayout: FC<PropsWithChildren<{ title: string; description: string }>> = ({
  title,
  description,
  children,
}) => (
  <html lang="en">
    <head>
      <script dangerouslySetInnerHTML={{ __html: "(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','GTM-56QMHVF2');" }} />
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{title} · Stellapura</title>
      <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
      <meta name="description" content={description} />
      <meta property="og:title" content={title} />
      <meta property="og:description" content={description} />
      <meta property="og:type" content="website" />
      <style>{`
        * { box-sizing: border-box; }
        body { font-family: system-ui, sans-serif; margin: 0; color: #1a1a1a; line-height: 1.5; }
        .nav { display: flex; justify-content: space-between; align-items: center; padding: 20px 40px; }
        .nav a { color: #14213d; text-decoration: none; font-weight: 600; }
        .hero { background: linear-gradient(135deg, #14213d, #1f3066); color: white; padding: 80px 40px; text-align: center; }
        .hero h1 { font-size: 2.4em; margin-bottom: 12px; }
        .hero p { font-size: 1.2em; opacity: 0.9; max-width: 600px; margin: 0 auto 28px; }
        .cta { display: inline-block; background: #fca311; color: #14213d; padding: 14px 32px; border-radius: 8px; font-weight: 700; text-decoration: none; }
        .section { padding: 60px 40px; max-width: 900px; margin: 0 auto; }
        .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 24px; margin-top: 32px; }
        .card { background: #f5f6f8; border-radius: 10px; padding: 24px; }
        .card h3 { margin-top: 0; }
        form.register-form { display: flex; flex-direction: column; gap: 14px; max-width: 420px; margin: 32px auto; }
        form.register-form input, form.register-form button { padding: 12px 14px; border-radius: 8px; border: 1px solid #ccc; font-size: 1em; }
        form.register-form button { background: #14213d; color: white; border: none; font-weight: 700; cursor: pointer; }
        footer { text-align: center; padding: 30px; color: #888; font-size: 0.9em; }
      `}</style>
    </head>
    <body>
      <noscript>{`<iframe src="https://www.googletagmanager.com/ns.html?id=GTM-56QMHVF2" height="0" width="0" style="display:none;visibility:hidden"></iframe>`}</noscript>
      <nav class="nav">
        <a href="/">Stellapura</a>
        <div style="display:flex; gap:20px;">
          <a href="/faq">FAQ</a>
          <a href="/portal/login">Agent Login</a>
          <a href="/register">Apply</a>
        </div>
      </nav>
      {children}
      <footer>&copy; 2026 Stellapura. All rights reserved.</footer>
    </body>
  </html>
);
