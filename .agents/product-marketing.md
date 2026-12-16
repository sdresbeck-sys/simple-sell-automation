# Product Marketing Context

**Document version:** v1
**Last updated:** 2026-11-17

## Product Overview
**One-liner:** A local wholesale real estate company that buys houses directly from homeowners for cash, as-is, with no repairs, showings, or fees.
**What it does:** Simple Sell Home Offers finds homeowners who need or want to sell fast, makes a cash offer on their property as-is, and closes in as little as two weeks — no listing, no agent commissions, no repairs required before sale.
**Product category:** Cash home buyer / wholesale real estate investor (the "we buy houses" category).
**Product type:** Local service business, not software. (The software in this repo — AI calling/texting, lead routing — exists to run this business, not to sell to others.)
**Business model:** Acquire properties below market value (cash, as-is), then resell or assign the contract for a margin. Revenue is per-deal, not recurring.

## Target Audience
**Target companies:** N/A — B2C. Individual homeowners.
**Decision-makers:** The homeowner themselves, sometimes a co-owner (sibling, spouse, estate co-executor) who needs to agree.
**Primary use case:** Sell a property quickly, for certain cash, without the work/cost/uncertainty of a traditional listing.
**Jobs to be done:**
- Get rid of a property they can't or don't want to maintain, with zero further effort on their part
- Convert an inherited, vacant, or burdensome property into cash fast
- Avoid the stress, cost, and timeline risk of listing with an agent
**Use cases:**
- Inherited a property after a death and don't want to manage/fix/sell it the traditional way
- Falling behind on mortgage payments and need out before foreclosure
- Going through divorce and need a fast, clean split of the asset
- Relocating out of state/country and can't manage a traditional sale remotely
- Downsizing/retiring and want a no-hassle exit
- Own a vacant/absentee property they never use and don't want to maintain

## Personas
N/A (B2C, single decision-maker in almost all cases; occasionally a co-owner who needs separate buy-in).

## Problems & Pain Points
**Core problem:** The homeowner has a property they need to be rid of, but a traditional sale (listing, repairs, showings, financing timelines, agent fees) costs more time, money, or emotional energy than they have.
**Why alternatives fall short:**
- Listing with an agent means repairs, showings, commissions (typically 5-6%), and a sale that can still fall through on financing
- Selling solo (FSBO) means doing all the work of an agent with none of the tools or buyer network
- Other cash-buyer competitors are often bigger, out-of-area operations that feel impersonal or predatory ("lowball" reputation)
**What it costs them:** Time (weeks to months listed), money (repairs + commissions + holding costs), and — in distress situations (death, divorce, missed payments) — ongoing stress every day the property sits unsold.
**Emotional tension:** Grief (death/probate), shame or anxiety (missed mortgage payments), overwhelm (inherited property far away, unclear what it's even worth), skepticism (is a "we buy houses" offer a scam/lowball).

## Competitive Landscape
**Direct:** National/regional cash-buyer franchises and other local wholesalers (We Buy Ugly Houses, local competitors) — often feel impersonal, out-of-area, or come with a lowball reputation; slower or more scripted follow-up.
**Secondary:** Traditional real estate agents — solve the same underlying problem (sell the house) but trade speed/certainty for a shot at a higher price, with real cost and risk (repairs, showings, financing fall-through, 5-6% commission).
**Indirect:** Doing nothing / letting the property sit — the fallback when a seller is too overwhelmed (grief, distance, missed payments) to act at all; the silent competitor in distress situations.

## Differentiation
**Key differentiators:**
- Local: based in Oregon/SW Washington, buys within ~30 miles of Portland — not a faceless national call center
- Fast: can close in as little as two weeks
- No repairs, no showings, no fees, no commissions — buys completely as-is
- Human-led close: Cannon (the actual home-buying specialist) personally handles every offer call, not a script-reading rep
**How we do it differently:** AI (voice calls + text, see `bland/prompts/` and `prompts/sms-bot.txt`) handles the first touch — qualifying motivation, timeline, price, condition — so a human (Cannon) only steps in once a lead is warm and ready to talk numbers.
**Why that's better:** Leads get an immediate, always-on response instead of waiting on a callback; Cannon's time goes to real conversations, not cold triage.
**Why customers choose us:** Speed + certainty + a local, human closer, without the discount-broker feel of bigger cash-buyer chains.

## Objections
| Objection | Response |
|-----------|----------|
| "Is this a scam?" | We're a small local team. We work with legit title companies and handle everything transparently. |
| "You're going to lowball me" | We aim to make it worth your time — no showings, no fees, we cover everything, as-is. |
| "Why wouldn't I just list it?" | Listing works great if you've got time, can do repairs, and want to show the house. We're here if you'd rather a faster, more private option. |
| "Can't you just text me the offer?" | Cannon needs a few details on a quick call to make a real, solid offer — it's a short, no-pressure chat. |

**Anti-persona:** Sellers who want top-of-market retail price and have the time/resources to list traditionally — not who this offer is for, and the AI scripts are built to identify and gently disqualify them rather than over-promise.

## Switching Dynamics
**Push:** Urgency (death, divorce, missed payments) or sheer hassle-avoidance (absentee/inherited property, downsizing) pushes them away from "do nothing" or "list it."
**Pull:** Speed, certainty, no repairs/fees, and a real local person (Cannon) they can actually talk to.
**Habit:** Default assumption that "selling a house" means listing with an agent — the cash-offer path isn't the first thing most people think of.
**Anxiety:** Fear of being lowballed or scammed by an unfamiliar "we buy houses" operation; worry about giving up value by not listing.

## Customer Language
**How they describe the problem (verbatim, from real leads):**
- "I am having a hard time keeping up with mortgage payments. I have missed some mortgage payments."
- "My mother is in her last few months."
- "I bought it as a Property for a friend and then he didn't complete the sale or the purchase"
- "Maybe some day soon" / "Just seeing what [is] out there" (low-intent browsers)
**How they describe us / what they want:** "just want an offer," "can't you just text me the offer," "not giving the house away for free, right?"
**Words to use:** cash, as-is, no repairs, no showings, no fees, fast, local, no pressure.
**Words to avoid:** "cash offer" as the opening line (reads as a sales pitch on first contact — use "buys homes for cash" or "options for your property" instead, per `prompts/sms-bot.txt`), corporate/legal-sounding language, anything that sounds scripted.
**Glossary:**
| Term | Meaning |
|------|---------|
| As-is | Buy the property in its current condition, no repairs required from seller |
| Cannon | The human home-buying specialist who closes every deal personally |
| Alex / Seth (AI persona) | The AI assistant persona used in voice calls and texts for first-touch qualification |

## Brand Voice
| Attribute | Means | Doesn't mean | Example line |
|-----------|-------|--------------|--------------|
| Warm, human | Sounds like a real local person checking in, reacts to what the lead actually said | Scripted, corporate, salesy | "Oh interesting, so it's really about needing to get out quickly." |
| Low-pressure | Gives an out at every step, never pushes past a soft no | Aggressive closing, repeated asks | "No pressure at all, just checking if you'd like to chat with Cannon about your options." |
| Plain-spoken | Short sentences, numbers said in full words, no jargon | Legalese, real-estate-agent jargon | "We buy homes completely as-is — no showings, no repairs." |
| Locally grounded | Names the city/area, positions as a small local team | Vague "nationwide" or franchise language | "Simple Sell is a local home-buying team based in Oregon and SW Washington." |

**Tone by context:**
- First outbound contact: soft, curious, never leads with "cash offer"
- Re-engagement (no reply): light, varied, never repeats the same line twice
- Objection handling: direct, honest, never defensive
- Closing/booking: warm urgency toward a specific call time with Cannon, not pressure

**Terms we own:** "buys homes for cash," "as-is," "no repairs, no showings, no fees."
**Never use (and why):** "cash offer" on first contact (reads as a sales pitch, tested finding baked into the live AI prompts) · fabricated stats, testimonials, or review counts (none exist yet — see Proof Points).

## Proof Points
**Metrics:** None verified/collectable yet (no public review count, no "homes bought" counter is currently accurate enough to publish).
**Customers:** None with permission to name publicly yet.
**Testimonials:** None collected yet — do not fabricate. Add here once real ones exist.
**Value themes:**
| Theme | Proof |
|-------|-------|
| Local | Based in Oregon/SW Washington, buys within ~30mi of Portland |
| Fast | Can close in as little as two weeks |
| No-hassle | As-is purchase, no repairs/showings/fees |
| Human-led | Cannon personally handles every offer call |

## Goals
**Business goal:** Replace the fired marketing agency's ad funnel with a self-run one; the business now owns its own landing page, ad spend, and lead pipeline directly.
**Conversion action:** Homeowner submits property address + contact info on the landing page form, triggering the AI call/text qualification flow already built (`lib/bland.js`, `lib/smsBot.js`).
**Current metrics:** ~116 real leads processed to date (per Nov 2026 qualification pass), geographic qualification criterion: Oregon or Washington, within 30 miles of Portland.

## Paid Ads (optional)
**Target CPA / ROAS:** Not yet established — business is newly self-managing ads after firing its agency.
**Hard floor:** Not yet established.
**Budget and pacing:** Not yet established.
**Conversions that count:** Form submission → qualified lead (in OR/WA, within 30mi of Portland) is the conversion that should feed ad platform optimization; out-of-area submissions should NOT count as a win even though they're a form fill.
**Known tracking weaknesses:** None set up yet — this landing page build is the first step toward real conversion tracking (UTM capture already exists in the lead-intake webhook; pixel/CAPI wiring not yet built).
**Good lead vs. form fill:** A good lead is in-area (OR/WA, ≤30mi Portland) with a real property address; an out-of-area submission is a form fill but not a good lead and should be geofenced out at the form level where possible.
**Campaigns:** None yet — first campaign will be the new self-run landing page launch, platform TBD (YouTube/Google first, per decision log below).
**Agent may:** read, compare, flag, draft, recommend.
**Agent may not (without approval):** change budgets or bids, pause or launch, edit tracking, publish ads.

## Learnings
| Date | Learning | Evidence | Applies to | Status |
|------|----------|----------|------------|--------|
| 2026-11-09 | Real estate-owning leads cluster into a small set of motivation categories: Death/Probate, Financial Distress, Divorce/Life Change, Relocation, Downsizing/Retirement, Unwanted/Absentee Property, Low Intent/Browsing | Pulled from 116 real contacts' "reason for selling" answers | copywriting, cro, ad-creative | active |
| 2026-11-17 | Business decided to self-manage ads/landing page after firing its marketing agency | User statement | marketing-plan, ads, cro | active |
| 2026-11-17 | No real testimonials/reviews exist yet — honest trust signals only (local focus, direct contact, transparent process), never fabricated social proof | User instruction | copywriting, cro | active |

## Changelog
- v1 (2026-11-17) — Initial context, drafted from the full session history (real lead data, existing AI call/text prompts, GHL contact data) rather than from scratch.
