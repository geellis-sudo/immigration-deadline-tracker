/**
 * Visa Tracker: the applicant profile and form-fill packets.
 * Provider-neutral (used by Apps Script, the Outlook version and the tools).
 *
 * Personal data comes ONLY from the applicant profile, which a person fills in
 * once per applicant when a real matter starts. Facts the visa emails reveal
 * (case reference, route, dates) are offered as suggestions and used only
 * after a person copies them into the profile and marks them approved.
 * Nothing is ever guessed: a field without an approved value is reported as
 * missing and left blank on the form.
 */

/** Every field the known forms ask for. id, section, label. */
function vtApplicantFields_() {
  return [
    ['family_name', 'Person', 'Family name (as in passport)'],
    ['birth_name', 'Person', 'Name at birth, if different'],
    ['given_names', 'Person', 'Given names'],
    ['date_of_birth', 'Person', 'Date of birth (YYYY-MM-DD)'],
    ['place_of_birth', 'Person', 'Place of birth'],
    ['country_of_birth', 'Person', 'Country of birth'],
    ['sex', 'Person', 'Sex'],
    ['nationalities', 'Person', 'Nationality or nationalities'],
    ['marital_status', 'Person', 'Marital status'],
    ['father_name', 'Person', "Father's full name"],
    ['father_nationality', 'Person', "Father's nationality"],
    ['father_birthplace', 'Person', "Father's place of birth"],
    ['mother_name', 'Person', "Mother's full name (and maiden name)"],
    ['mother_nationality', 'Person', "Mother's nationality"],
    ['mother_birthplace', 'Person', "Mother's place of birth"],
    ['spouse_status_ch', 'Person', 'Is the spouse Swiss, EU/EFTA, or a Swiss C-permit holder? (Swiss forms)'],
    ['passport_type', 'Passport', 'Passport type (ordinary, diplomatic, ...)'],
    ['passport_number', 'Passport', 'Passport number'],
    ['passport_issue_date', 'Passport', 'Passport issue date'],
    ['passport_expiry_date', 'Passport', 'Passport expiry date'],
    ['passport_issuing_authority', 'Passport', 'Issuing authority / country'],
    ['home_address', 'Contact', 'Current home address'],
    ['phone', 'Contact', 'Phone'],
    ['email', 'Contact', 'Email'],
    ['currently_in_destination', 'Contact', 'Currently in the destination country? Since when, and address'],
    ['consulate', 'Contact', 'Embassy/consulate that will issue the visa'],
    ['family_accompanying', 'Family', 'Family members coming along: name, birth date, sex, nationality, relationship'],
    ['family_abroad', 'Family', 'Family members staying abroad: name, birth date, residence, nationality'],
    ['prior_stays', 'History', 'Prior stays in the destination country: place, dates, purpose'],
    ['current_occupation', 'Employment', 'Current occupation and job title'],
    ['employed_since', 'Employment', 'Employed by the home employer since (date)'],
    ['assignment_job_title', 'Assignment', 'Job title during the assignment'],
    ['assignment_tasks', 'Assignment', 'Exact tasks during the assignment'],
    ['worksite_address', 'Assignment', 'Work-site address in the destination country'],
    ['assignment_start', 'Assignment', 'Assignment start date'],
    ['assignment_end', 'Assignment', 'Assignment end date'],
    ['days_present', 'Assignment', 'Days / weeks / months present in the country'],
    ['intended_address', 'Assignment', 'Intended address in the destination country'],
    ['qualification_level', 'Assignment', 'Qualification level and diplomas'],
    ['base_salary', 'Pay', 'Home base salary (state currency)'],
    ['assignment_supplement', 'Pay', 'Assignment supplement'],
    ['other_allowances', 'Pay', 'Other allowances'],
    ['gross_pay_assignment', 'Pay', 'Gross pay during the assignment'],
    ['weekly_hours', 'Pay', 'Weekly working hours'],
    ['expense_arrangement', 'Pay', 'Who pays travel, board and lodging (or flat allowance)'],
    ['insurance', 'Pay', 'Health and accident insurance during the assignment'],
    ['costs_paid_by', 'Pay', 'Who pays travel and living costs (visa form)'],
    ['employer_name', 'Employer', 'Home employer legal name'],
    ['employer_address', 'Employer', 'Home employer full address'],
    ['host_name', 'Employer', 'Host / client company in the destination country'],
    ['host_address', 'Employer', 'Host / client company address'],
    ['contact_person', 'Employer', 'Responsible contact person (name, email, phone)'],
    ['collective_agreement', 'Employer', 'Collective labour agreement, if any'],
    ['billing_address', 'Employer', 'Billing address in the destination country (for fees)'],
    // Travel. Post-arrival deadlines (e.g. Swiss registration within 14 days)
    // count from the arrival date, so the flight drives them. Update these if
    // the flight changes; fill actual_arrival_date once the person has landed.
    ['flight_number', 'Travel', 'Flight number, e.g. LX17'],
    ['flight_departure', 'Travel', 'Departure date and time (YYYY-MM-DD HH:MM)'],
    ['flight_arrival_date', 'Travel', 'Planned arrival date in the destination country (YYYY-MM-DD)'],
    ['flight_arrival_airport', 'Travel', 'Arrival airport'],
    ['flight_booking_ref', 'Travel', 'Booking reference'],
    ['actual_arrival_date', 'Travel', 'ACTUAL arrival date (fill in after landing; confirms the post-arrival deadlines)'],
    ['case_reference', 'Matter', 'Authority case / file reference'],
    ['route', 'Matter', 'Permit route'],
    ['photo_file', 'Files', 'Passport photo file (link)'],
    ['cv_file', 'Files', 'CV file (link)'],
    ['diploma_files', 'Files', 'Diplomas and translations (links)'],
    ['passport_copy_file', 'Files', 'Passport copy (link)'],
    ['lease_file', 'Files', 'Lease / residence certificate / sublet agreement (link)'],
    ['assignment_contract_file', 'Files', 'Assignment contract or Letter of Assignment (link)'],
    // People who get updates on this matter (usually someone at the employer).
    ['contact_1_email', 'Forward updates to', 'Recipient 1: email address (this is what matters)'],
    ['contact_1_name', 'Forward updates to', 'Recipient 1: name (optional)'],
    ['contact_1_role', 'Forward updates to', 'Recipient 1: role, e.g. HR or mobility (optional)'],
    ['contact_1_updates', 'Forward updates to', 'Recipient 1: which updates (all, deadlines, status, requests; blank = all)'],
    ['contact_2_email', 'Forward updates to', 'Recipient 2: email address (this is what matters)'],
    ['contact_2_name', 'Forward updates to', 'Recipient 2: name (optional)'],
    ['contact_2_role', 'Forward updates to', 'Recipient 2: role, e.g. HR or mobility (optional)'],
    ['contact_2_updates', 'Forward updates to', 'Recipient 2: which updates (all, deadlines, status, requests; blank = all)'],
    ['contact_3_email', 'Forward updates to', 'Recipient 3: email address (this is what matters)'],
    ['contact_3_name', 'Forward updates to', 'Recipient 3: name (optional)'],
    ['contact_3_role', 'Forward updates to', 'Recipient 3: role, e.g. HR or mobility (optional)'],
    ['contact_3_updates', 'Forward updates to', 'Recipient 3: which updates (all, deadlines, status, requests; blank = all)']
  ].map(function (r) { return { id: r[0], section: r[1], label: r[2] }; });
}

/* ---------------- People who get updates -------------------------------- */

/** Approved contacts from a profile. A contact counts only when its email
 *  row is approved; kinds default to "all". */
function vtContactsFromProfile_(profile) {
  var out = [];
  for (var i = 1; i <= 3; i++) {
    var e = profile['contact_' + i + '_email'];
    if (!e || !String(e.value || '').trim() || !/^(y|yes|true|x|✓|approved)$/i.test(String(e.approved || '').trim())) continue;
    var email = String(e.value).trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) continue;
    var v = function (k) { var x = profile['contact_' + i + '_' + k]; return x ? String(x.value || '').trim() : ''; };
    var kinds = v('updates').toLowerCase().split(/[\s,;\/]+/).filter(function (k) {
      return ['all', 'deadlines', 'status', 'requests'].indexOf(k) !== -1;
    });
    out.push({ name: v('name'), role: v('role'), email: email, kinds: kinds.length ? kinds : ['all'] });
  }
  return out;
}

/** Signals that count as "requests" (something the authority asks for). */
var VT_REQUEST_STEPS = ['doc_request', 'status_request', 'rejection'];

/** Records what a new email changed, for contact updates. Called by scans. */
function vtRecordNews_(matter, findings, msg) {
  if (!matter.news) matter.news = [];
  findings.forEach(function (f) {
    matter.news.push({ at: msg.dateIso, step: f.step, date: f.date, kind: VT_REQUEST_STEPS.indexOf(f.step) !== -1 ? 'requests' : 'status',
                       title: f.title || f.step, snippet: f.snippet, defaulted: !!f.defaulted });
  });
  if (matter.news.length > 50) matter.news = matter.news.slice(-50);
}

/** The update one contact receives today, or null when there is nothing. */
function vtContactUpdate_(rules, matter, plan, todayIso, contact) {
  var want = function (k) { return contact.kinds.indexOf('all') !== -1 || contact.kinds.indexOf(k) !== -1; };
  var titles = {};
  rules.steps.forEach(function (s) { titles[s.id] = s.title; });
  var parts = [];
  if (want('status') || want('requests')) {
    var news = (matter.news || []).filter(function (n) { return want(n.kind); });
    if (news.length) {
      parts.push('New from the authorities:');
      news.forEach(function (n) {
        parts.push('- ' + (titles[n.step] || n.title) + ': ' + n.date + (n.defaulted ? ' (date not stated; placeholder)' : '') +
                   ' (email of ' + n.at + ')' + (n.snippet ? '\n    "' + n.snippet + '"' : ''));
      });
    }
  }
  if (want('deadlines')) {
    var lines = vtDigestLines_(rules, matter, plan, todayIso, false).map(function (l) { return l.split('\n')[0]; });
    if (lines.length) { if (parts.length) parts.push(''); parts.push('Upcoming deadlines:'); parts = parts.concat(lines); }
  }
  if (!parts.length) return null;
  var hello = contact.name ? 'Hello ' + contact.name.split(' ')[0] + ',' : 'Hello,';
  return {
    to: contact.email,
    subject: 'Immigration update: ' + rules.country + (matter.key !== 'unassigned' ? ' ' + matter.key : '') + ' (' + todayIso + ')',
    body: hello + '\n\nHere is the latest on the ' + rules.country + ' immigration matter' +
          (matter.key !== 'unassigned' ? ' (ref. ' + matter.key + ')' : '') + '.\n\n' + parts.join('\n') +
          '\n\nDates read from authority emails are automated; please check them against the originals.'
  };
}

/** Default field lists per form kind when a rule set doesn't list them. */
var VT_FORM_DEFAULT_FIELDS = {
  employer: ['family_name', 'given_names', 'date_of_birth', 'nationalities', 'passport_number', 'employer_name',
             'employer_address', 'host_name', 'host_address', 'assignment_job_title', 'assignment_tasks',
             'worksite_address', 'assignment_start', 'assignment_end', 'gross_pay_assignment', 'contact_person'],
  employee: ['family_name', 'birth_name', 'given_names', 'date_of_birth', 'place_of_birth', 'country_of_birth', 'sex',
             'nationalities', 'marital_status', 'passport_type', 'passport_number', 'passport_issue_date',
             'passport_expiry_date', 'passport_issuing_authority', 'home_address', 'phone', 'email',
             'current_occupation', 'employer_name', 'employer_address', 'assignment_start', 'assignment_end',
             'intended_address', 'costs_paid_by']
};

/**
 * Builds the packet Claude in Chrome (or a person) fills a form from.
 *   profile   { field_id: {value, approved} }   from the applicant profile
 *   matter    the tracker's matter, for suggestions only (may be null)
 * Returns { forms: [...], missing: [...], suggestions: [...] }.
 */
function vtFormPacket_(rules, route, profile, matter, onlyFormId) {
  var labels = {};
  vtApplicantFields_().forEach(function (f) { labels[f.id] = f.label; });
  var approved = function (id) { return vtProfileApproved_(profile, id); };
  var forms = vtFormsFor_(rules, route).filter(function (f) { return !onlyFormId || f.id === onlyFormId; });
  var missingAll = {};
  var packetForms = forms.map(function (f) {
    var ids = f.fields || VT_FORM_DEFAULT_FIELDS[f.filledBy] || VT_FORM_DEFAULT_FIELDS.employee;
    var fields = ids.map(function (id) {
      var ok = approved(id);
      if (!ok) missingAll[id] = true;
      return { id: id, label: labels[id] || id, value: ok ? String(profile[id].value) : null,
               status: ok ? 'approved' : (profile[id] && profile[id].value ? 'not approved' : 'missing') };
    });
    return { id: f.id, name: f.name, kind: f.kind, url: f.url, step: f.step || '', filledBy: f.filledBy || '',
             note: f.note || '', fields: fields };
  });

  // Facts from the visa emails, offered for approval, never used directly.
  var suggestions = [];
  if (matter) {
    var add = function (id, value, why) {
      if (!value) return;
      var cur = profile[id] && String(profile[id].value || '').trim();
      if (cur === String(value)) return;
      suggestions.push({ id: id, label: labels[id] || id, value: String(value), source: why });
    };
    add('case_reference', matter.key && matter.key !== 'unassigned' ? matter.key : null, 'reference number in the authority emails');
    add('route', matter.route, 'wording of the visa emails');
    add('assignment_start', matter.targetStart || (matter.actuals.arrival && matter.actuals.arrival.date), 'arrival / start date in the emails');
    var arrEmail = matter.actuals.arrival && matter.actuals.arrival.kind !== 'actual' && !matter.actuals.arrival.source ? matter.actuals.arrival.date : null;
    add('flight_arrival_date', arrEmail, 'arrival date in a visa email');
    add('flight_number', matter.flightHint && matter.flightHint.number, 'flight number in a visa email');
    add('assignment_end', matter.targetEnd || (matter.actuals.permit_expiry && matter.actuals.permit_expiry.date), 'permit end date in the emails');
  }
  return {
    country: rules.country, route: route || null, generated: new Date().toISOString(),
    rules: 'Fill only approved values. Leave missing fields blank. Never submit, pay, sign or attest.',
    forms: packetForms,
    missing: Object.keys(missingAll).map(function (id) { return { id: id, label: labels[id] || id }; }),
    suggestions: suggestions
  };
}

/** Parses the profile from rows [[field_id, section, label, value, approved, note], ...]. */
function vtProfileFromRows_(rows) {
  var out = {};
  rows.forEach(function (r) {
    if (!r || !r[0] || r[0] === 'field_id') return;
    out[String(r[0]).trim()] = { value: r[3] === undefined ? '' : r[3], approved: r[4] === undefined ? '' : r[4] };
  });
  return out;
}

/** Header + one row per field, for a new profile sheet or CSV. */
function vtProfileTemplateRows_() {
  var rows = [['field_id', 'section', 'label', 'value', 'approved (yes)', 'note']];
  vtApplicantFields_().forEach(function (f) { rows.push([f.id, f.section, f.label, '', '', '']); });
  return rows;
}


/** True when a profile field has a value and is marked approved. */
function vtProfileApproved_(profile, id) {
  var p = profile && profile[id];
  return !!p && String(p.value === undefined || p.value === null ? '' : p.value).trim() !== '' &&
         /^(y|yes|true|x|✓|approved)$/i.test(String(p.approved || '').trim());
}

/** A profile date (Sheets Date, or text such as 2027-03-01 or 1.3.2027) as YYYY-MM-DD. */
function vtProfileDate_(v) {
  if (v && typeof v.getFullYear === 'function') {
    return v.getFullYear() + '-' + ('0' + (v.getMonth() + 1)).slice(-2) + '-' + ('0' + v.getDate()).slice(-2);
  }
  var t = String(v || '').trim();
  var m = t.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
  var found = vtExtractDates_(t);
  return found.length ? found[0].iso : null;
}

/**
 * Copies the approved travel fields of the linked applicant profile onto the
 * matter, so the planner can count post-arrival deadlines from the flight.
 * Records a news line when the arrival moves (or is confirmed), which the
 * recipient updates pass on. Returns the list of change descriptions.
 */
function vtApplyTravel_(matter, profile, todayIso) {
  var changes = [];
  if (!profile) return changes;
  var val = function (id) { return vtProfileApproved_(profile, id) ? profile[id].value : null; };
  var news = function (title, date, snippet) {
    if (!matter.news) matter.news = [];
    matter.news.push({ at: todayIso, step: 'arrival', date: date, kind: 'status', title: title, snippet: snippet || '', defaulted: false });
    changes.push(title + ': ' + date + (snippet ? ' (' + snippet + ')' : ''));
  };

  var actual = val('actual_arrival_date') ? vtProfileDate_(val('actual_arrival_date')) : null;
  var cur = matter.actuals.arrival;
  if (actual && !(cur && cur.kind === 'actual' && cur.date === actual)) {
    matter.actuals.arrival = { date: actual, kind: 'actual', source: 'profile', snippet: 'Actual arrival confirmed in the applicant profile' };
    news('Arrival confirmed', actual, 'post-arrival deadlines now count from this date');
  }

  var planned = val('flight_arrival_date') ? vtProfileDate_(val('flight_arrival_date')) : null;
  if (planned) {
    var f = { arrival: planned, number: String(val('flight_number') || '').trim(),
              departure: String(val('flight_departure') || '').trim(),
              airport: String(val('flight_arrival_airport') || '').trim(),
              booking: String(val('flight_booking_ref') || '').trim() };
    var old = matter.flight;
    if (old && old.arrival && old.arrival !== planned) {
      if (!matter.flightHistory) matter.flightHistory = [];
      matter.flightHistory.push({ changedOn: todayIso, from: old.arrival, to: planned, number: f.number });
      if (!(matter.actuals.arrival && matter.actuals.arrival.kind === 'actual')) {
        news('Planned arrival changed', planned, 'was ' + old.arrival + '; post-arrival deadlines recalculated');
      }
    } else if (!old || !old.arrival) {
      changes.push('Flight on file: arrival ' + planned + (f.number ? ' (' + f.number + ')' : ''));
    }
    matter.flight = f;
  }
  return changes;
}

/** Confirms the actual arrival date by hand (e.g. the person emailed "landed"). */
function vtConfirmArrival_(matter, iso, todayIso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) throw new Error('Give the arrival date as YYYY-MM-DD.');
  matter.actuals.arrival = { date: iso, kind: 'actual', source: 'manual', snippet: 'Actual arrival confirmed by hand' };
  matter.done.confirm_arrival = true;
  if (!matter.news) matter.news = [];
  matter.news.push({ at: todayIso, step: 'arrival', date: iso, kind: 'status', title: 'Arrival confirmed',
                     snippet: 'post-arrival deadlines now count from this date', defaulted: false });
}

/** Remembers a flight number seen in a visa email (offered as a suggestion only). */
function vtNoteFlight_(matter, res, msg) {
  if (!res.flight) return 0;
  if (matter.flightHint && matter.flightHint.number === res.flight) return 0;
  matter.flightHint = { number: res.flight, messageId: msg.id, threadUrl: msg.threadUrl || '' };
  return 1;
}
