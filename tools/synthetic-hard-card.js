import sharp from "sharp";

const W = 1280;
const H = 755;
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const arabicDigits = (s) => s.replace(/\d/g, (d) => "٠١٢٣٤٥٦٧٨٩"[d]);

export const HARD_CARD = {
  surname: "تجربة", givenNames: "وردة", father: "سامي", mother: "ليلى اختبار", placeOfBirth: "مدينة الاختبار",
  dateOfBirth: "1995-04-12", documentNumber: "582190473016",
};

export async function hardCard({ number = HARD_CARD.documentNumber, tilt = 0 } = {}) {
  const waves = [];
  for (let i = 0; i < 70; i++) {
    const y = 20 + i * 11;
    waves.push(`<path d="M0 ${y} Q 160 ${y - 9} 320 ${y} T 640 ${y} T 960 ${y} T 1280 ${y}" stroke="${i % 2 ? "#c9b48f" : "#9fc2b4"}" stroke-width="1.2" fill="none" opacity="0.7"/>`);
  }
  const row = (label, value, y) => `<text x="1150" y="${y}" text-anchor="end" font-family="Arial" font-size="30" fill="#222">${esc(label)} ${esc(value)}</text>`;
  const [y, m, d] = HARD_CARD.dateOfBirth.split("-");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
  <rect width="${W}" height="${H}" fill="#efe9da"/>
  ${waves.join("")}
  <text x="1150" y="90" text-anchor="end" font-family="Arial" font-weight="bold" font-size="44" fill="#1d3a2a">الجمهورية اللبنانية</text>
  <text x="640" y="160" text-anchor="middle" font-family="Arial" font-size="36" fill="#1d3a2a">بطاقة هوية</text>
  <text x="60" y="60" font-family="Arial" font-size="18" fill="#7a2222">SPECIMEN · SYNTHETIC TEST DATA</text>
  <rect x="70" y="200" width="250" height="320" rx="8" fill="#b6c0c8"/>
  ${row("الاسم:", HARD_CARD.givenNames, 225)}
  ${row("الشهرة:", HARD_CARD.surname, 280)}
  ${row("اسم الاب:", HARD_CARD.father, 335)}
  ${row("اسم الام وشهرتها:", HARD_CARD.mother, 390)}
  ${row("محل الولادة:", HARD_CARD.placeOfBirth, 455)}
  <text x="1150" y="520" text-anchor="end" font-family="Arial" font-size="30" fill="#222">تاريخ الولادة: ${arabicDigits(`${y}/${m}/${d}`)}</text>
  <text x="760" y="610" text-anchor="middle" font-family="Arial" font-size="34" fill="#333" letter-spacing="2">${arabicDigits(number)}</text>
</svg>`;
  let image = sharp(Buffer.from(svg)).png();
  if (tilt) image = sharp(await image.toBuffer()).rotate(tilt, { background: "#5c4a3a" }).resize(W, H, { fit: "fill" });
  return sharp(await image.toBuffer()).blur(0.6).jpeg({ quality: 80 }).toBuffer();
}
