import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "test", "fixtures", "id-documents");
const { readDocument, closeDocumentReader } = await import("../server/utils/document-reader.js");

const ROSE = { surname: "TESTER", givenNames: "SAMPLE ROSE", dateOfBirth: "1995-04-12", expiryDate: "2031-08-30" };
const leb = JSON.parse(fs.readFileSync(path.join(dir, "lebanon-style", "truth.json"), "utf8"));
const LEB = { surname: leb.surname, givenNames: leb.givenNames, documentNumber: leb.documentNumber, issuingCountry: "LBN",
  nationality: "LBN", dateOfBirth: leb.dateOfBirth, issueDate: leb.issueDate };

const CASES = [
  ["passport-valid.png", "passport", { ...ROSE, documentNumber: "X4K29Q817", issuingCountry: "XXA", nationality: "XXA" }],
  ["passport-valid.jpg", "passport", { ...ROSE, documentNumber: "X4K29Q817", issuingCountry: "XXA", nationality: "XXA" }],
  ["id-card-td1.png", "id_card", { ...ROSE, documentNumber: "C58219047", issuingCountry: "XXA", nationality: "XXA" }],
  ["id-card-front-no-code.png", "id_card", { ...ROSE, documentNumber: "582190473", issuingCountry: "XXA", nationality: "XXA" }],
  ["driving-licence.png", "driving_licence", { surname: "TESTER", givenNames: "SAMPLE ROSE", documentNumber: "DL48291736", dateOfBirth: "1995-04-12", expiryDate: "2031-08-30" }],
  ["driving-licence-arabic-english.png", "driving_licence", { surname: "TESTER", givenNames: "ROSE", documentNumber: "DL48291736", dateOfBirth: "1995-04-12", expiryDate: "2031-08-30" }],
  ["id-card-arabic.png", "id_card", { surname: "تجربة", givenNames: "وردة", documentNumber: "582190473", dateOfBirth: "1995-04-12" }],
  [["lebanon-style/front.png", "lebanon-style/back.png"], "id_card", LEB],
  [["lebanon-style/front-photo.jpg", "lebanon-style/back-photo.jpg"], "id_card", LEB],
  [["lebanon-style/back-photo.jpg", "lebanon-style/front-photo.jpg"], "id_card", LEB, "sides swapped by the user"],
  [["lebanon-style/front-photo.jpg"], "id_card", { surname: leb.surname, givenNames: leb.givenNames, documentNumber: leb.documentNumber, dateOfBirth: leb.dateOfBirth, issuingCountry: "LBN", nationality: "LBN" }, "front only"],
];

const norm = (v) => String(v || "").normalize("NFC").replace(/\s+/g, " ").trim().toUpperCase();
let right = 0;
let total = 0;
const rows = [];
for (const [files, type, truth, note] of CASES) {
  const list = (Array.isArray(files) ? files : [files]).map((f) => fs.readFileSync(path.join(dir, f)));
  const t0 = Date.now();
  const result = await readDocument(list.length === 1 ? list[0] : list, type);
  const details = result.details || {};
  const wrong = [];
  let ok = 0;
  for (const [field, expected] of Object.entries(truth)) {
    total++;
    if (norm(details[field]) === norm(expected)) { ok++; right++; } else wrong.push(`${field}=${JSON.stringify(details[field] || "")}`);
  }
  rows.push(`${(Array.isArray(files) ? files.join(" + ") : files).padEnd(58)} ${String(result.status).padEnd(8)} ${ok}/${Object.keys(truth).length}  ${(Date.now() - t0 + "ms").padStart(7)}  ${note ? "[" + note + "] " : ""}${wrong.join(" ")}`);
}
await closeDocumentReader();
console.log(`Engine: ${process.env.OCR_ENGINE || "default"}`);
console.log(rows.join("\n"));
console.log(`\nFields correct: ${right}/${total} (${Math.round((right / total) * 1000) / 10}%)`);
