// Offline tests for the provider-neutral core. Run: node tests/run-tests.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const src = path.join(__dirname, '..', 'src');
const ctx = vm.createContext({ console });
['Config.gs', 'Difficulty.gs', 'Dates.gs', 'Countries.gs', 'Planner.gs', 'Classifier.gs', 'Reminders.gs', 'ApplicantProfile.gs']
  .forEach(f => vm.runInContext(fs.readFileSync(path.join(src, f), 'utf8'), ctx, { filename: f }));
const run = (code) => vm.runInContext(code, ctx);

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('ok   ' + name); }
  catch (e) { fail++; console.log('FAIL ' + name + '\n     ' + e.message); }
}
const dates = (s) => JSON.parse(JSON.stringify(run(`vtExtractDates_(${JSON.stringify(s)})`))).map(d => d.iso);

// ---------------- Dates
t('ISO, Swiss dotted, US slash', () => {
  assert.deepStrictEqual(dates('on 2027-03-12, 15.04.2027 and 05/06/2027 or 25/06/2027'),
    ['2027-03-12', '2027-04-15', '2027-05-06', '2027-06-25']);
});
t('Month names EN/DE/FR/IT', () => {
  assert.deepStrictEqual(dates('12 March 2027; 3. März 2027; 1er août 2027; 7 giugno 2027; March 9, 2027'),
    ['2027-03-12', '2027-03-03', '2027-08-01', '2027-06-07', '2027-03-09']);
});
t('Invalid dates rejected', () => { assert.deepStrictEqual(dates('31.02.2027 and 32.01.2027'), []); });
t('Business days skip weekends', () => {
  assert.strictEqual(run(`vtAddBusinessDays_('2027-03-05', 5)`), '2027-03-12'); // Fri + 5 bd = next Fri
});

// ---------------- Subject lock
t('Subject without "visa" is refused before anything else', () => {
  const r = run(`vtClassify_(switzerlandRules_(), {id:'x', subject:'Your Zurich apartment', body:'Ihr Gesuch wurde bewilligt. Switzerland', dateIso:'2027-03-01'})`);
  assert.strictEqual(r.relevant, false); assert.strictEqual(r.findings.length, 0);
});
t('vtSubjectAllowed_ cases', () => {
  assert.strictEqual(run(`vtSubjectAllowed_('RE: D Visa – Alex')`), true);
  assert.strictEqual(run(`vtSubjectAllowed_('VISA appointment')`), true);
  assert.strictEqual(run(`vtSubjectAllowed_('Permit update')`), false);
  assert.strictEqual(run(`vtSubjectAllowed_(undefined)`), false);
});
t('Non-Swiss visa email ignored by Switzerland rules', () => {
  const r = run(`vtClassify_(switzerlandRules_(), {id:'x', subject:'Visa card statement', body:'Your Visa card payment is due by 15.03.2027', dateIso:'2027-03-01'})`);
  assert.strictEqual(r.relevant, false);
});

// ---------------- Classifier on realistic emails
const approvalEmail = {
  id: 'm1', subject: 'Visa authorization – Zurich – Ref. ZH-2027-4471', dateIso: '2027-03-02', threadUrl: 'T1',
  body: 'Dear Sir or Madam,\nThe application has been approved by the Canton of Zurich and the SEM. ' +
        'The final approval / visa application authorization is valid until 30.05.2027. ' +
        'The employee should claim the D visa at the Swiss Embassy before that date.'
};
t('Approval email: approval actual, authorization expiry, reference', () => {
  const r = JSON.parse(JSON.stringify(run(`vtClassify_(switzerlandRules_(), ${JSON.stringify(approvalEmail)})`)));
  assert.strictEqual(r.ref, 'ZH-2027-4471');
  const by = Object.fromEntries(r.findings.map(f => [f.step, f]));
  assert.strictEqual(by.approval.date, '2027-03-02');
  assert.strictEqual(by.authorization_expiry.date, '2027-05-30');
});
t('"expires today" resolves to the email date', () => {
  const r = JSON.parse(JSON.stringify(run(`vtClassify_(switzerlandRules_(), {id:'m', subject:'Visa status', dateIso:'2027-04-10',
    body:'his final approval / visa application authorization expires today. Zurich registration pending.'})`)));
  const f = r.findings.find(f => f.step === 'authorization_expiry');
  assert.ok(f, 'expiry found'); assert.strictEqual(f.date, '2027-04-10');
  assert.ok(r.findings.find(f => f.step === 'status_request') === undefined);
});
t('French document request with deadline', () => {
  const r = JSON.parse(JSON.stringify(run(`vtClassify_(switzerlandRules_(), {id:'m2', subject:'Demande de visa - pièces manquantes', dateIso:'2027-02-01',
    body:'Canton de Genève. Merci de compléter votre dossier: documents manquants à fournir jusqu\\'au 15 février 2027.'})`)));
  const f = r.findings.find(f => f.step === 'doc_request');
  assert.strictEqual(f.date, '2027-02-15'); assert.strictEqual(f.defaulted, false);
});
t('Document request without a date gets a flagged placeholder', () => {
  const r = JSON.parse(JSON.stringify(run(`vtClassify_(switzerlandRules_(), {id:'m3', subject:'Visa application Zurich', dateIso:'2027-02-01',
    body:'Please note there are missing documents in the file.'})`)));
  const f = r.findings.find(f => f.step === 'doc_request');
  assert.strictEqual(f.date, '2027-02-15'); assert.strictEqual(f.defaulted, true);
});
t('Biometrics appointment date (German)', () => {
  const r = JSON.parse(JSON.stringify(run(`vtClassify_(switzerlandRules_(), {id:'m4', subject:'Visa / Aufenthaltsbewilligung', dateIso:'2027-06-03',
    body:'Migrationsamt Kanton Zürich: Termin für die Erfassung der biometrischen Daten am 21.06.2027 um 09:30.'})`)));
  const f = r.findings.find(f => f.step === 'biometrics');
  assert.strictEqual(f.date, '2027-06-21');
  assert.ok(!r.findings.find(f => f.step === 'appointment'), 'generic appointment suppressed');
});
t('The old relocation email (status request) creates a reply task', () => {
  const body = "Thanks for confirming Alex Doe' Swiss address in Zurich. Please can you confirm which of the following steps he has completed and provide us with the obtained documents (D visa, registration confirmation, L permit), since his final approval / visa application authorization expires today";
  const r = JSON.parse(JSON.stringify(run(`vtClassify_(switzerlandRules_(), {id:'m5', subject:'RE: Visa – status', dateIso:'2026-05-04', body:${JSON.stringify(body)}})`)));
  const steps = r.findings.map(f => f.step).sort();
  assert.ok(steps.includes('status_request')); assert.ok(steps.includes('authorization_expiry'));
  assert.ok(!steps.includes('approval'), 'does not falsely mark approval');
});

// ---------------- Planner
t('Full backward plan from a start date (L permit)', () => {
  const plan = JSON.parse(JSON.stringify(run(`(function(){var m=vtNewMatter_('A','Switzerland'); m.route='L_permit'; m.targetStart='2027-06-01';
    return vtBuildPlan_(switzerlandRules_(), m);})()`)));
  const by = Object.fromEntries(plan.map(p => [p.id, p.due]));
  assert.strictEqual(by.file_canton, '2027-03-09');
  assert.strictEqual(by.approval, '2027-04-27');
  assert.strictEqual(by.d_visa_apply, '2027-04-30'); // Sun -> Fri
  assert.strictEqual(by.register, '2027-06-15');
  assert.ok(!by.c_visa_apply, 'C visa step excluded for L route');
});
t('No start date: plan builds forward from emails only', () => {
  const plan = JSON.parse(JSON.stringify(run(`(function(){var m=vtNewMatter_('ZH-2027-4471','Switzerland');
    vtApplyFindings_(m, vtClassify_(switzerlandRules_(), ${JSON.stringify(approvalEmail)}).findings, ${JSON.stringify(approvalEmail)});
    return vtBuildPlan_(switzerlandRules_(), m);})()`)));
  const by = Object.fromEntries(plan.map(p => [p.id, p]));
  assert.strictEqual(by.approval.status, 'done');
  assert.strictEqual(by.decision_chase, undefined); // needs a filing date
  assert.strictEqual(by.authorization_expiry.due, '2027-05-30');
  assert.ok(!by.d_visa_apply, 'route unknown: D-visa steps wait until route known or seen in email');
});
t('Authorization expiry pulls the D visa deadline earlier', () => {
  const plan = JSON.parse(JSON.stringify(run(`(function(){var m=vtNewMatter_('B','Switzerland'); m.route='L_permit';
    m.actuals.approval={date:'2027-03-02',kind:'actual'}; m.actuals.authorization_expiry={date:'2027-03-20',kind:'event'};
    return vtBuildPlan_(switzerlandRules_(), m);})()`)));
  const by = Object.fromEntries(plan.map(p => [p.id, p.due]));
  assert.strictEqual(by.d_visa_apply, '2027-02-26'); // expiry - 21 (Sat) beats approval + 5, moved to Friday
  assert.strictEqual(by.d_visa_claim, '2027-03-09'); // apply + 7 business days, before expiry - 1
});
t('Later steps mark earlier tasks done', () => {
  const plan = JSON.parse(JSON.stringify(run(`(function(){var m=vtNewMatter_('C','Switzerland'); m.targetStart='2027-06-01';
    m.actuals.file_canton={date:'2027-03-01',kind:'actual'};
    return vtBuildPlan_(switzerlandRules_(), m);})()`)));
  const by = Object.fromEntries(plan.map(p => [p.id, p.status]));
  assert.strictEqual(by.documents, 'done'); assert.strictEqual(by.file_canton, 'done'); assert.strictEqual(by.decision_chase, 'open');
});

// ---------------- Reminders
t('Complex task: start entry 6 weeks out, max 5 popups, none over 28 days', () => {
  const e = JSON.parse(JSON.stringify(run(`vtCalendarEntries_(switzerlandRules_(), vtNewMatter_('unassigned','Switzerland'),
    {id:'documents', title:'Assemble employer file', difficulty:'complex', due:'2027-03-01', source:'planned', note:''})`)));
  assert.strictEqual(e.length, 2);
  assert.strictEqual(e[1].date, '2027-01-18');
  assert.ok(e[0].popupMinutes.length <= 5 && Math.max(...e[0].popupMinutes) <= 40320);
});
t('Digest: lead times differ by difficulty', () => {
  const lines = (today) => JSON.parse(JSON.stringify(run(`vtDigestLines_(switzerlandRules_(), vtNewMatter_('A','Switzerland'), [
    {id:'a', title:'Complex thing', difficulty:'complex', due:'2027-03-01', status:'open', source:'planned'},
    {id:'b', title:'Simple form', difficulty:'simple', due:'2027-03-01', status:'open', source:'planned'}], '${today}')`)));
  const sixWeeks = lines('2027-01-18');
  assert.strictEqual(sixWeeks.length, 1); assert.ok(sixWeeks[0].includes('Complex thing') && sixWeeks[0].includes('START NOW'));
  const weekOut = lines('2027-02-22');
  assert.strictEqual(weekOut.length, 2);
  const overdue = lines('2027-03-03');
  assert.ok(overdue.every(l => l.includes('OVERDUE')));
});

// ---------------- Generated (JSON) rule sets
const draftJson = {
  country: 'Testland', code: 'TL', review: { status: 'draft', sources: [{ url: 'https://gov.example/visa' }] },
  routes: [{ id: 'work', label: 'Work permit' }],
  steps: [
    { id: 'filed', title: 'File application', difficulty: 'moderate', when: { from: 'target_start', days: -60, businessDays: false }, routes: [], doneWhen: ['approval'], note: '' },
    { id: 'approval', title: 'Approval', difficulty: 'milestone', when: { from: 'filed', days: 30, businessDays: false } },
    { id: 'expiry', title: 'Authorization expires', difficulty: 'milestone', when: { from: 'none', days: 0, businessDays: false } }
  ],
  forms: [{ id: 'f1', name: 'Online application', kind: 'online', url: 'https://gov.example/apply', filledBy: 'employee', fields: ['family_name', 'date_of_birth'] }],
  email: { relevance: 'testland', reference: 'Case\\s*#\\s*([A-Z0-9-]{4,})',
           routeHints: [{ route: 'work', pattern: 'work permit' }],
           signals: [{ step: 'approval', kind: 'actual', pattern: 'has been approved' }] }
};
t('JSON rule set hydrates and classifies', () => {
  run(`VT_JSON_RULES['Testland'] = ${JSON.stringify(draftJson)}`);
  const r = JSON.parse(JSON.stringify(run(`vtClassify_(vtCountryRules_('Testland'), {id:'x', subject:'Visa – Testland', dateIso:'2027-01-05',
    body:'Testland ministry. Case # AB-1234. Your work permit has been approved.'})`)));
  assert.strictEqual(r.ref, 'AB-1234'); assert.strictEqual(r.route, 'work');
  assert.strictEqual(r.findings[0].step, 'approval');
  const plan = JSON.parse(JSON.stringify(run(`(function(){var m=vtNewMatter_('A','Testland'); m.targetStart='2027-06-01'; return vtBuildPlan_(vtCountryRules_('Testland'), m);})()`)));
  assert.deepStrictEqual(plan.map(p => p.id), ['filed', 'approval']);
});
t('Draft rule sets are not approved; approved ones are; hand-written ones are', () => {
  assert.strictEqual(run(`vtRulesApproved_(vtCountryRules_('Testland'))`), false);
  run(`VT_JSON_RULES['Testland'].review.status = 'approved'`);
  assert.strictEqual(run(`vtRulesApproved_(vtCountryRules_('Testland'))`), true);
  assert.strictEqual(run(`vtRulesApproved_(switzerlandRules_())`), true);
});

// ---------------- Applicant profile and packets
t('Packet uses only approved values; lists the rest as missing', () => {
  const p = JSON.parse(JSON.stringify(run(`vtFormPacket_(switzerlandRules_(), 'L_permit', {
      family_name:{value:'Doe',approved:'yes'}, given_names:{value:'Jane',approved:''}, date_of_birth:{value:'1980-01-02',approved:'Yes'} },
      null, 'sem_d_visa')`)));
  assert.strictEqual(p.forms.length, 1);
  const f = Object.fromEntries(p.forms[0].fields.map(x => [x.id, x]));
  assert.strictEqual(f.family_name.value, 'Doe'); assert.strictEqual(f.date_of_birth.value, '1980-01-02');
  assert.strictEqual(f.given_names.value, null); assert.strictEqual(f.given_names.status, 'not approved');
  assert.ok(p.missing.some(m => m.id === 'passport_number'));
});
t('Route filters forms; email facts become suggestions, not values', () => {
  const p = JSON.parse(JSON.stringify(run(`(function(){var m=vtNewMatter_('ZH-2027-0099','Switzerland'); m.route='L_permit';
    m.actuals.arrival={date:'2027-06-01',kind:'event'}; return vtFormPacket_(switzerlandRules_(), 'L_permit', {}, m);})()`)));
  assert.ok(!p.forms.some(f => f.id === 'c_visa_vfs'), 'C visa form excluded on L route');
  assert.ok(p.suggestions.some(x => x.id === 'case_reference' && x.value === 'ZH-2027-0099'));
  assert.ok(p.suggestions.some(x => x.id === 'assignment_start' && x.value === '2027-06-01'));
  assert.ok(p.forms.every(f => f.fields.every(x => x.value === null)));
});
t('Recipients: email is the key, must be approved; updates by kind', () => {
  const c = JSON.parse(JSON.stringify(run(`vtContactsFromProfile_({
    contact_1_email:{value:'hr@acme.example',approved:'yes'}, contact_1_updates:{value:'requests'},
    contact_2_email:{value:'cfo@acme.example',approved:''},
    contact_3_email:{value:'not-an-email',approved:'yes'} })`)));
  assert.deepStrictEqual(c.map(x => x.email), ['hr@acme.example']);
  const u = JSON.parse(JSON.stringify(run(`(function(){var m=vtNewMatter_('ZH-1','Switzerland');
    vtRecordNews_(m,[{step:'approval',date:'2027-02-25',snippet:'approved'},{step:'doc_request',date:'2027-03-10',title:'Authority requests additional documents',snippet:'missing documents'}],{dateIso:'2027-02-25'});
    var rules=switzerlandRules_(); return vtContactUpdate_(rules,m,vtBuildPlan_(rules,m),'2027-02-26',${JSON.stringify(c[0])});})()`)));
  assert.ok(/additional documents/i.test(u.body), 'request included');
  assert.ok(!/Expected cantonal and SEM approval/.test(u.body), 'status news excluded for a requests-only recipient');
  assert.ok(!/visa/i.test(u.subject));
});

// ---------------- Escalation, critical items, flight and arrival
const J = (code) => JSON.parse(JSON.stringify(run(code)));
t('Escalation: reminders get more frequent as the deadline nears, stop when done', () => {
  const days = J(`(function(){var out=[];for(var n=42;n>=0;n--){if(vtEscalationHit_(vtTiers_().complex.escalation,n))out.push(n);}return out;})()`);
  const inRange = (a, b) => days.filter(d => d >= a && d <= b).length;
  assert.ok(inRange(0, 6) > inRange(7, 13) && inRange(7, 13) > inRange(15, 21), 'more reminders each week closer: ' + days.join(','));
  assert.ok(days.includes(42) && days.includes(3) && days.includes(2) && days.includes(1) && days.includes(0));
  assert.ok(!days.includes(41) && !days.includes(13), 'weekly far out, not daily');
  const lines = J(`(function(){var r=switzerlandRules_(),m=vtNewMatter_('ZH-1','Switzerland');m.route='L_permit';m.targetStart='2027-06-01';
     var p=vtBuildPlan_(r,m);var a=vtDigestLines_(r,m,p,'2027-06-14');m.done.register=true;var b=vtDigestLines_(r,m,vtBuildPlan_(r,m),'2027-06-14');return [a,b];})()`);
  assert.ok(lines[0].some(l => /Register with the residents/.test(l)), 'open item reminded');
  assert.ok(!lines[1].some(l => /Register with the residents/.test(l)), 'done item silent');
});
t('Critical post-arrival steps: daily in the last week, daily while overdue, listed first', () => {
  const r = J(`(function(){var r=switzerlandRules_(),m=vtNewMatter_('ZH-1','Switzerland');m.route='L_permit';m.targetStart='2027-06-01';
     var p=vtBuildPlan_(r,m);var reg=p.filter(function(x){return x.id==='register';})[0];
     var out={reg:reg,days:[]};for(var d=1;d<=7;d++){var day=vtAddDays_(reg.due,-d);
       out.days.push(vtDigestLines_(r,m,p,day).some(function(l){return /Register with the residents/.test(l);}));}
     out.over=vtDigestLines_(r,m,p,vtAddDays_(reg.due,40));out.urgent=vtDigestUrgent_(vtDigestLines_(r,m,p,vtAddDays_(reg.due,-2)));
     out.cal=vtCalendarEntries_(r,m,reg)[0];return out;})()`);
  assert.strictEqual(r.reg.critical, true);
  assert.ok(r.days.every(Boolean), 'daily for the last 7 days');
  assert.ok(r.over.some(l => /CRITICAL: Register.*OVERDUE by 40 days: act today/.test(l)), 'still nagging 40 days late');
  assert.ok(r.urgent, 'digest flagged URGENT');
  assert.ok(/^\[CH ZH-1\] CRITICAL: /.test(r.cal.title) && r.cal.popupMinutes.length === 5);
});
t('Flight drives post-arrival deadlines; a changed flight moves them and is logged', () => {
  const r = J(`(function(){var r=switzerlandRules_(),m=vtNewMatter_('ZH-1','Switzerland');m.route='L_permit';m.targetStart='2027-06-01';
     var prof={flight_number:{value:'LX17',approved:'yes'},flight_arrival_date:{value:'2027-06-03',approved:'yes'}};
     var c1=vtApplyTravel_(m,prof,'2027-05-01');var p1=vtBuildPlan_(r,m);
     prof.flight_arrival_date.value='2027-06-10';var c2=vtApplyTravel_(m,prof,'2027-05-20');var p2=vtBuildPlan_(r,m);
     var g=function(p,id){return p.filter(function(x){return x.id===id;})[0];};
     return {c1:c1,c2:c2,reg1:g(p1,'register'),reg2:g(p2,'register'),bio2:g(p2,'biometrics'),conf:g(p2,'confirm_arrival'),news:m.news,hist:m.flightHistory};})()`);
  assert.strictEqual(r.reg1.due, '2027-06-17'); assert.strictEqual(r.reg2.due, '2027-06-24');
  assert.strictEqual(r.bio2.due, '2027-07-08');
  assert.ok(/planned arrival 2027-06-10 \(flight LX17\), not yet confirmed/.test(r.reg2.basis));
  assert.ok(r.conf && r.conf.due === '2027-06-11' && r.conf.critical && r.conf.status === 'open');
  assert.ok(r.news.some(n => /Planned arrival changed/.test(n.title) && n.date === '2027-06-10'));
  assert.strictEqual(r.hist[0].from, '2027-06-03');
});
t('Unapproved flight is ignored; actual arrival confirms and wins', () => {
  const r = J(`(function(){var r=switzerlandRules_(),m=vtNewMatter_('ZH-1','Switzerland');m.route='L_permit';m.targetStart='2027-06-01';
     vtApplyTravel_(m,{flight_arrival_date:{value:'2027-06-20',approved:''}},'2027-05-01');var p0=vtBuildPlan_(r,m);
     vtApplyTravel_(m,{flight_arrival_date:{value:'2027-06-03',approved:'yes'},actual_arrival_date:{value:'4.6.2027',approved:'yes'}},'2027-06-05');
     var p1=vtBuildPlan_(r,m);var g=function(p,id){return p.filter(function(x){return x.id===id;})[0];};
     return {reg0:g(p0,'register'),reg1:g(p1,'register'),arr:g(p1,'arrival'),conf:g(p1,'confirm_arrival')};})()`);
  assert.strictEqual(r.reg0.due, '2027-06-15', 'unapproved flight ignored');
  assert.strictEqual(r.reg1.due, '2027-06-18'); assert.ok(/confirmed arrival on 2027-06-04/.test(r.reg1.basis));
  assert.strictEqual(r.arr.status, 'done'); assert.ok(!r.conf, 'no confirm item once confirmed');
});
t('Confirm arrival by hand; flight number in an email is only a suggestion', () => {
  const r = J(`(function(){var r=switzerlandRules_(),m=vtNewMatter_('ZH-1','Switzerland');m.route='L_permit';
     var msg={id:'m1',subject:'Visa: travel plans',body:'Migrationsamt Zürich. Arrival in Zurich on 2027-06-05, flight no. LX 17.',dateIso:'2027-05-01',threadUrl:'u'};
     var res=vtClassify_(r,msg);vtApplyFindings_(m,res.findings,msg);vtNoteFlight_(m,res,msg);
     var p0=vtBuildPlan_(r,m);var pk=vtFormPacket_(r,'L_permit',{},m);
     vtConfirmArrival_(m,'2027-06-06','2027-06-06');var p1=vtBuildPlan_(r,m);
     var g=function(p,id){return p.filter(function(x){return x.id===id;})[0];};
     return {flight:res.flight,reg0:g(p0,'register'),sug:pk.suggestions,reg1:g(p1,'register'),conf1:g(p1,'confirm_arrival')};})()`);
  assert.strictEqual(r.flight, 'LX17');
  assert.strictEqual(r.reg0.due, '2027-06-18'); assert.ok(/arrival date in a visa email/.test(r.reg0.basis));
  assert.ok(r.sug.some(x => x.id === 'flight_number' && x.value === 'LX17'));
  assert.ok(r.sug.some(x => x.id === 'flight_arrival_date' && x.value === '2027-06-05'));
  assert.strictEqual(r.reg1.due, '2027-06-18'); assert.ok(!r.conf1);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
