import fs from "fs";
import path from "path";
import sharp from "sharp";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(root, "test", "fixtures", "id-documents", "lebanon-style");
fs.mkdirSync(OUT, { recursive: true });

const W = 1200;
const H = 760;
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

function row(label, value, y, valueSize = 34) {
  return `<text x="1120" y="${y}" text-anchor="end" font-family="Arial" font-size="24" fill="#4a5a6a">${esc(label)}</text>
    <text x="880" y="${y}" text-anchor="end" font-family="Arial" font-weight="bold" font-size="${valueSize}" fill="#111">${esc(value)}</text>`;
}

function card(rows, side) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f4f1e8"/><stop offset="1" stop-color="#e5ece6"/></linearGradient></defs>
  <rect width="${W}" height="${H}" rx="34" fill="url(#g)"/>
  <text x="1120" y="70" text-anchor="end" font-family="Arial" font-weight="bold" font-size="34" fill="#1d3a2a">الجمهورية اللبنانية</text>
  <text x="1120" y="108" text-anchor="end" font-family="Arial" font-size="22" fill="#3d5a4a">بطاقة هوية · ${side}</text>
  <text x="80" y="70" font-family="Arial" font-size="20" fill="#7a2222">SPECIMEN · SYNTHETIC TEST DATA · NOT A DOCUMENT</text>
  ${side === "الوجه" ? '<rect x="80" y="170" width="230" height="300" rx="10" fill="#b6c0c8"/>' : ""}
  ${rows}
  <text x="160" y="700" font-family="Arial" font-weight="bold" font-size="90" fill="#c03030" fill-opacity="0.16" transform="rotate(-12 300 650)">SPECIMEN</text>
</svg>`;
}

const PERSON = {
  surname: "تجربة", givenNames: "وردة", father: "سامي", mother: "ليلى اختبار",
  placeOfBirth: "مدينة الاختبار", dateOfBirth: "1995-04-12", documentNumber: "582190473016",
  sex: "أنثى", maritalStatus: "عزباء", registry: "45", issueDate: "2018-03-15",
  issuingCountry: "LBN", nationality: "LBN", expiryDate: "",
};

const front = card([
  row("الشهرة", PERSON.surname, 230),
  row("الاسم", PERSON.givenNames, 300),
  row("اسم الأب", PERSON.father, 370),
  row("اسم الأم وشهرتها", PERSON.mother, 440),
  row("محل الولادة", PERSON.placeOfBirth, 510),
  row("تاريخ الولادة", "١٩٩٥/٠٤/١٢", 580),
  row("رقم البطاقة", "٥٨٢١٩٠٤٧٣٠١٦", 650),
].join("\n"), "الوجه");

const back = card([
  row("الجنس", PERSON.sex, 230),
  row("الوضع العائلي", PERSON.maritalStatus, 300),
  row("رقم السجل", "٤٥", 370),
  row("المحافظة", "محافظة الاختبار", 440),
  row("القضاء", "قضاء الاختبار", 510),
  row("تاريخ الإصدار", "٢٠١٨/٠٣/١٥", 580),
].join("\n"), "الظهر");

async function photo(png, angle) {
  const rotated = await sharp(png).rotate(angle, { background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  const meta = await sharp(rotated).metadata();
  const bg = await sharp({ create: { width: meta.width + 260, height: meta.height + 220, channels: 3, background: { r: 92, g: 74, b: 58 } } })
    .composite([{ input: rotated, left: 130, top: 110 }])
    .png().toBuffer();
  return sharp(bg).blur(0.7).modulate({ brightness: 0.94 }).jpeg({ quality: 72 }).toBuffer();
}

const frontPng = await sharp(Buffer.from(front)).png().toBuffer();
const backPng = await sharp(Buffer.from(back)).png().toBuffer();
fs.writeFileSync(path.join(OUT, "front.png"), frontPng);
fs.writeFileSync(path.join(OUT, "back.png"), backPng);
fs.writeFileSync(path.join(OUT, "front-photo.jpg"), await photo(frontPng, 3.5));
fs.writeFileSync(path.join(OUT, "back-photo.jpg"), await photo(backPng, -2.5));
fs.writeFileSync(path.join(OUT, "truth.json"), JSON.stringify(PERSON, null, 2));
console.log("Synthetic Lebanese-style cards written to", OUT);
