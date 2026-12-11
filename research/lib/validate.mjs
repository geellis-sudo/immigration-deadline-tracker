// Checks a generated rule set before anyone relies on it. Errors block
// approval; warnings go on the attorney's review checklist.
import { loadCore, applicantFieldIds } from './core.mjs';

const DIFF = ['complex', 'moderate', 'simple', 'milestone'];
const ANCHORS = ['target_start', 'target_end', 'none', ''];
const OFFICIAL = /(\.gov(\.[a-z]{2})?$|\.gov\.[a-z]{2}$|\.admin\.ch$|\.gc\.ca$|\.gouv\.[a-z]{2}$|\.gob\.[a-z]{2}$|\.go\.[a-z]{2}$|\.govt\.nz$|\.europa\.eu$|\.bund\.de$|\.diplo\.de$|\.auswaertiges-amt\.de$|\.canada\.ca$|\.homeoffice\.gov\.uk$|\.gov\.uk$|\.state\.gov$|\.esteri\.it$|\.diplomatie\.gouv\.fr$|\.mfa\.[a-z.]+$|\.government\.[a-z.]+$|\.overheid\.nl$|\.ind\.nl$|\.migrationsverket\.se$|\.udi\.no$|\.nyidanmark\.dk$|\.vfsglobal\.com$|\.tlscontact\.com$|\.blsinternational\.com$|\.(zh|be|lu|ur|sz|ow|nw|gl|zg|fr|so|bs|bl|sh|ar|ai|sg|gr|ag|tg|ti|vd|vs|ne|ge|ju)\.ch$|\.stadt-zuerich\.ch$|\.ch\.ch$)/i;

export function isOfficialUrl(u) {
  try { return OFFICIAL.test(new URL(u).hostname); } catch { return false; }
}

export function validateRules(json) {
  const errors = [], warnings = [];
  const ids = new Set();
  const stepIds = (json.steps || []).map(s => s.id);
  const routeIds = new Set((json.routes || []).map(r => r.id));
  const fieldIds = new Set(applicantFieldIds());

  if (!json.country || !json.code) errors.push('Missing country name or code.');
  if (!(json.steps || []).length) errors.push('No steps.');
  for (const s of json.steps || []) {
    if (ids.has(s.id)) errors.push(`Duplicate step id "${s.id}".`);
    ids.add(s.id);
    if (!/^[a-z0-9_]+$/.test(s.id)) errors.push(`Step id "${s.id}" must be lower_snake_case.`);
    if (!DIFF.includes(s.difficulty)) errors.push(`Step "${s.id}": bad difficulty "${s.difficulty}".`);
    for (const k of ['when', 'notLaterThan']) {
      const w = s[k];
      if (!w) continue;
      if (!ANCHORS.includes(w.from) && !stepIds.includes(w.from)) errors.push(`Step "${s.id}": ${k}.from "${w.from}" is not a step or anchor.`);
      if (w.from === s.id) errors.push(`Step "${s.id}" refers to itself.`);
      if (Math.abs(w.days) > 1500) warnings.push(`Step "${s.id}": ${k} offset of ${w.days} days looks wrong.`);
    }
    for (const r of s.routes || []) if (!routeIds.has(r)) errors.push(`Step "${s.id}": unknown route "${r}".`);
    const signalSteps = ((json.email || {}).signals || []).map(g => g.step);
    for (const d of s.doneWhen || []) if (!stepIds.includes(d) && !signalSteps.includes(d)) errors.push(`Step "${s.id}": doneWhen "${d}" is not a step or email signal.`);
    if (!(s.sourceUrls || []).length) warnings.push(`Step "${s.id}" (${s.title}) has no source link.`);
  }
  // Cycles in the timing graph.
  const by = Object.fromEntries((json.steps || []).map(s => [s.id, s]));
  for (const s of json.steps || []) {
    const seen = new Set(); let cur = s;
    while (cur && cur.when && by[cur.when.from]) {
      if (seen.has(cur.id)) { errors.push(`Timing loop through "${s.id}".`); break; }
      seen.add(cur.id); cur = by[cur.when.from];
    }
  }
  const em = json.email || {};
  const tryRe = (label, p) => {
    if (!p) return;
    try { new RegExp(typeof p === 'object' ? p.re : p, 'i'); } catch (e) { errors.push(`${label}: invalid pattern (${e.message}).`); }
  };
  tryRe('email.relevance', em.relevance);
  tryRe('email.reference', em.reference);
  if (!em.relevance) errors.push('email.relevance is empty: emails from other countries would be read as this one.');
  for (const h of em.routeHints || []) { tryRe(`routeHint ${h.route}`, h.pattern); if (!routeIds.has(h.route)) errors.push(`routeHint: unknown route "${h.route}".`); }
  for (const g of em.signals || []) {
    tryRe(`signal ${g.step}`, g.pattern);
    if (g.kind !== 'deadline' && !g.adhoc && !stepIds.includes(g.step)) errors.push(`Signal for "${g.step}" names no step (make it a deadline or add the step).`);
    if (g.pattern && /^\.?\*?$/.test(typeof g.pattern === 'object' ? g.pattern.re : g.pattern)) errors.push(`Signal "${g.step}": pattern matches everything.`);
  }
  for (const f of json.forms || []) {
    if (!/^https:\/\//.test(f.url || '')) errors.push(`Form "${f.name}": URL must be https.`);
    else if (!isOfficialUrl(f.url)) warnings.push(`Form "${f.name}" is not on a recognised government domain: ${f.url}`);
    for (const id of f.fields || []) if (!fieldIds.has(id)) warnings.push(`Form "${f.name}": field "${id}" is not in the applicant profile.`);
  }
  const srcs = json.sources || [];
  if (!srcs.length) errors.push('No sources.');
  const unofficial = srcs.filter(s => !isOfficialUrl(s.url));
  if (srcs.length && unofficial.length === srcs.length) errors.push('No official government source was used.');
  for (const s of unofficial) warnings.push(`Secondary source, check against an official page: ${s.url}`);

  // Finally, the core must accept it.
  if (!errors.length) {
    try {
      const { run } = loadCore();
      run(`VT_JSON_RULES[${JSON.stringify(json.country)}] = ${JSON.stringify(json)};`);
      run(`(function(){ var r = vtCountryRules_(${JSON.stringify(json.country)}); var m = vtNewMatter_('t', r.country);
             m.targetStart = '2027-06-01'; m.route = Object.keys(r.routes)[0] || null; return vtBuildPlan_(r, m).length; })()`);
    } catch (e) { errors.push('The tracker could not load it: ' + e.message); }
  }
  return { errors, warnings };
}
