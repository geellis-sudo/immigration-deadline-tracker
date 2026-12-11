// Minimal Microsoft Graph client: app-only token (client credentials), JSON
// requests, paging and retry on throttling. Uses Node's built-in fetch.
class GraphError extends Error {
  constructor(status, body) { super('Graph ' + status + ': ' + body.slice(0, 300)); this.status = status; }
}

function createGraph({ tenantId, clientId, clientSecret, fetchImpl }) {
  const f = fetchImpl || fetch;
  let token = null, tokenExp = 0;

  async function getToken() {
    if (token && Date.now() < tokenExp - 60000) return token;
    const res = await f(`https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret,
        scope: 'https://graph.microsoft.com/.default', grant_type: 'client_credentials' }).toString()
    });
    const j = await res.json();
    if (!res.ok) throw new Error('Sign-in failed: ' + (j.error_description || res.status));
    token = j.access_token; tokenExp = Date.now() + j.expires_in * 1000;
    return token;
  }

  async function request(method, url, body, headers) {
    const full = url.startsWith('http') ? url : 'https://graph.microsoft.com/v1.0' + url;
    for (let attempt = 0; attempt < 5; attempt++) {
      const res = await f(full, {
        method,
        headers: Object.assign({ Authorization: 'Bearer ' + await getToken(), 'Content-Type': 'application/json' }, headers || {}),
        body: body ? JSON.stringify(body) : undefined
      });
      if (res.status === 429 || res.status === 503) {
        const wait = (+res.headers.get('Retry-After') || 2 ** attempt) * 1000;
        await new Promise(r => setTimeout(r, wait));
        continue;
      }
      const text = await res.text();
      if (!res.ok) throw new GraphError(res.status, text);
      return text ? JSON.parse(text) : null;
    }
    throw new Error('Graph throttled too long: ' + method + ' ' + url);
  }

  async function getAll(url, headers, max) {
    const out = [];
    let next = url;
    while (next && out.length < (max || 1000)) {
      const page = await request('GET', next, null, headers);
      out.push(...(page.value || []));
      next = page['@odata.nextLink'];
    }
    return out;
  }

  return { request, getAll, GraphError };
}

module.exports = { createGraph, GraphError };
