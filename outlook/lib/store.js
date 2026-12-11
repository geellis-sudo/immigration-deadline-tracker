// Where the tracker keeps what it learned (matters, event ids, last scan).
// Local JSON file, or an Azure Blob via a SAS URL (no SDK needed).
const fs = require('fs');

function createStore({ stateFile, blobSasUrl, fetchImpl }) {
  const f = fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
  const empty = () => ({ matters: {}, threadMap: {}, lastScan: {} });
  if (blobSasUrl) {
    return {
      async load() {
        const res = await f(blobSasUrl);
        if (res.status === 404) return empty();
        if (!res.ok) throw new Error('State blob read failed: ' + res.status);
        return JSON.parse(await res.text());
      },
      async save(state) {
        const res = await f(blobSasUrl, { method: 'PUT', body: JSON.stringify(state),
          headers: { 'x-ms-blob-type': 'BlockBlob', 'Content-Type': 'application/json' } });
        if (!res.ok) throw new Error('State blob write failed: ' + res.status);
      }
    };
  }
  return {
    async load() { return fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : empty(); },
    async save(state) { fs.writeFileSync(stateFile, JSON.stringify(state, null, 2)); }
  };
}

module.exports = { createStore };
