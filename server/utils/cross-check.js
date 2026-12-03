import { plain, westernDigits } from "./printed-text.js";

const EXACT_FIELDS = new Set(["documentNumber", "issuingCountry", "nationality", "dateOfBirth", "expiryDate", "issueDate"]);
const FIELDS = ["surname", "givenNames", "documentNumber", "issuingCountry", "nationality", "dateOfBirth", "expiryDate", "issueDate"];

function normalize(value) {
  return plain(westernDigits(String(value || ""))).replace(/[\s\-.'/]+/g, "");
}

export function editDistance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const current = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = current;
    }
  }
  return row[b.length];
}

export function crossCheck(extracted, confidence, saved) {
  const fields = {};
  for (const field of FIELDS) {
    const read = extracted[field] || "";
    const kept = saved[field] || "";
    if (!read && !kept) continue;
    if (!read) {
      fields[field] = { status: "typed" };
      continue;
    }
    const a = normalize(read);
    const b = normalize(kept);
    const distance = editDistance(a, b);
    const tolerance = EXACT_FIELDS.has(field) ? 0 : Math.max(1, Math.floor(Math.max(a.length, b.length) * 0.15));
    const status = a === b ? "same" : distance <= tolerance ? "minor" : "changed";
    fields[field] = { status, confidence: confidence[field] ?? null };
  }
  const strongChanges = Object.entries(fields)
    .filter(([, f]) => f.status === "changed" && (f.confidence ?? 0) >= 0.85).map(([field]) => field);
  return { fields, strongChanges, changed: Object.keys(fields).filter((field) => fields[field].status === "changed") };
}
