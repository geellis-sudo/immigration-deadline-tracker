// Reads an email (and any PDF or text attachment) that the person forwarded,
// usually from their immigration attorney, and picks out proposed changes to
// the steps: new steps, changed dates or details, steps no longer needed.
// Nothing changes until the person clicks Accept on each proposal.
//
// Uses the Claude API (env ANTHROPIC_API_KEY). Without a key this feature is
// off and forwarded emails are only read for dates, as before.
const MODEL = 'claude-opus-5-5';
const FALLBACK = { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' };

const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const str = { type: 'string' }, int = { type: 'integer' }, bool = { type: 'boolean' };
const SCHEMA = obj({
  proposals: { type: 'array', items: obj({
    action: { type: 'string', enum: ['add', 'change', 'remove'] },
    stepId: str,               // existing step id for change/remove, '' for add
    title: str,
    timing: obj({ kind: { type: 'string', enum: ['date', 'relative', 'unchanged'] }, date: str, from: str, days: int }),
    difficulty: { type: 'string', enum: ['complex', 'moderate', 'simple', 'milestone'] },
    critical: bool,
    note: str,
    quote: str                 // the sentence in the email this comes from
  }) }
});

function prompt(country, steps, email) {
  return `You help a person keep track of the steps of their ${country} work visa and immigration process.
They forwarded an email (often from their immigration attorney) that may add steps, change the timing or details of steps, or say steps are not needed.

Current steps (id | title | timing):
${steps.map(s => s.id + ' | ' + s.title + ' | ' + s.when).join('\n')}

Timing anchors you may use for "relative": target_start (first work day), arrival (arrival in the country), target_end (end of assignment), or any step id above. days is negative for "before".
Use kind "date" with date YYYY-MM-DD when the email gives a calendar date, "relative" when it gives a rule, "unchanged" for a change that keeps the timing.

Return only changes the email actually asks for or states. If it asks for none, return an empty list. Do not repeat steps that already exist unchanged. Keep titles short and practical. "critical" is true only for deadlines with serious consequences if missed. quote is the exact sentence the change comes from (max 200 characters).

Email from: ${email.from}
Subject: ${email.subject}

${email.text}`;
}

function createStepExtractor({ env, client }) {
  const enabled = !!(client || env.ANTHROPIC_API_KEY);
  async function getClient() {
    if (client) return client;
    const mod = await import('@anthropic-ai/sdk');
    const Anthropic = mod.default || mod.Anthropic;
    client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
    return client;
  }
  /** email: {from, subject, text, pdfs:[{name, data(base64)}]}. Returns proposals. */
  async function extract(country, steps, email) {
    const c = await getClient();
    const content = (email.pdfs || []).slice(0, 3).map(p => ({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: p.data }, title: p.name }));
    content.push({ type: 'text', text: prompt(country, steps, email) });
    const msg = await c.beta.messages.create({
      model: MODEL, max_tokens: 8000, messages: [{ role: 'user', content }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } }, ...FALLBACK
    });
    if (msg.stop_reason === 'refusal') throw new Error('The AI declined to read this email.');
    if (msg.stop_reason === 'max_tokens') throw new Error('The email was too long to read in one go.');
    const text = msg.content.filter(b => b.type === 'text').map(b => b.text).join('');
    return (JSON.parse(text).proposals || []);
  }
  return { enabled, extract };
}

module.exports = { createStepExtractor, SCHEMA, MODEL };
