# Simple Sell Automation

**An end-to-end lead engine for a local cash home buyer: from a YouTube ad click, to a validated lead in the CRM, to an AI phone call within minutes, to AI-assisted text follow-up and a ranked morning digest. One small Node service runs all of it.**

Simple Sell Home Offers buys houses for cash in the Portland metro area and Vancouver, WA. This repository is the software that runs the business's front door: a conversion-tuned landing page and quiz, the webhooks behind them, and the automation that turns a stranger's form submission into a qualified conversation without anyone lifting a finger.

It began as a set of Make.com and Zapier scenarios. It is now a single self-hosted service with no database, deployed on Railway.

---

## What it does

| Stage | What happens | Where |
|---|---|---|
| **Capture** | Mobile-first landing page with address autocomplete, a two-step form and a six-question quiz | `public/` |
| **Validate** | Honeypot bot trap and real phone-number validation (area codes and exchanges, not just digit count) before any paid call is triggered | `server.js` |
| **Record** | Upserts the contact in GoHighLevel, writes a structured note, appends a row to a Google Sheet, emails the owner | `lib/ghl.js`, `lib/sheets.js`, `lib/email.js` |
| **Call** | An AI voice agent phones the lead a few minutes after the form is submitted | `lib/voice.js`, `lib/bland.js`, `lib/retell.js` |
| **Retry** | A scheduler re-dials no-answers on a 7-attempt cadence, only inside business hours | `lib/retryCalls.js` |
| **Text** | A Claude-powered SMS agent keeps the conversation going, using the real message thread as memory | `lib/smsBot.js`, `lib/claude.js` |
| **Report** | Every morning, new leads are scored by motivation and urgency and texted to the owner, hottest first | `lib/dailyReport.js`, `lib/leadMotivation.js` |
| **Measure** | Ad tracking (Google Ads, GA4, Meta) is injected server-side and fires a conversion once per lead | `server.js`, `public/quiz.html` |

---

## Architecture

```mermaid
flowchart LR
  AD[YouTube ad] --> LP[Landing page<br/>public/index.html]
  LP -->|POST /webhook/lead-intake/step1| API[Express service<br/>server.js]
  API --> CRM[(GoHighLevel CRM)]
  API --> SHEET[Google Sheets]
  API --> MAIL[Gmail API]
  API -->|after 3 min, guarded| VOICE{lib/voice.js<br/>provider router}
  VOICE --> BLAND[Bland AI]
  VOICE --> RETELL[Retell AI]
  BLAND -->|call analysis webhook| MAKE[Make.com scenario]
  RETELL -->|POST /retell/webhook| API
  API -->|reshaped payload| MAKE
  MAKE --> CRM
  MAKE -->|POST /webhook/call-outcome-notify| API
  LP --> QUIZ[Quiz page]
  QUIZ -->|POST /webhook/lead-intake/step2| API
  CRM -->|customer replies by SMS| API
  API -->|/webhook/sms-bot| CLAUDE[Claude]
  CLAUDE --> CRM
  CRON[node-cron] -->|every 30 min| RETRY[Retry sweep]
  CRON -->|08:00 Pacific| DIGEST[Daily lead report]
  RETRY --> VOICE
  DIGEST --> CLAUDE
```

**State lives in the CRM, not in the service.** There is no database. Contact custom fields hold the call status, retry counter and follow-up flags; contact notes hold call summaries, outcomes and dedup markers. The service reads that state back when it needs it, so a redeploy loses nothing except one in-flight timer (see [Known limitations](#known-limitations)).

---

## The lead's journey

```mermaid
sequenceDiagram
  autonumber
  participant V as Visitor
  participant S as Service
  participant G as GoHighLevel
  participant A as Voice AI
  V->>S: Step 1: address + phone
  S->>S: honeypot check, validate phone (libphonenumber)
  S->>G: find by phone, else create / update contact
  S->>G: structured note + tracking tags
  S-->>V: 200 accepted (immediately)
  V->>S: Quiz answers (step 2), possibly partial on page exit
  S->>G: enrich contact and note
  Note over S: wait 3 minutes so quiz answers land first
  S->>G: guards: DND? mid-retry? duplicate in last 60 s?
  S->>A: place call with lead context
  A->>G: outcome, summary and recording land as a note
  S->>S: no answer? retry sweep re-dials on schedule
```

The 3-minute pause is deliberate: it lets the quiz answers arrive first, so the voice agent opens the call already knowing the timeline, condition and reason for selling.

---

## Engineering highlights

**Provider-agnostic voice layer** (`lib/voice.js`)
One function decides which phone-AI vendor places a call. Run everything on Bland, everything on Retell, or A/B them with `VOICE_PROVIDER=split` and a share percentage. Any single script can be overridden on its own (`VOICE_PROVIDER_OUTBOUND_RESUBMIT=retell`). If Retell refuses a call, the lead is dialed through Bland instead, so a vendor outage never drops a lead.

**One analysis pipeline for every provider** (`lib/retell.js`)
Retell's finished-call payload is reshaped into the format the existing call-analysis scenario already expects, so outcome notes, CRM updates and alert emails work identically whichever vendor made the call. Webhooks are authenticated with a constant-time token comparison, closed by default when no token is configured, and de-duplicated so a retried delivery is never processed twice.

**Defensive intake** (`server.js`)
- Hidden honeypot field silently drops bots.
- Phone numbers are checked against real numbering-plan metadata and normalized to E.164, so a typo never triggers a paid call.
- A 60-second dedup marker (stored as a CRM note) stops double-submits from placing two calls.
- Do-not-contact flags and an in-progress retry cascade both suppress the call.
- The call itself is scheduled after the response goes back, so the form never waits on a voice vendor.

**Retry cadence with business-hours gating** (`lib/retryCalls.js`)
Seven attempts per lead with escalating waits (3 minutes, 1 day, 3 minutes, 1 day, and so on). The sweep runs every 30 minutes and only dials between 8 AM and 8 PM Pacific. It reads last-call time from the CRM, so it needs no queue.

**An SMS agent that remembers** (`lib/smsBot.js`)
Replies are generated by Claude from a structured persona prompt (`prompts/sms-bot.txt`). Conversation memory is rebuilt from the real GoHighLevel message thread on every turn instead of a vendor's hosted memory. The webhook is acknowledged at once and the model call runs afterwards, which removed a reply-delay bug caused by the CRM's webhook timeout. Each reply also appends a short internal summary to the contact record.

**Lead scoring for the morning digest** (`lib/leadMotivation.js`, `lib/dailyReport.js`)
Each overnight lead is classified into a motivation category (inheritance, financial distress, divorce, relocation, and so on) with a one-line "key ask" and a Hot, Warm or Cold urgency. The digest texts the owner a ranked list so the first call of the day goes to the most urgent homeowner.

**Server-side tracking injection** (`server.js`)
Analytics tags are templated into pages at request time from environment variables. Every ID is validated against a strict pattern before it is written into HTML, and nothing loads until its variable is set. The ad conversion fires once per lead, on the page after the form, so the tag is fully loaded and the page stays open while the event is sent.

**A landing page built around the phone** (`public/`)
- Address autocomplete through the Google Places (New) API, with a custom accessible combobox, debounced requests and a regional bias.
- A two-step funnel: low-commitment first question, then a six-step quiz with progress, back-button support and saved state.
- If a visitor leaves mid-quiz, what they already answered is sent with the browser's beacon API so partial leads are not lost.
- The form and button fit in the first screen on phones as small as 360 by 640.

**Email without SMTP** (`lib/email.js`)
The host silently drops outbound SMTP, so notifications go through the Gmail API over HTTPS. All visitor-typed text is HTML-escaped before it reaches the owner's inbox.

---

## Endpoints

| Method and path | Purpose |
|---|---|
| `POST /webhook/lead-intake/step1` | New lead: validate, upsert contact, log, notify, schedule the AI call |
| `POST /webhook/lead-intake/step2` | Quiz answers: enrich the contact and note (no second call) |
| `POST /webhook/lead-intake` | Single-shot variant of intake |
| `POST /webhook/reactivation-call` | Place a call from a CRM reactivation workflow |
| `POST /webhook/call-outcome-notify` | Email the owner when a call ends (for example a booked meeting) |
| `POST /webhook/inbound-unknown-caller` | Create a contact for a cold inbound caller so no call goes unrecorded |
| `POST /webhook/sms-bot` | Customer replied by text: generate and send the reply |
| `POST /retell/webhook` | Retell finished-call delivery (token required) |
| `POST /retell/check-availability` | Calendar lookup tool for the voice agent (token required) |
| `POST /webhook/vapi-end-of-call` | Original VAPI end-of-call handler (legacy path) |
| `POST /webhook/youtube-ads` | Original ad-lead webhook (legacy path) |
| `POST /webhook/daily-lead-report/run` | Run the morning digest on demand |
| `POST /webhook/retry-calls/run` | Run the retry sweep on demand |
| `GET /health` | Liveness check |
| `GET /`, `/quiz.html`, `/thanks.html` | The landing page, quiz and confirmation, with tracking injected |

Scheduled jobs (`node-cron`): the retry sweep every 30 minutes, and the lead digest at 08:00 America/Los_Angeles.

---

## Repository layout

```
server.js            Express app, webhooks, scheduling, tracking injection
field-map.js         CRM custom-field IDs and constants
lib/
  ghl.js             GoHighLevel client: contacts, notes, SMS send and history
  voice.js           Provider router (Bland, Retell, split, fallback)
  bland.js           Bland client: prompts, voicemail text, address normalization
  retell.js          Retell client, webhook auth, payload reshaping, calendar tool
  vapi.js            Legacy VAPI client
  retryCalls.js      No-answer cadence and business-hours gate
  smsBot.js          SMS conversation handler
  claude.js          Anthropic API wrapper
  leadMotivation.js  Motivation and urgency classifier
  dailyReport.js     Morning digest builder and sender
  email.js           Gmail API notifications
  sheets.js          Google Sheets logging
bland/prompts/       Voice agent scripts (formal and "natural conversation" variants)
prompts/             SMS agent persona
retell/              Retell agent registry
scripts/             Retell agent setup and model comparison tooling
public/              Landing page, quiz, thank-you page, privacy page, images
.agents/             Product-marketing context used to keep copy consistent
```

---

## Stack

Node.js, Express 4, `node-cron`, `googleapis`, `libphonenumber-js`, `dotenv`. GoHighLevel for the CRM, Bland and Retell for voice, Anthropic Claude for text and scoring, Google Sheets and Gmail for logging and alerts, Railway for hosting. Make.com still runs two small scenarios (call analysis, and the calendar lookup the voice agents use); everything else is in this repository.

---

## Running it

```bash
npm install
cp .env.example .env      # fill in your keys
npm start                 # http://localhost:3000
```

Each integration degrades on its own: leave a variable unset and that feature is simply off. Tracking tags only load once their IDs are set.

Deploy to Railway with `railway up`. Set the variables from `.env.example` in the Railway dashboard, and point your ad platform's landing URL at the service's public address.

Retell agents are created or updated with `node scripts/retell-setup.js` (use `--dry-run` first). `scripts/retell-model-test.js` compares models side by side.

---

## Design decisions

- **No database.** The CRM is already the system of record, so the service keeps its working state there (custom fields, notes) and stays trivially redeployable.
- **Answer first, work after.** Webhooks that the CRM or a browser is waiting on return as soon as the record is saved; slow vendor calls (the AI call, the model reply) happen afterwards.
- **Idempotent by construction.** Dedup markers, de-duplicated webhook deliveries and one-time conversion firing mean a retry is never a double action.
- **Vendors are replaceable.** Voice, LLM and tracking are each behind a small interface, which is how Bland, Retell and the original VAPI integration can share one pipeline.
- **Fail toward the lead.** Fallback dialing, logged-but-non-blocking side effects (sheet and email failures never stop a call) and cold-caller capture all exist so that a single broken integration does not lose a homeowner.

## Known limitations

- The 3-minute pre-call delay is an in-process timer. A restart inside that window drops the pending call. A persistent job queue would fix it.
- There is no automated test suite yet. Behavior has been verified against live traffic and scripted browser checks.
- The Retell de-duplication cache is in memory and resets on restart.

---

This is a private, proprietary codebase. All rights reserved.
