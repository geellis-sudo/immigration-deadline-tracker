# Visa Tracker

There are two versions with the same logic: Google (Gmail and Google Calendar, in `src/`) and Microsoft 365 (Outlook, in `outlook/`, see the last section). The tracker reads only "Visa" emails. It finds the dates and status changes in them, puts each deadline on a dedicated **Visa Tracker** calendar, and reminds you ahead of time. Reminders start earlier for harder tasks (6 weeks out for complex ones) and get more frequent as the deadline nears, until the item is done. Deadlines that run from arrival in the country are critical, and count from the flight in the applicant profile. Country rules live in one file, so you add a country by copying a template. Switzerland is the first country.

**Hosted version:** https://immigration-deadline-tracker.netlify.app (code in `standalone/`). To let other people use it and choose countries, see [docs/sharing-guide.html](docs/sharing-guide.html).

You never enter employee data. The plan builds itself from what the emails show. Here is an example: a filing receipt, then an approval with "valid until 30.05.2027" that mentions a D visa. From those the script derives "apply for the D visa by 2 Mar" and "claim the D visa by 11 Mar". If you want the full plan before any email arrives, you can give a matter a start date with `startMatter(...)`. This is optional.

## Why Google Apps Script

- **It runs inside Google.** There is no server, no hosting and no third-party service. Email text never leaves the Google account that receives it.
- **It is built for Gmail and Calendar.** Scheduled runs (hourly scan, daily digest) are free.
- **It is plain JavaScript.** The core logic (rules, date reading, planning, reminders) has no Google calls in it, so the same files can power an Outlook version.

## How access is limited to "Visa" emails

The tracker runs inside your own Gmail. There is no second mailbox and no forwarding. Three locks keep it to visa emails:

1. **Read-only access.** The tracker's Gmail permission is `gmail.readonly`. It cannot send, delete, label or change email. It sends its own reminder with a separate send-only permission, and it never forwards or replies to your mail.
2. **A subject filter on every search.** Every search includes `subject:visa`, written into the code. Settings cannot remove it. Emails you sent yourself are skipped (`-from:me`).
3. **A subject check before any body is opened.** For each result the script first fetches only the Subject header. It downloads the body only if the subject contains "visa". `VT_SUBJECT_RULE` in `Classifier.gs` holds this rule. The tests feed in a non-visa email and confirm its body is never fetched.

The tracker's own emails ("Immigration deadlines", "Immigration update") deliberately never contain "visa", so it never reads itself.

## Setup: a spreadsheet that sets itself up

The tracker lives in a Google Sheet called **Visa Tracker**, with a **Visa Tracker** menu and a sidebar. Nobody edits code or runs functions.

**Once, by one person (about 5 minutes):**
1. Create a new Google Sheet. Name it **"Visa Tracker (click Make a copy to get your own)"**. Google shows this name on its copy screen, so people know what they are copying. Each copy renames itself to plain "Visa Tracker" when Start is clicked.
2. Go to **Extensions → Apps Script**. Click the gear icon and tick *Show "appsscript.json" manifest file*. Replace that file's contents with `dist/appsscript.json`. Then replace `Code.gs` with the whole of `dist/VisaTracker.gs`. Save and close the tab.
3. Reload the sheet. A **Start here** tab appears with the instructions, an arrow pointing to the menu, and a blue button that opens the panel.

**To share it**, use one of two links. In each, replace `/edit…` at the end of the sheet's link:
- **Preview link (recommended):** end it with `/template/preview`. People see the Start here page first, explaining what the tool is, with a **Use template** button at the top right.
- **Copy link:** end it with `/copy`. Google's own "Make a copy?" screen opens, showing the file name. Google does not let you change anything else on that screen.

A copy never inherits the original's applicants or settings. The file needs at least "Anyone with the link can view" sharing.

**What Google does not allow:** a floating pointer that hovers over Sheets' own menu. The closest equivalents are all built in: the Start here tab (yellow banner with an up arrow naming the menu), a pop-up note in the bottom-right corner each time the file opens, and a big blue button on the page that opens the panel directly. After Start, the panel opens by itself every time.

The illustrated one-page guide for users is `USER-GUIDE.html`.

**Everyone:**
1. Open the sheet and click the blue **Open the Visa Tracker panel** button on the Start here tab, or choose **Visa Tracker → Open panel** in the menu bar.
2. Click **Start**. Google asks once for permission and shows "Google hasn't verified this app", because the tool is private to you. Click **Advanced → Go to Visa Tracker → Allow**. The tracker then sets itself up in preview mode. It says it is waiting for your visa country.
3. Pick the country. Click **Add applicant** and enter the name, the first work day, the flight, and the email addresses that should get updates. Everything else is optional. The applicant's tab in the sheet holds the remaining details for forms.
4. Check the timeline in the sidebar, then click **Go live**. This puts the dates on a **Visa Tracker** calendar and emails you each morning when something needs attention.

After that, the sidebar has the rest: **Done** next to each item, **Confirm actual arrival** after landing, **Edit** when the flight changes, **Check emails now**, and **Pause**.

**Removing the warning (later).** The "unverified app" screen appears once per person because the script is private. If the firm uses Google Workspace, an admin can publish it as an internal Workspace add-on for the domain. Internal apps skip Google's verification, so nobody sees the warning, and it installs from the side panel with no copying at all. For people outside the firm, publishing publicly would need Google's verification, plus a paid annual security assessment because it reads Gmail. That is not worth it for this use.

Developers: the single file is built from `src/` with `node tools/build-single-file.js`. The functions in `Main.gs` (`previewPlan`, `startMatter`, `confirmArrival` and the rest) still work from the Apps Script editor.

## Reminders that escalate (`Difficulty.gs`)

While an item is not done, its reminders get more frequent as the deadline approaches. They stop as soon as it is done.

| Difficulty | Examples | "Start" entry | Daily-digest reminders (days before the deadline) | Calendar pop-ups |
|---|---|---|---|---|
| Complex | Documents, apostilles, translations, housing, certificates | 42 days before | weekly from 42, every 3 days from 14, every 2 from 7, daily from 3 | 28, 14, 7, 2, 1 |
| Moderate | Filing an application, booking an appointment | 21 days before | weekly from 21, every 3 days from 10, every 2 from 5, daily from 2 | 14, 7, 3, 1 |
| Simple | A form, a payment, a phone call | none | every 3 days from 7, daily from 2 | 7, 3, 1 |
| Milestone | Approval expected, appointment, expiry | none | at 7, daily from 3 | 3, 1 |

**Critical items.** Some steps can cost the permit if missed. They are marked `critical: true` in the rule set, and counsel can switch the flag on or off in the review sheet. In Switzerland these are:
- the D visa claim before the authorization expires
- the housing paperwork
- booking and attending the residents' office registration (within 14 days of arrival)
- biometrics

On top of their tier's schedule, critical items are reminded weekly from 4 weeks out, every 2 days from 2 weeks, and daily for the last week. **They keep reminding every day while overdue, until marked done.** They are listed first, marked CRITICAL on the calendar and in the email, and when one is due within 3 days or overdue, the digest subject starts with **URGENT:**.

Ordinary items that are overdue stay in the digest for 14 days. A deadline can appear at short notice, for example when an approval arrives and the D visa is due in 5 days. That deadline is announced once as **NEW** in the next digest. The digest's subject is "Immigration deadlines", which deliberately has no "visa", so it never loops back into the tracker. Google Calendar allows only 5 pop-ups per event and nothing more than 28 days ahead, so the longer lead times come from the "Start" entry and the digest. Planned tasks that would fall on a weekend move to the Friday before.

## Flights and arrival: the deadlines that run from arrival

In Switzerland, registration (14 days), and biometrics after it, count from the day the person arrives. The tracker therefore takes the arrival date from the best source it has:

1. **Confirmed actual arrival**, from any of three places: `actual_arrival_date` in the applicant profile (approved), the `confirmArrival` function (Google) or `node cli.js confirm-arrival <Country> <matter> YYYY-MM-DD` (Outlook), or an email saying the person has arrived.
2. **The planned flight** in the applicant profile's *Travel* section: `flight_number`, `flight_departure`, `flight_arrival_date`, `flight_arrival_airport` and `flight_booking_ref`. Only approved values are used.
3. **An arrival date read from a visa email.** This is flagged as unconfirmed.
4. **Otherwise, the planned start date.**

Every post-arrival item says in the digest and the calendar what its date counts from. For example: "counts from the planned arrival 2027-06-03 (flight LX17), not yet confirmed". **If the flight changes**, update the profile. On the next run, every post-arrival deadline moves, the calendar events move with it, and the change is logged and passed to the update recipients as "Planned arrival changed". The day after the planned arrival, a CRITICAL item "Confirm the actual arrival date" appears and repeats daily until someone confirms the real date. A flight number or arrival date found in a visa email is only offered as a suggestion for the profile.

To mark something done, start its calendar event's title with **DONE**. The next run picks this up and drops the item from reminders. A later step also closes earlier ones on its own: once an approval arrives, "assemble documents" and "file with canton" count as done.

## Switzerland rule set (`Countries.gs`)

These steps come from the earlier research doc (SEM, the Swiss Embassy USA, the Canton of Zurich) and the post-approval steps you sent. Timings count backward from the first work day if one is set, or forward from whatever the emails show.

- **Before filing:** confirm the route and canton (16 weeks out), check the passport, assemble the employer file (complex, 14 weeks out), employer files with the canton (12 weeks out), and the U.S.–Swiss social security certificate (to verify).
- **Decision:** approval is expected 7 weeks after filing. If nothing has arrived by 8 weeks, the script reminds you to chase. When the approval email gives an **authorization expiry date**, that date caps the D visa deadlines.
- **Visa:** apply for the D visa within 5 days of approval, and no later than 21 days before the authorization expires. Claim it 7 business days later, and before the authorization expires. On the short-posting route, the C visa through VFS is due 21 days before travel, with the 7-day hard limit tracked too.
- **Arrival:** housing paperwork (complex), booking a registration appointment, and **registering within 14 days of arrival**. Bring your passport with the visa, a lease, residence certificate or sublet agreement, the final approval or visa authorization, and the assignment contract. After that come biometrics capture and receipt of the L permit card.
- **During the stay:** permit expiry, an extension filing 60 days before expiry, and the 24-month cap on L permits.
- **Email signals the script recognizes (EN/DE/FR):** filing receipt, approval, authorization expiry ("valid until", "expires today"), visa issued, arrival date, registration confirmed, biometrics appointment, permit card issued, permit expiry, rejection, requests for missing documents (dated from "by / bis / jusqu'au …", otherwise 14 days with a "check date" flag), requests to confirm status or send documents, and other appointments.
- **Route detection:** the script works out the route from the wording ("L permit", "Kurzaufenthaltsbewilligung", "D visa", "Schengen", …), so you do not have to set it.

## Adding a country

Copy `templateCountryRules_()` in `Countries.gs` and rename it, for example `germanyRules_`. Fill in the routes, steps, timings, difficulty levels and the email keywords in that country's languages. Register it in `vtCountryRules_()`, then add the country to `CONFIG.ENABLED_COUNTRIES`. You don't need to change any other file.

## Adding a country automatically, with counsel review

The tracker can gather a country's process itself, but a person always signs off before anything is used.

1. **Gather.** The tracker reads official sources only: the embassy or consulates, the national immigration authority, and the regional and labour authorities. It writes a draft process with a source link for every step. There are two ways to run it:
   - **Automated:** `cd research && npm install && node research-country.mjs "Germany" --scenario "U.S. employee seconded for 12 months"`. This needs a Claude API sign-in (`ant auth login`) or an `ANTHROPIC_API_KEY`, and each run uses API credit.
   - **In a Claude chat (no API key):** use the `research-visa-country` skill. Claude does the research, and `node research/import-rules.mjs` turns it into the same draft.
2. **Counsel review.** Each country gets three files:
   - `rules/<country>.summary.html`: a clean one-page summary of the steps, timing, effort, forms, sources and open questions. You send this to immigration counsel. It prints or saves to PDF.
   - `rules/<country>.steps.csv`: one row per step, opened in Excel or Google Sheets. Counsel can change a step's wording, timing or difficulty. They can set *include* to "no" to drop a step, add rows for missing steps, and leave notes in *counsel_comment*.
   - `rules/<country>.gathered.json`: the raw version from online. It is kept for the record and never used for deadlines.
3. **Approve.** Run `node research/approve-rules.mjs "Germany" --by "Jane Smith, counsel" --edits rules/germany.steps.csv`. This applies the edits and checks everything again. If anything is broken it refuses. It records who approved the process and when, and adds the edits to a change list and `rules/<country>.approvals.log`. The summary page is then reissued marked **APPROVED**, with the changes listed.
4. **Only the approved version is used.** Until approval, a country runs in preview only: no calendar entries, no reminders, no form packets. Once approved, the reviewed version replaces any built-in one. This includes Switzerland: its review packet is already in `rules/` (`switzerland.summary.html` and `switzerland.steps.csv`), so Switzerland stays preview-only in the Outlook version until it is approved. For Google, paste `rules/Country_<Name>.gs` into the Apps Script project after approval.

## Applicant profile, form filling and update recipients

**Where applicant data comes from.** Each applicant has one profile, with one row per field and an *approved* column. A person fills it in once, when a real matter starts. In the Google version, run `createApplicantProfile('Name')`. It creates a private Google Sheet in your Google Drive. In the Outlook version, run `node cli.js profile-template "Name.csv"` and keep the file in the tracker's OneDrive. The fields cover the person, passport, contact details, family, prior stays, the assignment, pay and the employer, taken from the Swiss research forms.

**Facts read from the visa emails are only suggestions.** The case reference, route and dates found in emails are offered as suggestions. They are used only after someone copies them into the profile and approves them. Nothing is ever guessed.

**Filling forms.** Building a packet produces a file for one form:
- Google: `buildFormPacket(country, matter, profile, formId)`, which writes a new "Packet" tab in the profile.
- Outlook: `node cli.js packet <Country> <matter> <profile.csv> [formId]`.

The packet lists the form's URL and the approved value for each field. It also lists every field that is still missing or unapproved. The `fill-visa-forms` skill then has Claude in Chrome open the form in a new tab and fill only approved values, using the pdf skill instead for fillable PDFs. It stops on the last page. **It never submits, pays, signs, ticks declarations, creates accounts or types passwords.** It reports what it left blank. You review the form and submit it yourself. The Swiss forms are listed in the rule set:
- the Zurich entry-permit form and the Letter of Assignment (PDF)
- the Zurich online filing (portal)
- the SEM D visa form (PDF)
- the C visa / VFS route (online)

**Update recipients.** The profile has a *Forward updates to* section with up to 3 recipients. The **email address** is the key field, and name and role are optional. Each recipient can be set to get all updates, or only deadlines, status news or authority requests. A recipient receives mail only when their address row is approved and `SEND_RECIPIENT_UPDATES` is turned on. It is off by default, and in preview mode the update is only logged. To turn it on, link the matter to its profile:
- Google: `linkProfile(country, matter, 'Name')`
- Outlook: `node cli.js link <Country> <matter> "Name.csv"`

Updates go out with the daily digest. The subject is "Immigration update: …", which never includes the word "visa".

## Tests

To run the tests, use `node tests/run-tests.js` (29 checks, including generated rule sets, packets, update recipients, escalating and critical reminders, and flight-driven arrival deadlines) and `node tests/research-test.mjs` (the counsel review: validation, edits, approval, and that the approved version drives the plan). The first has 19 core checks covering date reading in 4 languages, the subject lock, the Swiss classifier on sample emails (including the one you shared), backward and forward planning, the cap from the authorization expiry, and reminder lead times. Then run `node tests/mock-google-test.js`, which runs the full flow against fake Gmail and Calendar. It checks that dry run writes nothing, that a non-visa email's body is never fetched, that the calendar sync creates no duplicates, and that the reminder email goes to your own address without "visa" in the subject. Run it with `VT_SINGLE_FILE=dist/VisaTracker.gs` to test the single paste-in file.

## Limits to know

- **Dates read from email are automated.** Each one is tagged "(from email)" and links to the email. Placeholder dates say "check date". Verify them before relying on them.
- **Gmail matches whole words.** A subject with "Visa" or "visa" matches, but "Visas" or "Visum" alone does not. This errs on the side of reading less.
- **The Swiss rules carry over open points from the research.** They are the canton (Zurich is used as the model), the social security certificate, the biometrics card, and the 2027 quotas. Treat them as a planning aid, not legal advice.

## Outlook version (Microsoft 365 firm account)

> The Outlook version still uses a separate shared mailbox. If you want it to run in your own Outlook mailbox instead, like the Gmail version now does, that is a small change. Ask for it.

The `outlook/` folder is the same tracker for Microsoft 365. It loads the same core files from `src/`, so the country rules, date reading, planning and reminder logic are shared, not copied. Only the mail, calendar and email parts are Microsoft-specific (`outlook/lib/tracker.js`, which uses Microsoft Graph). It is plain Node.js with no third-party packages, except Microsoft's own `@azure/functions` for hosting.

### The same four locks, Microsoft-style

1. **A separate mailbox.** An Outlook rule forwards only "Visa" subject emails to a dedicated **shared mailbox**. Shared mailboxes need no license.
2. **The app can reach that mailbox only.** IT grants the app its permissions through Exchange *RBAC for Applications*, scoped to the one shared mailbox, and grants no tenant-wide consent. Every time it starts, the tracker tries to open your main inbox. **If that works, it refuses to run.** So a misconfigured permission stops the tool instead of exposing your mailbox.
3. **The search always includes `subject:visa`.** It lists only subject, sender and date, never bodies.
4. **The subject is checked before the body is opened.** The tracker also skips anything sent from the tracker mailbox itself.

The digest's subject is "Immigration deadlines: …". It deliberately has no "visa", so it can never loop back into the tracker. It is not saved to Sent Items.

### Setup

**Step 1. Create the shared mailbox (IT or a Microsoft 365 admin, by hand).** Go to the Microsoft 365 admin center → *Teams & groups → Shared mailboxes → Add a shared mailbox*. Name it "Visa Tracker", for example `visa-tracker@yourfirm.com`. No one needs to be added as a member.

**Step 2. Forward "Visa" emails to it.**
- **For you:** in Outlook (web: *Settings → Mail → Rules → Add new rule*), set *Subject includes* `Visa` → *Forward to* `visa-tracker@yourfirm.com`. Your copy stays in your inbox. In classic Outlook, use *Rules → Manage Rules & Alerts → New Rule*.
- **For several people:** an admin can create one Exchange mail flow rule instead: *Exchange admin center → Mail flow → Rules*, "subject includes Visa" → "Bcc the message to" the shared mailbox.
- Both mailboxes are in the firm, so Microsoft's block on automatic external forwarding does not apply.

**Step 3. Register the app and lock it to the one mailbox (IT, about 15 minutes).**
1. In *Microsoft Entra admin center → App registrations → New registration*, create "Visa Tracker" for a single tenant. Under *Certificates & secrets*, add a client secret (or a certificate, if IT prefers).
2. **Do not** add or admin-consent `Mail.Read`, `Calendars.ReadWrite` or `Mail.Send` under *API permissions*. A tenant-wide grant would reach every mailbox.
3. In Exchange Online PowerShell (`Connect-ExchangeOnline`), use the Application ID and Object ID shown under *Enterprise applications*:

```powershell
New-ServicePrincipal -AppId <Application ID> -ObjectId <Enterprise app Object ID> -DisplayName "Visa Tracker"
New-ManagementScope -Name "Visa Tracker mailbox" -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'visa-tracker@yourfirm.com'"
New-ManagementRoleAssignment -App <Application ID> -Role "Application Mail.Read"           -CustomResourceScope "Visa Tracker mailbox"
New-ManagementRoleAssignment -App <Application ID> -Role "Application Calendars.ReadWrite" -CustomResourceScope "Visa Tracker mailbox"
New-ManagementRoleAssignment -App <Application ID> -Role "Application Mail.Send"           -CustomResourceScope "Visa Tracker mailbox"
# Check: InScope should be True for the tracker mailbox and False for yours.
Test-ServicePrincipalAuthorization -Identity <Application ID> -Resource visa-tracker@yourfirm.com
Test-ServicePrincipalAuthorization -Identity <Application ID> -Resource you@yourfirm.com
```

Changes can take 30 minutes to 2 hours to apply. Microsoft documents this in [RBAC for Applications in Exchange Online](https://learn.microsoft.com/Exchange/permissions-exo/application-rbac), which replaces the older Application Access Policies.

**Step 4. Preview on any computer with Node 20 or later.**
1. Copy `outlook/.env.example`, fill in the IDs, the secret and both addresses, and export the values.
2. Run `node cli.js preview` from the `outlook` folder. It scans, checks the lock and prints the plan. It writes nothing to Outlook and sends nothing.

**Step 5. Go live.**
1. Set `DRY_RUN=false` and run `node cli.js run`. This creates the "Visa Tracker" calendar in the shared mailbox and places the dates.
2. Run `node cli.js share` to give your account edit access to that calendar. Then open it in Outlook (*Add calendar → From directory*) and set its default reminder.
3. Set `SEND_DIGEST=true`.

**Step 6. Schedule it.** Choose one option:
- **Azure Functions (recommended).** Create a Function App (Node 20, Consumption plan) and put the `.env` values into its *Environment variables*. Point `STATE_BLOB_SAS_URL` at a blob in a private storage container. Then run `npm run build && npm install` and `func azure functionapp publish <app-name>`. The hourly scan and the 7:00 digest are already defined in `src/functions/timers.js`. Set `WEBSITE_TIME_ZONE` so 7:00 means your local time.
- **A firm server.** Use Windows Task Scheduler or cron to run `node cli.js run` hourly and `node cli.js digest` daily. State is kept in `STATE_FILE`.

### Outlook differences

- **Outlook allows one reminder per event.** The tracker sets it to 7 days before for complex tasks, 3 for moderate and critical ones, and 1 for simple tasks and milestones. The daily digest carries the full escalating schedule.
- **Done marks work the same way.** To mark an item done, start the event title with **DONE**, or run `node cli.js done <country> <matter> <step>`.

### Outlook test

To run it, use `node outlook/tests/mock-graph-test.js`. It runs the full flow against a fake Graph service. It checks that only visa-subject bodies are fetched and that the tracker never reads its own mail. It checks that dry run writes nothing and that live sync creates no duplicates. It checks that the digest goes to the main account without "visa" in the subject, and that a short-notice deadline is announced. Finally, it checks that the tracker refuses to run when the app can open the main mailbox or is pointed at it.
