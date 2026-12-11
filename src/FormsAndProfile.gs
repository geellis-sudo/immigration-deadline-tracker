/**
 * Visa Tracker (Google): applicant profiles and form-fill packets.
 *
 * A profile is a Google Sheet in the tracker account's Drive, one per
 * applicant, with a row per field: value + "approved (yes)". Fill it in only
 * when a real matter starts. A packet is written as a new tab in that sheet;
 * Claude in Chrome reads it to fill online forms (never submitting).
 */

function exampleCreateProfile() { createApplicantProfile('Applicant 1'); }
function exampleBuildPacket() { buildFormPacket('Switzerland', 'unassigned', 'Applicant 1', 'sem_d_visa'); }

/** The profile sheet for a name. Stored as a spreadsheet id (own file, tab
 *  "Profile") or as {ss, sheet} (a tab in the Visa Tracker spreadsheet). */
function vtProfileSheet_(name) {
  var raw = vtProps_().getProperty('vt:profile:' + name);
  if (!raw) return null;
  if (raw.charAt(0) === '{') { var r = JSON.parse(raw); return SpreadsheetApp.openById(r.ss).getSheetByName(r.sheet); }
  return SpreadsheetApp.openById(raw).getSheetByName('Profile');
}

/** Creates the profile as a tab in the given spreadsheet (sidebar version). */
function vtCreateProfileTab_(ss, name) {
  var tabName = ('Applicant: ' + name).slice(0, 90);
  var sh = ss.getSheetByName(tabName);
  if (!sh) {
    sh = ss.insertSheet(tabName);
    var rows = vtProfileTemplateRows_();
    sh.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, rows[0].length).setFontWeight('bold');
    sh.autoResizeColumns(1, 3);
    sh.setColumnWidth(4, 320);
  }
  vtProps_().setProperty('vt:profile:' + name, JSON.stringify({ ss: ss.getId(), sheet: tabName }));
  return sh;
}

/** Writes values into a profile sheet and marks them approved. */
function vtSetProfileValues_(sh, values) {
  var data = sh.getDataRange().getValues();
  Object.keys(values).forEach(function (id) {
    for (var i = 1; i < data.length; i++) {
      if (data[i][0] === id) {
        var v = values[id] === null || values[id] === undefined ? '' : String(values[id]);
        sh.getRange(i + 1, 4, 1, 2).setValues([[v, v ? 'yes' : '']]);
        return;
      }
    }
  });
}

function createApplicantProfile(name) {
  var key = 'vt:profile:' + name;
  if (vtProps_().getProperty(key)) throw new Error('Profile "' + name + '" already exists.');
  var ss = SpreadsheetApp.create('Visa Tracker: applicant profile: ' + name);
  var sh = ss.getSheets()[0].setName('Profile');
  var rows = vtProfileTemplateRows_();
  sh.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, rows[0].length).setFontWeight('bold');
  sh.autoResizeColumns(1, 3);
  sh.setColumnWidth(4, 320);
  vtProps_().setProperty(key, ss.getId());
  console.log('Created ' + ss.getUrl() + '\nFill in "value" and put "yes" in "approved" for each confirmed field.');
  return ss.getUrl();
}

/** Builds a packet for one form (or all forms when formId is omitted). */
function buildFormPacket(country, matterKey, profileName, formId) {
  var rules = vtCountryRules_(country);
  if (!vtRulesApproved_(rules)) throw new Error(country + ' rules are a DRAFT; approve them before filling forms.');
  var sh = vtProfileSheet_(profileName);
  if (!sh) throw new Error('No profile "' + profileName + '". Run createApplicantProfile first.');
  var ss = sh.getParent();
  var profile = vtProfileFromRows_(sh.getDataRange().getValues());
  var matter = vtLoadMatter_(country, matterKey);
  var route = (profile.route && profile.route.value) || (matter && matter.route) || null;
  var packet = vtFormPacket_(rules, route, profile, matter, formId);

  var tab = ss.insertSheet('Packet ' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HHmm'));
  var out = [['VISA TRACKER FORM PACKET', JSON.stringify(packet)], ['', ''],
             ['Form', 'Field', 'Value to enter', 'Status']];
  packet.forms.forEach(function (f) {
    out.push([f.name + ' (' + f.kind + ')', f.url, '', '']);
    f.fields.forEach(function (x) { out.push(['', x.label, x.value || '', x.status]); });
  });
  if (packet.suggestions.length) {
    out.push(['', '', '', '']);
    out.push(['Suggested from visa emails (copy into Profile and approve to use)', '', '', '']);
    packet.suggestions.forEach(function (x) { out.push(['', x.label, x.value, x.source]); });
  }
  out = out.map(function (r) { while (r.length < 4) r.push(''); return r.slice(0, 4); });
  out[0] = ['VISA TRACKER FORM PACKET', JSON.stringify(packet), '', ''];
  tab.getRange(1, 1, out.length, 4).setValues(out);
  console.log('Packet written to tab "' + tab.getName() + '" in ' + ss.getUrl());
  console.log(packet.missing.length ? 'Still missing or unapproved (' + packet.missing.length + '): ' +
              packet.missing.map(function (m) { return m.label; }).join('; ') : 'All fields approved.');
  return ss.getUrl();
}
