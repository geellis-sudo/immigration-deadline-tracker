# Immigration deadline tracker: standalone (hosted) version

People sign up with their personal email, pick the visa country, enter the applicant and flight, and let their mailbox forward emails with "Visa" in the subject to a private tracker address. The tracker builds the timeline from the researched country process and sends escalating reminders, calendar entries and updates. It needs no install, no IT and no access to anyone's firm systems.

It reuses the shared core in `../src`: country rules, date reading, planning, escalation, critical post-arrival steps, and flight and arrival handling.

## What a user does

1. Open the site and read the notice (the steps are AI-gathered from public sources, not reviewed by an attorney, not legal advice). They tick the box and click **I agree**, then confirm **Yes, I understand**. Both times are stored with the account. Then they enter their email and click the sign-in link they receive. There is no password.
2. Pick the visa country. The summary of that country's steps appears on the page and is emailed to them straight away (subject "Your immigration steps summary for <country>", with a formatted HTML body, the summary attached as a PDF, and a note that it is AI-generated, not reviewed by an attorney and not legal advice). If email was off when the country was chosen, the summary goes out the next time the page loads or the daily job runs; the page also has an **Email me the summary again** button.
3. Click **Connect Gmail** or **Connect Outlook / Hotmail**. One permission screen follows, and the tracker creates the "forward Visa emails" rule itself.
   - **Outlook.com / Microsoft 365:** that is all. The permission is `MailboxSettings.ReadWrite`, which manages rules only and cannot read mail.
   - **Gmail:** Google does not let outside apps add a forwarding address, so the user pastes the tracker address once in Gmail's settings. The tracker confirms Google's verification email by itself and then creates the filter. The permission is `gmail.settings.basic`, which manages settings only and cannot read mail.
   - **Alternatives:** forward emails by hand, or ask senders to CC the address.
4. Click **Add to Google Calendar** or **Add to Outlook calendar** and say yes. The tracker creates its own calendar called "Immigration deadlines" and from then on adds, moves and removes the deadlines there by itself. There are no invites to accept.
   - **Google:** permission `calendar.app.created`, which only covers calendars the tracker created. It cannot see the person's other calendars or events.
   - **Outlook:** permission `Calendars.ReadWrite`. The tracker only writes to the calendar it created.
   - **Apple or anything else:** a private subscription link, under "Other calendars". Without a connected calendar, critical deadlines also arrive as email invites once reminders are on.
   - Disconnecting, or deleting the account, removes the tracker's calendar.
5. Enter their name, first work day, flight, and any emails that should get updates.
6. **Changing the steps.** Under "Your steps" the person can add, edit, remove or restore steps, each with a date or a rule such as "14 days after arrival", a difficulty and a critical flag. They can also forward their attorney's email (with "Visa" in the subject; PDF or text attachments included) to the tracker. The Claude API reads it and lists the changes it asks for, each with **Accept** or **Reject**. Accepted changes move the reminders and calendar entries, and every change goes in a change log. The email text is deleted once it has been read. This needs `ANTHROPIC_API_KEY`; without it, forwarded emails are only read for dates.
7. Click **Turn on reminders**. Until then nothing is emailed, and the page shows exactly what would be sent.

The **Practice run** page (`/sim.html`) plays a whole Swiss process in the user's own inbox:
- fictional "[SIMULATION] Visa …" emails arrive;
- replies stay inside the simulation;
- a fast-forward clock moves time on;
- the simulation has its own "Visa Tracker SIMULATION" calendar (connected the same way, or by link), removed when the simulation is deleted;
- one-click delete removes it.

## Safety

- **Only "Visa" emails are read.** Anything else is dropped unread. Simulation emails never feed a real timeline.
- **Only the user's own mail is accepted.** That means mail they sent or forwarded, mail addressed to them (auto-forward), or mail they were CC'd on. Mail to an unknown address is ignored.
- **Outgoing email is off for the whole site until `SEND_EMAIL=true`, and off for each user until they turn reminders on.** Outgoing subjects never contain "visa", so the tracker can't loop on its own mail.
- **No approval gate.** The researched steps drive the timeline and reminders as soon as the person has accepted the two-step notice at sign-up (AI-gathered, not reviewed by an attorney, not legal advice). The summary email only suggests they may share the steps with an immigration attorney.
- **Little data is kept.** Stored per account:
  - email address
  - country
  - name
  - dates and flight
  - update addresses
  - short email excerpts

  Whole emails, passport details and documents are not stored. Email tokens are used once, and Gmail's is revoked as soon as its filter exists. The calendar token is kept encrypted with `ENC_KEY` because the calendar has to keep updating; disconnecting revokes it. Users can delete their account and all its data from the page.

## Hosting (Netlify + Resend)

- **Netlify:** the web page, the API and the daily run (`netlify/functions`), with storage in Netlify Blobs.
- **Resend:** sending, and receiving at `track+<token>@<inbound domain>` through an `email.received` webhook to `/.netlify/functions/inbound`. The webhook only carries an id; the email is fetched back from Resend with `RESEND_API_KEY`. (Postmark still works instead: set `POSTMARK_TOKEN` and leave `RESEND_API_KEY` empty.)

Set these in Netlify → Project configuration → Environment variables. Use `.env.example` as the list.

| Variable | What |
|---|---|
| `BASE_URL` | The site address |
| `SEND_EMAIL` | `false` until you are ready |
| `RESEND_API_KEY`, `FROM_ADDRESS` | Resend API key and a sender on the verified domain (or `POSTMARK_TOKEN` for Postmark) |
| `INBOUND_DOMAIN`, `INBOUND_USER`, `INBOUND_SECRET` | Postmark inbound domain, the local part (`track`), and the webhook password |
| `ENC_KEY` | Random string |
| `ANTHROPIC_API_KEY` | Claude API key, for reading attorney emails for step changes (optional) |
| `GOOGLE_CLIENT_ID/SECRET` | Google Cloud OAuth client (scopes `gmail.settings.basic` and `calendar.app.created`; enable the Gmail API and Google Calendar API) |
| `MS_CLIENT_ID/SECRET` | Microsoft Entra app (personal and work accounts; `MailboxSettings.ReadWrite` and `Calendars.ReadWrite`) |

OAuth redirect URIs to register with Google and Microsoft:
- `<site>/api/connect/google/callback` and `<site>/api/connect/microsoft/callback` (email rule)
- `<site>/api/calendar/google/callback` and `<site>/api/calendar/microsoft/callback` (calendar)

Postmark inbound webhook URL: `https://inbound:<INBOUND_SECRET>@<site>/.netlify/functions/inbound`.

**Google's limits.** `gmail.settings.basic` is a restricted scope. Until Google verifies the app, at most 100 named test users can connect Gmail. Verification for public use includes an annual third-party security assessment. Outlook, manual forwarding, CC and the simulation are unaffected.

The calendar permission is not restricted, but for public use Google still reviews the app (a lighter check, no security assessment). While the Google project is in "Testing" status, Google expires its tokens after 7 days, so the calendar would need reconnecting weekly; set the project to "In production" (unverified apps show a warning screen, up to 100 users) to avoid that.

## Tests

`npm test` builds the core bundle and runs the tests with an in-memory store and fake email, Google and Microsoft services:
- `tests/standalone-test.js`
- `tests/calendar-test.js` (steps summary, Google and Outlook calendars)
- `tests/steps-test.js` (editing steps, attorney email suggestions)
- `tests/sim-test.js`
