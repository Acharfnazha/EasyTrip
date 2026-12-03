import sharp from "sharp";

const EDITORS = /photoshop|gimp|canva|snapseed|picsart|lightroom|pixelmator|affinity|paint\.net|facetune|remini|meitu|fotor|polarr|illustrator|inkscape/i;
const SCREENS = new Set(["1920x1080", "1080x1920", "1366x768", "1440x900", "1536x864", "2560x1440", "1280x720", "750x1334",
  "1170x2532", "1179x2556", "1284x2778", "1290x2796", "1080x2400", "1080x2340", "828x1792", "1125x2436", "1242x2688"]);

function exifTags(exif) {
  const tags = {};
  if (!exif || exif.length < 14) return tags;
  let start = exif.indexOf("Exif\0\0") === 0 ? 6 : 0;
  const little = exif.toString("ascii", start, start + 2) === "II";
  const u16 = (offset) => (little ? exif.readUInt16LE(offset) : exif.readUInt16BE(offset));
  const u32 = (offset) => (little ? exif.readUInt32LE(offset) : exif.readUInt32BE(offset));
  try {
    const ifd = start + u32(start + 4);
    const count = u16(ifd);
    for (let i = 0; i < count; i++) {
      const entry = ifd + 2 + i * 12;
      const tag = u16(entry);
      const type = u16(entry + 2);
      const length = u32(entry + 4);
      if (type !== 2 || ![0x010f, 0x0110, 0x0131].includes(tag)) continue;
      const valueOffset = length > 4 ? start + u32(entry + 8) : entry + 8;
      const text = exif.toString("latin1", valueOffset, valueOffset + length).replace(/\0+$/, "").trim();
      tags[{ 0x010f: "make", 0x0110: "model", 0x0131: "software" }[tag]] = text.slice(0, 80);
    }
  } catch {
  }
  return tags;
}

export async function documentIndicators(buffer) {
  const meta = await sharp(buffer).metadata();
  const tags = exifTags(meta.exif);
  const signs = [];
  if (tags.software && EDITORS.test(tags.software)) signs.push(`The photo's metadata names editing software (${tags.software}).`);
  if (!tags.make && !tags.model) signs.push("The photo has no camera information (it may be a screenshot, a download or an exported image).");
  if (SCREENS.has(`${meta.width}x${meta.height}`)) signs.push(`The image is exactly ${meta.width}x${meta.height}, a common screen size (it may be a screenshot).`);
  if (Math.min(meta.width, meta.height) < 600) signs.push("The image is small for a document photo (it may be a photo of a photo, or resized).");
  return {
    format: meta.format,
    width: meta.width,
    height: meta.height,
    camera: [tags.make, tags.model].filter(Boolean).join(" ") || null,
    software: tags.software || null,
    signs,
  };
}
