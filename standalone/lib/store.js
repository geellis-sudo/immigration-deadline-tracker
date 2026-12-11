// Storage: Netlify Blobs when hosted, memory in tests. One JSON document per
// account plus small lookup keys (email, inbound token, feed token, sessions).
function memoryStore() {
  const m = new Map();
  return {
    async get(k) { return m.has(k) ? JSON.parse(m.get(k)) : null; },
    async set(k, v) { m.set(k, JSON.stringify(v)); },
    async del(k) { m.delete(k); },
    async list(prefix) { return [...m.keys()].filter(k => k.startsWith(prefix)); },
    _map: m
  };
}

function blobStore() {
  const { getStore } = require('@netlify/blobs');
  const s = getStore({ name: 'tracker', consistency: 'strong' });
  return {
    async get(k) { return s.get(k, { type: 'json' }); },
    async set(k, v) { await s.setJSON(k, v); },
    async del(k) { await s.delete(k); },
    async list(prefix) { const out = []; for await (const page of s.list({ prefix, paginate: true })) out.push(...page.blobs.map(b => b.key)); return out; }
  };
}
module.exports = { memoryStore, blobStore };
