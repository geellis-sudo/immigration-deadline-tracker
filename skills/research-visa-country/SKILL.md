---
name: research-visa-country
description: Research a country's work-visa process from official government sources and draft a Visa Tracker rule set plus a counsel review page. Use when asked to add a country to the visa tracker or find its work visa requirements.
---

# Research a country for the Visa Tracker

Produces a DRAFT process for counsel review. Nothing becomes live (no deadlines, reminders or form filling) until a person approves it with `research/approve-rules.mjs`.

Two ways to run it:
- **Automated (API):** `cd research && npm install && node research-country.mjs "<Country>" --nationality "<home country>" --scenario "<who is going, for how long>"`. Needs `ant auth login` or an `ANTHROPIC_API_KEY`. Use this when the person has API access.
- **In this chat (no API key):** follow the steps below with your own web search and fetch tools, then import the result.

## Steps (in-chat)

1. Confirm the scenario in one line if it isn't clear: destination country, applicant nationality, employer type (home employer posting vs local hire), expected length. Default: U.S. citizen, U.S. employer, short assignment to long secondment.
2. Research with web search and fetch. Rely on **official sources**: the destination's embassy/consulates in the applicant's country, the national immigration/migration authority, labour-market authorities, regional authorities that decide permits, and the official visa centre. Use law-firm or relocation pages only to locate official pages; label anything taken from them as secondary.
3. Cover, with a URL for every fact: routes and thresholds (days, duration, quotas, salary, intra-company vs local hire) and who files; every step from document gathering (apostilles, translations) to filing, decision, entry visa, arrival registration, biometrics, permit card, renewal and maximum stay; processing times and hard deadlines (e.g. "register within N days", how long an approval stays valid); forms with direct URLs and whether each is an online form, PDF or portal; how authority emails look (sender domains, local-language wording for receipt, approval, document requests, appointments, visa issued, rejection; case-number format); fees; open questions for counsel.
4. Write the rule set as JSON in the exact shape of `rules/switzerland.json` in the Visa Tracker folder (read it first), with these top-level keys: `country, code, summary, routes[], steps[], forms[], email{relevance, reference, routeHints[], signals[]}, sources[], openQuestions[]`, plus `scenario`.
   - `steps[].difficulty`: complex (third parties, apostilles, translations, housing; reminded 6 weeks ahead), moderate (file an application, book an appointment; 3 weeks), simple (form, payment, call; 1 week), milestone (something that happens).
   - `steps[].critical`: true for steps whose deadline, if missed, can cost the permit or bring a fine, above all deadlines that run from arrival in the country (registration, biometrics). Critical steps are reminded daily in the last week and every day while overdue.
   - Include an `arrival` step (milestone, `when: {from: "target_start", days: 0}`) and count post-arrival steps from `arrival`, so the tracker can recompute them from the flight in the applicant profile.
   - `steps[].when` / `notLaterThan`: `{from, days, businessDays}`; `from` is `target_start`, `target_end`, another step id, or `none` (date only from email). Plan for the cautious end of official processing-time ranges.
   - `steps[].sourceUrls`: the official URLs supporting the step.
   - `forms[].fields`: only ids from `vtApplicantFields_()` in `src/ApplicantProfile.gs`.
   - Email patterns are JavaScript regex source strings, case-insensitive, in English and the local language(s). `email.relevance` must only match emails about this country.
   - Do not add steps, forms or URLs your sources don't support. Put every doubt in `openQuestions`.
5. Save it as `<country>-gathered.json` and run `node research/import-rules.mjs <country>-gathered.json`. Fix any errors it prints and run it again.
6. Give the person `rules/<country>.summary.html` (the page for immigration counsel) and `rules/<country>.steps.csv` (counsel edits it: change timing, wording, difficulty or the critical flag, set include = no to drop a step, add rows, use counsel_comment). Tell them that approval is a separate step: `node research/approve-rules.mjs "<Country>" --by "<approver>" [--edits <country>.steps.csv]`, and that only the approved version drives deadlines and notices.
