const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

export function westernDigits(text) {
  return String(text)
    .replace(/[٠-٩]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String(PERSIAN_DIGITS.indexOf(digit)));
}

export function plain(text) {
  return westernDigits(String(text).normalize("NFD"))
    .replace(/[\p{M}\p{Cf}ـ]/gu, "")
    .replace(/ى/g, "ي")
    .replace(/ٱ/g, "ا")
    .replace(/[ةه](?![\p{L}\p{N}])/gu, "")
    .toUpperCase();
}

export function wordsOf(text) {
  return plain(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

export function isCodeLine(line) {
  return /[<«]/.test(line) || /[A-Z0-9]{25,}/.test(plain(line));
}

export function printedLines(text) {
  return String(text)
    .split("\n")
    .filter((line) => !isCodeLine(line))
    .map((line) => wordsOf(line).join(" "))
    .filter(Boolean);
}

const LATIN_MONTHS = {
  JAN: 1, FEB: 2, FEV: 2, MAR: 3, APR: 4, AVR: 4, MAY: 5, MAI: 5, JUN: 6, JUIN: 6,
  JUL: 7, JUIL: 7, AUG: 8, AOU: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};

const ARABIC_MONTHS = Object.fromEntries(
  [
    ["كانون الثاني", 1], ["شباط", 2], ["آذار", 3], ["نيسان", 4], ["أيار", 5], ["حزيران", 6],
    ["تموز", 7], ["آب", 8], ["أيلول", 9], ["تشرين الأول", 10], ["تشرين الثاني", 11], ["كانون الأول", 12],
    ["يناير", 1], ["فبراير", 2], ["مارس", 3], ["أبريل", 4], ["إبريل", 4], ["مايو", 5], ["يونيو", 6],
    ["يونيه", 6], ["يوليو", 7], ["يوليه", 7], ["أغسطس", 8], ["سبتمبر", 9], ["أكتوبر", 10],
    ["نوفمبر", 11], ["ديسمبر", 12],
  ].map(([name, month]) => [plain(name), month])
);

function monthNumber(name) {
  return ARABIC_MONTHS[name] || ARABIC_MONTHS[name.split(" ")[0]] || LATIN_MONTHS[name.slice(0, 4)] ||
    LATIN_MONTHS[name.slice(0, 3)] || 0;
}

function isoDate(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== Number(day)) {
    return "";
  }
  return date.toISOString().slice(0, 10);
}

function fullYears(year) {
  return year.length === 4 ? [Number(year)] : [1900 + Number(year), 2000 + Number(year)];
}

export function datesIn(line) {
  const text = plain(line);
  const found = new Set();
  const add = (year, month, day) => {
    const iso = isoDate(year, Number(month), Number(day));
    if (iso) found.add(iso);
  };

  for (const [, a, b, year] of text.matchAll(/(?<!\d)(\d{1,2})[./ -](\d{1,2})[./ -](\d{4}|\d{2})(?!\d)/g)) {
    for (const y of fullYears(year)) {
      add(y, b, a);
      add(y, a, b);
    }
  }
  for (const [, year, month, day] of text.matchAll(/(?<!\d)(\d{4})[./-](\d{1,2})[./-](\d{1,2})(?!\d)/g)) {
    add(Number(year), month, day);
  }
  const withName = /(?<!\d)(\d{1,2})[ .-]*(\p{L}{2,9}(?: \p{L}{2,9})?)[ .-]*(\d{4}|\d{2})(?!\d)/gu;
  for (const [, day, name, year] of text.matchAll(withName)) {
    const month = monthNumber(name);
    if (month) for (const y of fullYears(year)) add(y, month, day);
  }
  return [...found];
}

const LABELS = new Set(
  [
    "SURNAME", "NAME", "NAMES", "GIVEN", "BIRTH", "DATE", "EXPIRY", "EXPIRES", "VALID", "ISSUED",
    "ISSUE", "NATIONALITY", "SEX", "LICENCE", "LICENSE", "DRIVING", "CARD", "IDENTITY", "PASSPORT",
    "NUMBER", "PLACE", "NOM", "PRENOM", "PRENOMS", "NAISSANCE", "NATIONALITE", "PERMIS", "CONDUIRE",
    "CARTE", "IDENTITE", "VALABLE", "SEXE",
    "اسم", "شهرة", "لقب", "عائلة", "تاريخ", "ولادة", "ميلاد", "رقم", "بطاقة", "هوية", "رخصة", "سوق",
    "قيادة", "جنسية", "محل", "مكان", "إصدار", "صالحة", "لغاية", "انتهاء", "جواز", "سفر",
  ].map(plain)
);

export function labelCount(text) {
  const found = new Set();
  for (const word of wordsOf(text)) {
    const withoutThe = word.startsWith("ال") && word.length > 3 ? word.slice(2) : word;
    if (LABELS.has(word)) found.add(word);
    else if (LABELS.has(withoutThe)) found.add(withoutThe);
  }
  return found.size;
}

export function textTokens(text) {
  const tokens = new Set();
  for (const line of String(text).split("\n")) {
    if (isCodeLine(line)) continue;
    const words = wordsOf(line);
    for (let start = 0; start < words.length; start++) {
      let joined = "";
      for (let end = start; end < Math.min(words.length, start + 4); end++) {
        joined += words[end];
        if (joined.length > 20) break;
        if (joined.length >= 2) tokens.add(joined);
      }
    }
    for (const iso of datesIn(line)) tokens.add("D" + iso);
  }
  return [...tokens];
}

const LABEL_WORDS = Object.fromEntries(
  Object.entries({
    surname: ["SURNAME", "SURNAMES", "SUMAME", "FAMILY", "LAST", "NOM", "شهرة", "لقب", "عائلة", "كنية"],
    givenNames: ["GIVEN", "FIRST", "FORENAME", "FORENAMES", "PRENOM", "PRENOMS", "اسم"],
    name: ["NAME", "NAMES"],
    birth: ["BIRTH", "NAISSANCE", "ولادة", "ميلاد"],
    expiry: ["EXPIRY", "EXPIRES", "EXPIRATION", "VALID", "UNTIL", "VALABLE", "صالحة", "لغاية", "انتهاء", "صلاحية", "ينتهي"],
    issued: ["ISSUED", "ISSUE", "DELIVRE", "DELIVRANCE", "اصدار", "إصدار", "منح"],
    number: ["NO", "NUMBER", "NUM", "NR", "N", "رقم"],
    nationality: ["NATIONALITY", "NATIONALITE", "جنسية"],
    other: ["FATHER", "MOTHER", "FATHERS", "MOTHERS", "PLACE", "LIEU", "اب", "أب", "ام", "أم", "والد", "والدة", "محل", "مكان",
      "SEX", "GENDER", "وضع", "جنس", "سجل", "محافظة", "قضاء", "بلدة", "محلة", "طائفة", "مذهب"],
  }).map(([kind, words]) => [kind, new Set(words.map(plain))])
);
const FILLER_WORDS = new Set(["OF", "DATE", "THE", "DE", "DU", "CARD", "تاريخ", "حتى"].map(plain));

const ARABIC_LETTERS = /[؀-ۿ]/;

const ARABIC_STEMS = Object.fromEntries(Object.entries(LABEL_WORDS).map(([kind, words]) =>
  [kind, [...words].filter((word) => ARABIC_LETTERS.test(word) && word.length >= 3)]));

export function labelKinds(word) {
  const options = [word];
  if (word.startsWith("ال") && word.length > 3) options.push(word.slice(2));
  if (word.startsWith("ل") && word.length > 3 && ARABIC_LETTERS.test(word)) options.push(word.slice(1));
  const kinds = Object.keys(LABEL_WORDS).filter((kind) => options.some((option) => LABEL_WORDS[kind].has(option)));
  if (kinds.length === 0 && /^[A-Z]{5,}$/.test(word)) {
    for (const [kind, words] of Object.entries(LABEL_WORDS)) {
      for (const label of words) {
        if (!/^[A-Z]{5,}$/.test(label)) continue;
        const allowed = label.length >= 7 ? 2 : 1;
        if (Math.abs(label.length - word.length) <= allowed && distance(word, label) <= allowed) {
          kinds.push(kind);
          break;
        }
      }
    }
    return kinds;
  }
  if (kinds.length > 0 || !ARABIC_LETTERS.test(word) || word.length < 5) return kinds;
  for (const [kind, stems] of Object.entries(ARABIC_STEMS)) {
    const hit = stems.some((stem) => word.startsWith(stem) || word.startsWith("ال" + stem) ||
      (stem.length >= 4 && word.includes(stem)));
    if (hit) kinds.push(kind);
  }
  return kinds;
}

function lineInfo(line) {
  const words = String(line).replace(/\p{Cf}/gu, "").split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean)
    .map((raw) => ({ raw, plain: plain(raw) })).filter((word) => word.plain);
  for (const word of words) word.kinds = labelKinds(word.plain);
  return { text: line, words, kinds: new Set(words.flatMap((word) => word.kinds)) };
}

function nameIn(info) {
  const words = info.words
    .filter((word) => word.kinds.length === 0 && !FILLER_WORDS.has(word.plain) && /^\p{L}[\p{L}\p{M}]+$/u.test(word.raw))
    .map((word) => word.raw);
  const latin = words.filter((word) => /^[A-Za-zÀ-ÿ'-]+$/.test(word));
  const chosen = latin.length > 0 ? latin : words;
  return [...new Set(chosen)].join(" ").slice(0, 50);
}

function numberIn(info) {
  let best = "";
  let run = [];
  const close = () => {
    const joined = run.join("");
    if (/\d/.test(joined) && joined.length <= 20 && joined.length > best.length) best = joined;
    run = [];
  };
  for (const word of info.words) {
    const fits = /^[A-Z0-9]+$/.test(word.plain) && (/\d/.test(word.plain) || word.plain.length <= 3);
    if (word.kinds.length === 0 && fits) run.push(word.plain);
    else close();
  }
  close();
  return best;
}

const COUNTRY_NAMES = [
  ["LBN", ["LEBANON", "LEBANESE", "LIBAN", "LIBANAISE"], ["لبنان"]],
  ["SYR", ["SYRIA", "SYRIAN"], ["سوري"]],
  ["JOR", ["JORDAN", "JORDANIAN"], ["اردن"]],
  ["IRQ", ["IRAQ", "IRAQI"], ["عراق"]],
  ["EGY", ["EGYPT", "EGYPTIAN"], ["مصري", "مصر"]],
  ["SAU", ["SAUDI"], ["سعودي"]],
  ["ARE", ["EMIRATES"], ["امارات"]],
  ["PSE", ["PALESTINE", "PALESTINIAN"], ["فلسطين"]],
  ["KWT", ["KUWAIT", "KUWAITI"], ["كويت"]],
  ["QAT", ["QATAR", "QATARI"], ["قطر"]],
  ["BHR", ["BAHRAIN", "BAHRAINI"], ["بحرين"]],
  ["OMN", ["OMAN", "OMANI"], ["عمان"]],
  ["YEM", ["YEMEN", "YEMENI"], ["يمن"]],
  ["LBY", ["LIBYA", "LIBYAN"], ["ليبي"]],
  ["TUN", ["TUNISIA", "TUNISIAN", "TUNISIE"], ["تونس"]],
  ["DZA", ["ALGERIA", "ALGERIAN", "ALGERIE"], ["جزائر"]],
  ["MAR", ["MOROCCO", "MOROCCAN", "MAROC"], ["مغرب"]],
  ["SDN", ["SUDAN", "SUDANESE"], ["سودان"]],
  ["TUR", ["TURKEY", "TURKIYE", "TURKISH"], []],
  ["CYP", ["CYPRUS", "CYPRIOT"], []],
  ["GBR", ["KINGDOM"], []],
  ["USA", ["AMERICA"], []],
  ["CAN", ["CANADA", "CANADIAN"], []],
  ["DEU", ["GERMANY", "DEUTSCHLAND"], []],
  ["FRA", ["FRANCE", "FRANCAISE"], []],
];

function distance(a, b) {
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

const ARABIC_ADJECTIVES = [["LBN", "اللبنانية"], ["SYR", "السورية"], ["JOR", "الاردنية"], ["IRQ", "العراقية"], ["EGY", "المصرية"]]
  .map(([code, word]) => [code, plain(word)]);

export function countryIn(text) {
  const words = new Set(wordsOf(text));
  const joined = wordsOf(text).join(" ");
  for (const [code, latin, arabic] of COUNTRY_NAMES) {
    if (latin.some((name) => words.has(name)) || arabic.some((name) => joined.includes(plain(name)))) return code;
  }
  for (const word of words) {
    if (word.length < 6) continue;
    const hit = ARABIC_ADJECTIVES.find(([, adjective]) => distance(word, adjective) <= 1);
    if (hit) return hit[0];
  }
  return "";
}

const FRONT_LABELS = ["شهرة", "اسم", "لاسم", "ولادة", "SURNAME", "GIVEN", "BIRTH", "NAME"].map(plain);
const BACK_LABELS = ["جنس", "وضع", "عائلي", "سجل", "محافظة", "قضاء", "اصدار", "SEX", "ISSUE", "ISSUED", "REGISTRY", "MARITAL"].map(plain);

export function sideScores(text) {
  const front = new Set();
  const back = new Set();
  for (const word of wordsOf(text)) {
    const options = [word, word.startsWith("ال") && word.length > 3 ? word.slice(2) : word];
    for (const label of FRONT_LABELS) if (options.some((o) => o === label || (label.length >= 4 && o.includes(label)))) front.add(label);
    for (const label of BACK_LABELS) if (options.some((o) => o === label || (label.length >= 4 && o.includes(label)))) back.add(label);
  }
  return { front: front.size, back: back.size };
}

const EXTRA_LABELS = {
  fatherName: ["اسم الاب", "اسم الأب"],
  motherName: ["اسم الام وشهرتها", "اسم الأم وشهرتها", "اسم الام", "اسم الأم"],
  placeOfBirth: ["محل الولادة", "مكان الولادة", "PLACE OF BIRTH"],
  sex: ["الجنس", "SEX"],
  maritalStatus: ["الوضع العائلي"],
  registryNumber: ["رقم السجل"],
};

export function extraDetails(lines) {
  const found = {};
  for (const line of lines) {
    const flat = plain(line).replace(/\s+/g, " ").trim();
    for (const [field, labels] of Object.entries(EXTRA_LABELS)) {
      if (found[field]) continue;
      const label = labels.map((l) => plain(l)).sort((a, b) => b.length - a.length).find((l) => flat.includes(l));
      if (!label) continue;
      const labelWords = new Set(label.split(" "));
      const value = String(line).replace(/[:/|]/g, " ").split(/\s+/)
        .filter((word) => word && !labelWords.has(plain(word))).join(" ").trim();
      if (value && value.length <= 60) found[field] = value;
    }
  }
  return found;
}

export function guessDetails(text, documentType) {
  const lines = String(text).split("\n").filter((line) => line.trim() && !isCodeLine(line)).map(lineInfo);
  const details = { surname: "", givenNames: "", documentNumber: "", issuingCountry: "", nationality: "", dateOfBirth: "", expiryDate: "", issueDate: "" };
  const found = {};

  const valueOf = (index, read) => read(lines[index]) || (lines[index + 1] && lines[index + 1].kinds.size === 0 ? read(lines[index + 1]) : "");
  const firstDate = (info) => datesIn(info.text)[0] || "";

  lines.forEach((info, index) => {
    const has = (kind) => info.kinds.has(kind);
    if (has("other") && !has("birth")) return;
    if (has("surname") && !details.surname) details.surname = valueOf(index, nameIn);
    else if ((has("givenNames") || (has("name") && !has("surname"))) && !has("birth") && !details.givenNames) {
      details.givenNames = valueOf(index, nameIn);
    }
    const set = (field, value) => {
      if (value && !details[field]) {
        details[field] = value;
        found[field] = "label";
      }
    };
    if (has("birth") && !has("other")) set("dateOfBirth", valueOf(index, firstDate));
    if (has("expiry") && !has("issued")) set("expiryDate", valueOf(index, firstDate));
    if (has("issued") && !has("expiry") && !has("birth")) set("issueDate", valueOf(index, firstDate));
    if (has("number") && !has("birth") && !has("expiry") && !has("issued")) set("documentNumber", valueOf(index, numberIn));
    if (has("nationality") && !details.nationality) {
      const code = info.words.find((word) => word.kinds.length === 0 && /^[A-Z]{3}$/.test(word.plain));
      set("nationality", code ? code.plain : countryIn(info.text));
    }
  });
  for (const field of ["surname", "givenNames"]) if (details[field]) found[field] = "label";

  const thisYear = new Date().getFullYear();
  const todayText = new Date().toISOString().slice(0, 10);
  const allDates = [...new Set(lines.flatMap((info) => datesIn(info.text)))].sort();
  if (!details.dateOfBirth) {
    details.dateOfBirth = allDates.find((date) => Number(date.slice(0, 4)) >= thisYear - 120 && Number(date.slice(0, 4)) <= thisYear - 18) || "";
    if (details.dateOfBirth) found.dateOfBirth = "inferred";
  }
  if (!details.expiryDate) {
    details.expiryDate = allDates.find((date) => date > todayText && Number(date.slice(0, 4)) <= thisYear + 30) || "";
    if (details.expiryDate) found.expiryDate = "inferred";
  }

  const printedCountry = countryIn(text);
  details.issuingCountry = printedCountry || (documentType === "id_card" ? details.nationality : "");
  if (details.issuingCountry) found.issuingCountry = printedCountry ? "label" : "inferred";
  if (documentType === "id_card" && !details.nationality && details.issuingCountry) {
    details.nationality = details.issuingCountry;
    found.nationality = "inferred";
  }
  if (documentType === "driving_licence") {
    details.nationality = "";
    delete found.nationality;
  }
  const hasExpiryLabel = lines.some((info) => info.kinds.has("expiry"));
  Object.defineProperty(details, "found", { value: found, enumerable: false });
  Object.defineProperty(details, "hasExpiryLabel", { value: hasExpiryLabel, enumerable: false });
  return details;
}

export function lineKinds(text) {
  return lineInfo(text).kinds;
}

export function detailTokens(details) {
  const nameWords = (name) => wordsOf(name || "").filter((word) => word.length >= 2);
  const number = wordsOf(details.documentNumber || "").join("");
  return {
    surname: nameWords(details.surname),
    given_names: nameWords(details.givenNames),
    document_number: number ? [number] : [],
    date_of_birth: details.dateOfBirth ? ["D" + details.dateOfBirth] : [],
    expiry_date: details.expiryDate ? ["D" + details.expiryDate] : [],
  };
}
