// Counsel review: a clean summary page to send to immigration counsel, and an
// editable steps sheet (CSV, opens in Excel or Google Sheets). Edits made in
// the sheet are merged back by approve-rules.mjs; the approved result is the
// only version the tracker builds timelines and notices from.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { parseCsv, toCsv } = require('../../outlook/lib/csv.js');

export const STEP_COLUMNS = ['step_id', 'include', 'title', 'what_to_do', 'difficulty', 'critical', 'timing_days', 'timing_from',
  'business_days', 'no_later_than_days', 'no_later_than_from', 'routes', 'done_when', 'source_links', 'counsel_comment'];

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const timing = (w) => !w || !w.from || w.from === 'none' ? 'When the authority email gives the date'
  : `${Math.abs(w.days)}${w.businessDays ? ' business' : ''} day${Math.abs(w.days) === 1 ? '' : 's'} ${w.days < 0 ? 'before' : 'after'} ${w.from === 'target_start' ? 'the first work day' : w.from === 'target_end' ? 'the assignment end' : '“' + w.from + '”'}`;

export function stepsCsv(j) {
  const rows = [STEP_COLUMNS];
  for (const s of j.steps) {
    rows.push([s.id, 'yes', s.title, s.note || '', s.difficulty, s.critical ? 'yes' : '',
      s.when && s.when.from && s.when.from !== 'none' ? s.when.days : '', s.when ? (s.when.from || 'none') : 'none',
      s.when && s.when.businessDays ? 'yes' : '',
      s.notLaterThan && s.notLaterThan.from && s.notLaterThan.from !== 'none' ? s.notLaterThan.days : '',
      s.notLaterThan ? (s.notLaterThan.from || '') : '',
      (s.routes || []).join(' '), (s.doneWhen || []).join(' '), (s.sourceUrls || []).join(' '), '']);
  }
  return toCsv(rows);
}

/** Merges an edited steps sheet into the rule set. Returns {json, changes}. */
export function applyStepsCsv(j, csvText) {
  const rows = parseCsv(csvText).filter(r => r.some(c => String(c).trim() !== ''));
  const head = rows.shift().map(h => h.trim().toLowerCase());
  const col = (r, name) => { const i = head.indexOf(name); return i === -1 ? '' : String(r[i] == null ? '' : r[i]).trim(); };
  if (head.indexOf('step_id') === -1) throw new Error('The steps sheet has no step_id column.');
  const old = Object.fromEntries(j.steps.map(s => [s.id, s]));
  const out = [], changes = [];
  for (const r of rows) {
    const id = col(r, 'step_id');
    if (!id) continue;
    const include = !/^(no|n|false|0|remove|delete)$/i.test(col(r, 'include'));
    const before = old[id];
    if (!include) { if (before) changes.push(`Removed step "${before.title}".`); continue; }
    const num = (v) => v === '' ? null : Number(v);
    const fromW = (days, from, bd) => (!from || from === 'none' || days === null || Number.isNaN(days)) ? { from: 'none', days: 0, businessDays: false } : { from, days, businessDays: /^(y|yes|true)$/i.test(bd) };
    const s = {
      id, title: col(r, 'title') || (before && before.title) || id,
      difficulty: col(r, 'difficulty') || (before && before.difficulty) || 'moderate',
      critical: head.indexOf('critical') === -1 ? !!(before && before.critical) : /^(y|yes|true|x)$/i.test(col(r, 'critical')),
      when: fromW(num(col(r, 'timing_days')), col(r, 'timing_from'), col(r, 'business_days')),
      notLaterThan: fromW(num(col(r, 'no_later_than_days')), col(r, 'no_later_than_from'), ''),
      routes: col(r, 'routes').split(/[\s,;]+/).filter(Boolean),
      doneWhen: col(r, 'done_when').split(/[\s,;]+/).filter(Boolean),
      note: col(r, 'what_to_do'),
      sourceUrls: col(r, 'source_links').split(/\s+/).filter(Boolean)
    };
    const comment = col(r, 'counsel_comment');
    if (comment) s.counselComment = comment;
    if (!before) changes.push(`Added step "${s.title}".`);
    else {
      const diff = [];
      if (before.title !== s.title) diff.push(`title "${before.title}" → "${s.title}"`);
      if ((before.note || '') !== s.note) diff.push('what to do');
      if (before.difficulty !== s.difficulty) diff.push(`difficulty ${before.difficulty} → ${s.difficulty}`);
      if (!!before.critical !== s.critical) diff.push(s.critical ? 'marked CRITICAL' : 'no longer critical');
      if (timing(before.when) !== timing(s.when)) diff.push(`timing "${timing(before.when)}" → "${timing(s.when)}"`);
      if (timing(before.notLaterThan) !== timing(s.notLaterThan)) diff.push(`deadline cap "${timing(before.notLaterThan)}" → "${timing(s.notLaterThan)}"`);
      if ((before.routes || []).join(' ') !== s.routes.join(' ')) diff.push('routes');
      if ((before.doneWhen || []).join(' ') !== s.doneWhen.join(' ')) diff.push('done-when');
      if (diff.length) changes.push(`Edited "${s.title}": ${diff.join('; ')}.`);
      if (comment) changes.push(`Counsel comment on "${s.title}": ${comment}`);
    }
    out.push(s);
  }
  const keep = new Set(out.map(s => s.id));
  // Signals and forms that point at removed steps are dropped too.
  const email = Object.assign({}, j.email, { signals: (j.email.signals || []).filter(g => g.kind === 'deadline' || g.adhoc || keep.has(g.step)) });
  const forms = (j.forms || []).map(f => keep.has(f.step) || !f.step ? f : Object.assign({}, f, { step: '' }));
  return { json: Object.assign({}, j, { steps: out, email, forms }), changes };
}

/** The page sent to immigration counsel. Self-contained HTML; prints cleanly. */
export function summaryHtml(j) {
  const r = j.review;
  const approved = r.status === 'approved';
  const rows = j.steps.map((s, i) => `
      <tr><td class="n">${i + 1}</td>
        <td><strong>${esc(s.title)}</strong>${s.note ? `<div class="note">${esc(s.note)}</div>` : ''}${s.counselComment ? `<div class="cc">Counsel: ${esc(s.counselComment)}</div>` : ''}</td>
        <td>${esc(timing(s.when))}${s.notLaterThan && s.notLaterThan.from && s.notLaterThan.from !== 'none' ? `<div class="note">No later than ${esc(timing(s.notLaterThan))}</div>` : ''}</td>
        <td>${esc(s.difficulty)}${s.critical ? '<div class="crit">CRITICAL</div>' : ''}</td>
        <td>${(s.routes || []).length ? esc(s.routes.map(id => (j.routes.find(x => x.id === id) || { label: id }).label).join('; ')) : 'All'}</td>
        <td class="src">${(s.sourceUrls || []).map((u, k) => `<a href="${esc(u)}">[${k + 1}]</a>`).join(' ') || '<span class="warn">none</span>'}</td></tr>`).join('');
  const qs = (j.openQuestions || []).concat((r.validation && r.validation.warnings) || []);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(j.country)} work visa process: ${approved ? 'approved' : 'for counsel review'}</title>
<style>
  body{font:14px/1.45 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#1b1b1b;max-width:1040px;margin:32px auto;padding:0 24px}
  h1{font-size:22px;margin:0 0 4px} h2{font-size:16px;margin:28px 0 8px;border-bottom:1px solid #ddd;padding-bottom:4px}
  .meta{color:#555;margin-bottom:16px} .status{display:inline-block;padding:2px 8px;border-radius:4px;font-weight:600;font-size:12px}
  .draft{background:#fff4d6;color:#7a5200} .ok{background:#e3f4e6;color:#1d5c2a}
  table{border-collapse:collapse;width:100%} th,td{border:1px solid #ddd;padding:6px 8px;vertical-align:top;text-align:left}
  th{background:#f5f5f5;font-size:12px;text-transform:uppercase;letter-spacing:.03em} td.n{width:24px;color:#777}
  .note{color:#444;font-size:13px;margin-top:2px} .cc{color:#8a3b00;font-size:13px;margin-top:4px} .src{white-space:nowrap} .crit{color:#a40000;font-weight:700;font-size:11px;margin-top:2px}
  .warn{color:#a40000} ul{margin:6px 0 0 18px} .box{background:#f7f7f7;border:1px solid #e3e3e3;padding:10px 14px;border-radius:6px}
  @media print{body{margin:0} a{color:inherit}}
</style></head><body>
<h1>${esc(j.country)}: work visa process</h1>
<div class="meta">${esc(r.scenario || '')}<br>
  <span class="status ${approved ? 'ok' : 'draft'}">${approved ? `APPROVED by ${esc(r.approvedBy)} on ${esc(r.approvedOn)}` : 'DRAFT FOR COUNSEL REVIEW'}</span>
  &nbsp;Gathered ${esc(r.generatedOn)} from the official sources listed below.</div>
${j.summary ? `<div class="box">${esc(j.summary)}</div>` : ''}
${approved ? '' : `<h2>How to review</h2>
<p>Please check each step, timing and threshold against your experience and the cited pages. To change anything, edit the attached
<strong>${esc(r.stepsFile || 'steps sheet')}</strong> (one row per step: change the title, what to do, timing or difficulty; set <em>include</em> to "no" to drop a step;
add a row for a missing step; use <em>counsel_comment</em> for notes). Your edited version, or this version if no edits are needed,
becomes the process the deadlines and reminders are built from.</p>`}
<h2>Permit routes</h2><ul>${j.routes.map(x => `<li><strong>${esc(x.label)}</strong></li>`).join('')}</ul>
<h2>Steps</h2>
<table><thead><tr><th>#</th><th>Step and what to do</th><th>Timing</th><th>Effort</th><th>Applies to</th><th>Source</th></tr></thead><tbody>${rows}</tbody></table>
${(j.forms || []).length ? `<h2>Forms</h2><ul>${j.forms.map(f => `<li>${esc(f.name)} (${esc(f.kind)}, completed by the ${esc(f.filledBy)}): <a href="${esc(f.url)}">${esc(f.url)}</a></li>`).join('')}</ul>` : ''}
${!approved && qs.length ? `<h2>Points for counsel to confirm</h2><ul>${qs.map(q => `<li>${esc(q)}</li>`).join('')}</ul>` : ''}
${approved && (r.changes || []).length ? `<h2>Changes made in review</h2><ul>${r.changes.map(c => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}
<h2>Sources</h2><ol>${(j.sources || []).map(s => `<li><a href="${esc(s.url)}">${esc(s.title || s.url)}</a>${s.official ? '' : ' (secondary source)'}</li>`).join('')}</ol>
<p class="meta">Effort: complex tasks are reminded from 6 weeks ahead, moderate from 3 weeks, simple from 1 week. Planning aid, not legal advice.</p>
</body></html>
`;
}
