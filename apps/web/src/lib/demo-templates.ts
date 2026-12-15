/**
 * The demo's email templates: real, finished emails for a made-up company, Acme, so a new user
 * sees what good product email looks like. Table-based with inline styles, the way email clients
 * need it, and readable on a phone. {{variables}} are filled in where an email was "sent".
 */

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const INK = "#18181b";
const MUTED = "#71717a";
const LINE = "#e4e4e7";
const BRAND = "#4f46e5";

type Layout = { preheader: string; body: string; marketing?: boolean; dark?: boolean };

/** The shell every Acme email shares: logo, white card, footer. */
function layout({ preheader, body, marketing, dark }: Layout): string {
  const bg = dark ? "#0b0b0f" : "#f4f4f5";
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title></title></head>
<body style="margin:0;padding:0;background:${bg};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${preheader}&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${bg};"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;">
<tr><td style="padding:0 4px 20px;font-family:${FONT};">
  <table role="presentation" cellpadding="0" cellspacing="0"><tr>
    <td style="width:26px;height:26px;background:${BRAND};border-radius:7px;color:#fff;font-weight:700;font-size:14px;text-align:center;font-family:${FONT};">A</td>
    <td style="padding-left:9px;font-size:16px;font-weight:700;letter-spacing:-0.2px;color:${dark ? "#fff" : INK};font-family:${FONT};">Acme</td>
  </tr></table>
</td></tr>
<tr><td style="background:#ffffff;border-radius:16px;border:1px solid ${dark ? "#1f1f27" : LINE};padding:36px 36px 32px;font-family:${FONT};color:${INK};">
${body}
</td></tr>
<tr><td style="padding:22px 8px 0;font-family:${FONT};font-size:12px;line-height:18px;color:${MUTED};text-align:center;">
  Acme Inc. · 548 Market St, San Francisco, CA 94104<br>
  ${marketing ? `You're getting this because you subscribed to Acme updates. <a href="{{unsubscribe_url}}" style="color:${MUTED};text-decoration:underline;">Unsubscribe</a> · <a href="{{preferences_url}}" style="color:${MUTED};text-decoration:underline;">Email preferences</a>` : `This is a service email about your Acme account.`}
</td></tr>
</table></td></tr></table></body></html>`;
}

const h1 = (t: string) => `<h1 style="margin:0 0 12px;font-size:24px;line-height:31px;font-weight:700;letter-spacing:-0.4px;color:${INK};">${t}</h1>`;
const p = (t: string, extra = "") => `<p style="margin:0 0 16px;font-size:15px;line-height:24px;color:#3f3f46;${extra}">${t}</p>`;
const small = (t: string) => `<p style="margin:20px 0 0;font-size:13px;line-height:20px;color:${MUTED};">${t}</p>`;
const hr = `<div style="height:1px;background:${LINE};margin:24px 0;"></div>`;
const button = (label: string, href: string, color = INK) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 4px;"><tr><td style="border-radius:10px;background:${color};"><a href="${href}" style="display:inline-block;padding:13px 22px;font-family:${FONT};font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:10px;">${label}</a></td></tr></table>`;
const steps = (items: [string, string][]) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 20px;">${items.map(([t, d], i) =>
    `<tr><td valign="top" style="width:28px;padding:8px 0;"><div style="width:22px;height:22px;border-radius:11px;background:#eef2ff;color:${BRAND};font-size:12px;font-weight:700;line-height:22px;text-align:center;">${i + 1}</div></td><td style="padding:8px 0 8px 8px;font-size:15px;line-height:22px;color:#3f3f46;"><strong style="color:${INK};">${t}</strong><br>${d}</td></tr>`).join("")}</table>`;
const sign = (who = "Maya, founder of Acme") => p(`Cheers,<br>${who}`, "margin-top:20px;");

export type DemoTemplate = { key: string; name: string; subject: string; variables: string[]; kind: "transactional" | "campaign" | "automation"; html: string; sample: Record<string, string> };

export const DEMO_TEMPLATES: DemoTemplate[] = [
  // ── Transactional: one email per type, sent by the app ──
  {
    key: "welcome", kind: "transactional", name: "Welcome", subject: "Welcome to Acme, {{first_name}}", variables: ["first_name", "dashboard_url"],
    sample: { first_name: "Maya", dashboard_url: "https://app.acme.com" },
    html: layout({ preheader: "Your workspace is ready. Here's how to get going in five minutes.", body:
      h1("Welcome to Acme, {{first_name}} 👋") +
      p("Your workspace is ready. Most teams get their first result in under five minutes, so here's the shortest path:") +
      steps([["Connect your data", "Import a CSV or link your database."], ["Invite your team", "Everyone sees the same dashboard, no extra seats."], ["Share your first report", "One link, always up to date."]]) +
      button("Open your dashboard", "{{dashboard_url}}") +
      small("Questions? Just reply to this email; a real person reads every one.") }),
  },
  {
    key: "code", kind: "transactional", name: "Verification code", subject: "{{code}} is your Acme verification code", variables: ["code"],
    sample: { code: "482 913" },
    html: layout({ preheader: "Your code expires in 10 minutes.", body:
      h1("Your verification code") +
      p("Enter this code to sign in to Acme. It expires in 10 minutes.") +
      `<div style="margin:8px 0 20px;padding:20px;border-radius:12px;background:#f4f4f5;text-align:center;font-family:'SF Mono',Menlo,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:${INK};">{{code}}</div>` +
      small("If you didn't try to sign in, you can ignore this email. Someone may have typed your address by mistake.") }),
  },
  {
    key: "reset", kind: "transactional", name: "Password reset", subject: "Reset your Acme password", variables: ["first_name", "reset_url"],
    sample: { first_name: "Maya", reset_url: "https://app.acme.com/reset" },
    html: layout({ preheader: "This link works once and expires in an hour.", body:
      h1("Reset your password") +
      p("Hi {{first_name}}, we got a request to reset the password for your Acme account. Click below to choose a new one.") +
      button("Choose a new password", "{{reset_url}}") +
      small("This link works once and expires in 1 hour. If you didn't ask for this, your password is unchanged and you can ignore this email.") }),
  },
  {
    key: "receipt", kind: "transactional", name: "Purchase receipt", subject: "Your Acme receipt #{{number}}", variables: ["first_name", "number", "plan", "amount", "date", "invoice_url"],
    sample: { first_name: "Maya", number: "1042", plan: "Pro, yearly", amount: "$228.00", date: "December 12, 2026", invoice_url: "https://app.acme.com/billing" },
    html: layout({ preheader: "Thanks for your payment of {{amount}}.", body:
      h1("Thanks for your payment") +
      p("Hi {{first_name}}, here's your receipt. Nothing else to do; your plan is active.") +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 20px;font-size:14px;line-height:20px;color:#3f3f46;border:1px solid ${LINE};border-radius:12px;">
        <tr><td style="padding:14px 16px;color:${MUTED};">Receipt</td><td align="right" style="padding:14px 16px;font-weight:600;color:${INK};">#{{number}}</td></tr>
        <tr><td style="padding:0 16px 14px;color:${MUTED};">Date</td><td align="right" style="padding:0 16px 14px;">{{date}}</td></tr>
        <tr><td style="padding:14px 16px;border-top:1px solid ${LINE};">{{plan}}</td><td align="right" style="padding:14px 16px;border-top:1px solid ${LINE};">{{amount}}</td></tr>
        <tr><td style="padding:14px 16px;border-top:1px solid ${LINE};font-weight:700;color:${INK};">Total paid</td><td align="right" style="padding:14px 16px;border-top:1px solid ${LINE};font-weight:700;color:${INK};">{{amount}}</td></tr>
      </table>` +
      button("Download invoice (PDF)", "{{invoice_url}}") +
      small("Paid with Visa ending 4242. Need a change to your billing details? Reply to this email.") }),
  },

  // ── Campaigns: one email each, sent to a segment on a date ──
  {
    key: "newsletter", kind: "campaign", name: "Product update", subject: "What's new in Acme: December", variables: ["first_name"],
    sample: { first_name: "Maya" },
    html: layout({ marketing: true, preheader: "Scheduled reports, a faster editor and 12 small fixes.", body:
      `<div style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;color:${BRAND};">December update</div>` +
      h1("Three things you asked for") +
      p("Hi {{first_name}}, here's what shipped this month. Every one of these came from a customer email.") +
      hr +
      `<h2 style="margin:0 0 6px;font-size:17px;font-weight:700;color:${INK};">📅 Scheduled reports</h2>` + p("Send any report to your team every Monday at 9:00. No more screenshots in Slack.") +
      `<h2 style="margin:8px 0 6px;font-size:17px;font-weight:700;color:${INK};">⚡ A 3× faster editor</h2>` + p("Large dashboards now open instantly, even with 50 charts.") +
      `<h2 style="margin:8px 0 6px;font-size:17px;font-weight:700;color:${INK};">🔗 Share with a link</h2>` + p("Anyone with the link can view, nothing to sign up for. Turn it off any time.") +
      button("See everything that's new", "https://acme.com/changelog", BRAND) +
      sign() }),
  },
  {
    key: "bf-early", kind: "campaign", name: "Black Friday · Early access", subject: "Early access: 40% off Acme Pro starts now", variables: ["first_name", "offer_url"],
    sample: { first_name: "Maya", offer_url: "https://acme.com/black-friday" },
    html: layout({ marketing: true, dark: true, preheader: "Subscribers get in a week before everyone else.", body:
      `<div style="margin:-36px -36px 28px;padding:40px 36px;border-radius:16px 16px 0 0;background:#0b0b0f;text-align:center;">
        <div style="font-size:12px;font-weight:700;letter-spacing:2px;color:#a5b4fc;text-transform:uppercase;">Black Friday · early access</div>
        <div style="margin-top:10px;font-size:56px;line-height:56px;font-weight:800;letter-spacing:-2px;color:#ffffff;">40% off</div>
        <div style="margin-top:8px;font-size:15px;color:#d4d4d8;">Acme Pro, yearly. For subscribers only, until Nov 27.</div>
      </div>` +
      p("Hi {{first_name}}, you're on the list, so you get in first. This is our biggest discount of the year and it won't come back until next November.") +
      button("Claim 40% off", "{{offer_url}}", BRAND) +
      small("Offer applies to the first year of a new or upgraded Pro plan.") }),
  },
  {
    key: "bf-tomorrow", kind: "campaign", name: "Black Friday · Opens to everyone", subject: "Tomorrow: Black Friday opens to everyone", variables: ["first_name", "offer_url"],
    sample: { first_name: "Maya", offer_url: "https://acme.com/black-friday" },
    html: layout({ marketing: true, preheader: "Your early-access price is still waiting.", body:
      h1("Tomorrow, everyone gets the deal") +
      p("Hi {{first_name}}, Black Friday opens to the public tomorrow. Your early-access link still works today, so there's no rush and no queue:") +
      `<div style="margin:4px 0 20px;padding:18px 20px;border-radius:12px;background:#eef2ff;font-size:15px;line-height:22px;color:${INK};"><strong>40% off Acme Pro, yearly</strong><br><span style="color:#4338ca;">That's $137 instead of $228 for the year.</span></div>` +
      button("Use my early-access price", "{{offer_url}}", BRAND) +
      sign() }),
  },
  {
    key: "bf-last", kind: "campaign", name: "Black Friday · Last hours", subject: "⏳ Last hours: 40% off ends at midnight", variables: ["first_name", "offer_url"],
    sample: { first_name: "Maya", offer_url: "https://acme.com/black-friday" },
    html: layout({ marketing: true, preheader: "The year's biggest discount ends tonight.", body:
      `<div style="margin:0 0 16px;display:inline-block;padding:6px 12px;border-radius:999px;background:#fef2f2;color:#b91c1c;font-size:13px;font-weight:700;">Ends tonight at 23:59</div>` +
      h1("Last call for 40% off") +
      p("Hi {{first_name}}, a quick one: our Black Friday price ends at midnight. After that, Pro goes back to $228 a year.") +
      button("Get 40% off before midnight", "{{offer_url}}", "#dc2626") +
      small("Already upgraded? Thank you. You can ignore this one.") }),
  },

  // ── Automations: several emails, timed per person ──
  {
    key: "onb-tips", kind: "automation", name: "Onboarding · Day 2 tips", subject: "3 tricks our best customers use", variables: ["first_name", "dashboard_url"],
    sample: { first_name: "Maya", dashboard_url: "https://app.acme.com" },
    html: layout({ marketing: true, preheader: "Two minutes each, and you'll wonder how you worked without them.", body:
      h1("3 tricks our best customers use") +
      p("Hi {{first_name}}, you've had Acme for two days. These are the things that make people stay:") +
      steps([["Press ⌘K anywhere", "Jump to any report, contact or setting in two keystrokes."], ["Pin your key number", "It shows at the top of every page, so you never hunt for it."], ["Get Monday digests", "One email with what changed last week. Turn it on in Settings."]]) +
      button("Try them now", "{{dashboard_url}}") +
      sign() }),
  },
  {
    key: "trial-ending", kind: "automation", name: "Trial ending", subject: "Your Acme trial ends in {{days}} days", variables: ["first_name", "days", "upgrade_url"],
    sample: { first_name: "Maya", days: "3", upgrade_url: "https://app.acme.com/billing" },
    html: layout({ preheader: "Keep your dashboards, reports and team. Upgrade in one click.", body:
      h1("Your trial ends in {{days}} days") +
      p("Hi {{first_name}}, your trial ends soon. Upgrade now and everything stays exactly where it is: your dashboards, reports and team.") +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 20px;font-size:14px;line-height:22px;color:#3f3f46;">
        <tr><td style="padding:4px 0;">✓&nbsp; Unlimited dashboards and reports</td></tr>
        <tr><td style="padding:4px 0;">✓&nbsp; Your whole team, no per-seat fees</td></tr>
        <tr><td style="padding:4px 0;">✓&nbsp; Scheduled reports and link sharing</td></tr>
      </table>` +
      button("Upgrade to Pro", "{{upgrade_url}}", BRAND) +
      small("Not ready? Reply and tell us what's missing; we read every answer.") }),
  },
];

/** Fill {{variables}} with the template's sample values, for emails the demo pretends were sent. */
export const filled = (t: DemoTemplate, extra: Record<string, string> = {}) =>
  t.html.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => extra[k] ?? t.sample[k] ?? (k.endsWith("_url") ? "#" : ""));
export const filledSubject = (t: DemoTemplate, extra: Record<string, string> = {}) =>
  t.subject.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => extra[k] ?? t.sample[k] ?? "");
export const tpl = (key: string) => DEMO_TEMPLATES.find((t) => t.key === key)!;
