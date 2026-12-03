import fs from "fs";
import { fileURLToPath } from "url";
import { readDocument, closeDocumentReader } from "../server/utils/document-reader.js";
const dir = fileURLToPath(new URL("../test/fixtures/id-documents/", import.meta.url));
const guess = (f) => f.includes("passport") ? "passport" : f.includes("driving") ? "driving_licence" : f.includes("visa") ? "passport" : "id_card";
for (const f of fs.readdirSync(dir).filter(f => /\.(png|jpg|webp)$/.test(f))) {
  const t0 = Date.now();
  const r = await readDocument(fs.readFileSync(dir + f), guess(f));
  const d = r.details || {};
  const filled = ["surname","givenNames","documentNumber","issuingCountry","nationality","dateOfBirth","expiryDate"].filter(k => d[k]);
  console.log(f.padEnd(38), (r.status||"").padEnd(10), `${filled.length}/7`, JSON.stringify(d), JSON.stringify(r.sources||{}), (r.quality||[]).map(q=>q&&q.problems.join("+")).join(","), (Date.now()-t0)+"ms");
}
await closeDocumentReader();
