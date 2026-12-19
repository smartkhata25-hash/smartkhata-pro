const { createHash } = require("node:crypto");

// Shared by the server and the Windows app (no database dependencies): how an offline ledger is cut into verifiable chunks.
const chunkSize = 200;
const maxAccounts = 25;
// Technical safety ceiling for ONE account (500,000 postings, 2,500 chunks); nothing is cut by date or age below it. A ledger above it is
// reported as too large and shown as incomplete, never truncated silently.
const accountRowLimit = 500000;
const maxChunks = Math.ceil(accountRowLimit / chunkSize);
const ledgerRequestBytes = 110000;
const digestOf =(rows) => createHash("sha256").update(JSON.stringify(rows)).digest("hex").slice(0, 16);
// One digest over the ordered chunk digests: lets the device verify a list it only partly received.
const rootOf = (digests) => createHash("sha256").update(digests.join(",")).digest("hex").slice(0, 16);

module.exports = { chunkSize, maxAccounts, accountRowLimit, maxChunks, ledgerRequestBytes, digestOf, rootOf };
