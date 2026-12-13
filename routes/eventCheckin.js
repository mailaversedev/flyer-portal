const express = require("express");
const crypto = require("crypto");
const { awardEventCheckin } = require("../services/eventRewards");

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");

module.exports = function createEventCheckinRouter({ db }) {
  const router = express.Router();
  const attempts = new Map();
  router.use("/events/check-in/:token", (req, res, next) => {
    res.set({
      "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow", "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    });
    const now = Date.now();
    if (attempts.size > 5000) {
      for (const [key, entry] of attempts) {
        if (entry.until < now) attempts.delete(key);
      }
    }
    const key = req.ip;
    const previous = attempts.get(key);
    const entry = previous && previous.until > now ? previous : { count: 0, until: now + 60000 };
    entry.count += 1;
    attempts.set(key, entry);
    if (entry.count > 60) return res.status(429).send("Too many check-in requests");
    next();
  });

  async function lookup(token) {
    if (!/^[a-f0-9]{64}$/.test(token)) return null;
    const index = await db.collection("eventCheckinTokens").doc(sha256(token)).get();
    if (!index.exists) return null;
    const { eventId, userId } = index.data();
    const eventRef = db.collection("flyers").doc(eventId);
    const applicationRef = eventRef.collection("eventApplications").doc(userId);
    const [event, application] = await Promise.all([eventRef.get(), applicationRef.get()]);
    if (!event.exists || event.data().type !== "event" || !application.exists || !application.data().confirmationRequired) return null;
    return { eventRef, applicationRef, event: event.data(), application: application.data() };
  }

  function render(res, token, record, message) {
    const { event, application } = record;
    const alreadyConfirmed = !!application.confirmedAt;
    const statusMessage = message || (alreadyConfirmed ? "Attendance confirmed" : "Awaiting confirmation");
    const statusClass = alreadyConfirmed ? "confirmed" : message ? "attention" : "pending";
    const rewardMessage = application.rewardStatus === "paid"
      ? `Reward credited: ${application.reward} Mailcoin.`
      : application.rewardStatus === "exhausted" ? "Attendance confirmed; reward pool exhausted." : "";
    res.type("html").send(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="theme-color" content="#0a1d33">
  <title>Event check-in | Mailaverse</title>
  <style>
    :root { color-scheme: dark; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang HK", "Noto Sans TC", Roboto, Helvetica, Arial, sans-serif; color: #f8fafc; background: #0a1d33; }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; background: radial-gradient(ellipse at 85% 0, rgba(106,90,224,.18), transparent 42rem), radial-gradient(ellipse at 0 20%, rgba(0,212,235,.06), transparent 32rem), #0a1d33; -webkit-font-smoothing: antialiased; }
    .shell { width: min(680px, calc(100% - 48px)); margin: 0 auto; padding: 32px 0 64px; }
    .site-header { display: flex; align-items: center; gap: 12px; padding-bottom: 20px; margin-bottom: 32px; border-bottom: 1px solid rgba(184,199,218,.14); }
    .brand-mark { display: grid; place-items: center; width: 40px; height: 40px; border: 1px solid rgba(184,199,218,.25); border-radius: 12px; background: linear-gradient(135deg, #6a5ae0, #5142bb); color: #fff; font-size: 1.15rem; font-weight: 800; }
    .brand-name { font-size: 1rem; font-weight: 700; letter-spacing: -.02em; }
    .brand-subtitle { margin-top: 2px; color: #b8c7da; font-size: .75rem; }
    .card { overflow: hidden; border: 1px solid rgba(184,199,218,.16); border-radius: 20px; background: #10253e; box-shadow: 0 16px 48px rgba(0,0,0,.2); }
    .hero { padding: clamp(24px, 5vw, 36px); border-bottom: 1px solid rgba(184,199,218,.14); background: linear-gradient(135deg, #332c69, #10253e 72%); }
    .eyebrow { display: inline-flex; align-items: center; gap: 8px; padding: 7px 10px; border: 1px solid rgba(103,232,249,.25); border-radius: 999px; background: rgba(103,232,249,.08); color: #a5f3fc; font-size: .7rem; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
    .eyebrow::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: #67e8f9; }
    h1 { margin: 18px 0 0; font-size: clamp(1.7rem, 5vw, 2.4rem); line-height: 1.18; letter-spacing: -.035em; overflow-wrap: anywhere; }
    .description { margin: 14px 0 0; color: #dbe4ef; line-height: 1.65; white-space: pre-line; overflow-wrap: anywhere; }
    .content { padding: clamp(24px, 5vw, 36px); }
    .section-label { margin: 0 0 16px; color: #b8c7da; font-size: .72rem; font-weight: 700; letter-spacing: .1em; text-transform: uppercase; }
    .details { margin: 0; }
    .detail { display: grid; grid-template-columns: minmax(90px, 130px) minmax(0, 1fr); gap: 16px; padding: 14px 0; border-top: 1px solid rgba(184,199,218,.12); line-height: 1.5; }
    .detail dt { color: #b8c7da; font-size: .88rem; }
    .detail dd { margin: 0; color: #f8fafc; font-size: .93rem; font-weight: 600; white-space: pre-line; overflow-wrap: anywhere; }
    .checkin { margin-top: 24px; padding: 20px; border: 1px solid rgba(103,232,249,.2); border-radius: 16px; background: rgba(106,90,224,.1); }
    .checkin-heading { margin: 0 0 12px; font-size: 1rem; }
    .status { display: flex; align-items: flex-start; gap: 9px; margin: 0; color: #cbd5e1; font-size: .9rem; line-height: 1.5; }
    .status::before { content: ""; flex: 0 0 auto; width: 8px; height: 8px; margin-top: .42em; border-radius: 50%; background: #f5c943; }
    .status.confirmed { color: #bbf7d0; }
    .status.confirmed::before { background: #4ade80; }
    .status.attention { color: #fde68a; }
    .reward { margin: 10px 0 0; color: #dbe4ef; font-size: .88rem; line-height: 1.5; overflow-wrap: anywhere; }
    form { margin-top: 20px; }
    button { display: inline-flex; justify-content: center; align-items: center; min-height: 48px; padding: 12px 22px; border: 1px solid rgba(255,255,255,.18); border-radius: 12px; background: linear-gradient(135deg, #6a5ae0, #5142bb); color: #fff; font: inherit; font-size: .93rem; font-weight: 700; cursor: pointer; box-shadow: 0 4px 16px rgba(106,90,224,.24); }
    button:hover { background: #5142bb; border-color: #67e8f9; }
    button:focus-visible { outline: 3px solid #67e8f9; outline-offset: 3px; }
    @media (max-width: 540px) {
      .shell { width: calc(100% - 32px); padding-top: 16px; }
      .site-header { margin-bottom: 20px; padding-bottom: 16px; }
      .brand-mark { width: 36px; height: 36px; }
      .checkin { padding: 18px; }
      button { width: 100%; }
    }
    @media (max-width: 360px) {
      .detail { grid-template-columns: 1fr; gap: 3px; }
    }
  </style>
</head>
<body>
  <div class="shell">
    <header class="site-header">
      <span class="brand-mark" aria-hidden="true">M</span>
      <div><div class="brand-name">Mailaverse</div><div class="brand-subtitle">Event to Earn</div></div>
    </header>
    <main class="card">
      <section class="hero">
        <span class="eyebrow">Event check-in</span>
        <h1>${escapeHtml(event.header)}</h1>
        ${event.adContent ? `<p class="description">${escapeHtml(event.adContent)}</p>` : ""}
      </section>
      <div class="content">
        <h2 class="section-label">Event details</h2>
        <dl class="details">
          <div class="detail"><dt>Organizer</dt><dd>${escapeHtml(event.companyDisplayName)}</dd></div>
          <div class="detail"><dt>Venue</dt><dd>${escapeHtml(event.venue)}</dd></div>
          <div class="detail"><dt>Applicant</dt><dd>${escapeHtml(application.username)}</dd></div>
        </dl>
        <section class="checkin" aria-labelledby="checkin-heading">
          <h2 id="checkin-heading" class="checkin-heading">Attendance</h2>
          <p class="status ${statusClass}">${escapeHtml(statusMessage)}</p>
          ${rewardMessage ? `<p class="reward">${escapeHtml(rewardMessage)}</p>` : ""}
          ${alreadyConfirmed ? "" : `<form method="post" action="/events/check-in/${token}"><button type="submit">Confirm Attendance</button></form>`}
        </section>
      </div>
    </main>
  </div>
</body>
</html>`);
  }

  router.get("/events/check-in/:token", async (req, res) => {
    try {
      const record = await lookup(req.params.token);
      if (!record) return res.status(404).send("Check-in not found");
      return render(res, req.params.token, record);
    } catch (error) {
      console.error("Failed to load check-in:", error);
      return res.status(500).send("Check-in unavailable");
    }
  });

  router.post("/events/check-in/:token", async (req, res) => {
    try {
      const record = await lookup(req.params.token);
      if (!record) return res.status(404).send("Check-in not found");
      const { eventRef, applicationRef } = record;
      const result = await db.runTransaction(async (tx) => {
        const [eventDoc, applicationDoc] = await Promise.all([tx.get(eventRef), tx.get(applicationRef)]);
        if (!eventDoc.exists || !applicationDoc.exists) return "Check-in not found";
        const event = eventDoc.data();
        const application = applicationDoc.data();
        if (application.confirmedAt) return "Attendance confirmed";
        const now = new Date();
        if (event.status !== "active" || now < new Date(event.startsAt) || now > new Date(event.endsAt)) return "Check-in is not open";
        const timestamp = now.toISOString();
        const reward = event.rewardPolicy === "event_checkin_v1"
          ? await awardEventCheckin({ db, tx, eventRef, event, application, timestamp })
          : {};
        tx.update(applicationRef, { confirmedAt: timestamp, ...reward });
        tx.update(eventRef, { confirmedCount: (event.confirmedCount || 0) + 1 });
        return "Attendance confirmed";
      });
      const latest = await applicationRef.get();
      return render(res, req.params.token, { ...record, application: latest.data() }, result);
    } catch (error) {
      console.error("Failed to confirm check-in:", error);
      return res.status(500).send("Check-in unavailable");
    }
  });
  return router;
};
