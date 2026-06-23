import { Hono } from "hono";
import { PublicLayout } from "../../views/public-layout";

const site = new Hono<{ Bindings: Env }>();

site.get("/", (c) => {
  return c.html(
    <PublicLayout
      title="Join the Stellapura Sales Network"
      description="Earn commission. Get paid weekly. Track everything in real time."
    >
      <section class="hero">
        <h1>Join the Stellapura Sales Network</h1>
        <p>Earn commission. Get paid weekly. Track your earnings in real time.</p>
        <a class="cta" href="/register">Apply to Join →</a>
      </section>

      <section class="section">
        <h2>How it works</h2>
        <div class="cards">
          <div class="card">
            <h3>1. Apply online</h3>
            <p>Submit your application in under a minute — no paperwork upfront.</p>
          </div>
          <div class="card">
            <h3>2. Get onboarded</h3>
            <p>Our team reviews your application and sets up your payment profile.</p>
          </div>
          <div class="card">
            <h3>3. Get paid weekly</h3>
            <p>Commission is calculated and paid out automatically every week.</p>
          </div>
        </div>
      </section>

      <section class="section">
        <h2>Why agents choose Stellapura</h2>
        <div class="cards">
          <div class="card"><h3>💰 Weekly payouts</h3><p>No waiting until month-end — commission is calculated and paid on a weekly cycle.</p></div>
          <div class="card"><h3>📊 Real-time tracking</h3><p>See your production and earnings as they happen.</p></div>
          <div class="card"><h3>🔒 Reliable payments</h3><p>Built on an automated, audited payroll pipeline — no manual spreadsheets.</p></div>
        </div>
      </section>

      <section class="section" style="text-align:center;">
        <h2>Ready to get started?</h2>
        <a class="cta" href="/register">Start Your Application →</a>
      </section>
    </PublicLayout>
  );
});

site.get("/faq", (c) => {
  return c.html(
    <PublicLayout title="FAQ" description="Frequently asked questions about joining the Stellapura sales network.">
      <section class="section">
        <h1>Frequently Asked Questions</h1>
        <div class="cards" style="grid-template-columns: 1fr;">
          <div class="card">
            <h3>How often do I get paid?</h3>
            <p>Commission payroll runs on a weekly cycle. Once your application is approved and onboarding is complete, you'll be included in the next scheduled run.</p>
          </div>
          <div class="card">
            <h3>What do I need to apply?</h3>
            <p>Just your name, email, and ZIP code to get started. Additional onboarding details are collected after your application is reviewed.</p>
          </div>
          <div class="card">
            <h3>How do I check my application status?</h3>
            <p>We'll email you updates as your application moves through review and onboarding.</p>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
});

export default site;
