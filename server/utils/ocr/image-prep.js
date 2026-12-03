import sharp from "sharp";

const TARGET_WIDTH = 2200;
const MAX_UPSCALE = 2.5;

export const QUALITY_LIMITS = {
  minShortSide: 500,
  minSharpness: 1.12,
  darkBrightness: 55,
  brightBrightness: 238,
  maxGlare: 0.08,
};

const LAPLACIAN = { width: 3, height: 3, kernel: [0, 1, 0, 1, -4, 1, 0, 1, 0], offset: 128 };
async function laplacianVariance(png) {
  const stats = await sharp(png).convolve(LAPLACIAN).stats();
  return stats.channels[0].stdev ** 2;
}

export async function measureQuality(buffer) {
  const image = sharp(buffer).rotate();
  const meta = await image.metadata();
  const portrait = (meta.orientation || 1) >= 5;
  const width = portrait ? meta.height : meta.width;
  const height = portrait ? meta.width : meta.height;

  const gray = sharp(buffer).rotate().resize({ width: 1000, withoutEnlargement: false }).grayscale();
  const stats = await gray.clone().stats();
  const brightness = stats.channels[0].mean;
  const contrast = stats.channels[0].stdev;
  const { data } = await gray.clone().raw().toBuffer({ resolveWithObject: true });
  let glare = 0;
  for (const value of data) if (value >= 252) glare++;
  const glareShare = brightness < 200 ? glare / data.length : 0;
  const grayPng = await gray.clone().png().toBuffer();
  const blurredPng = await sharp(grayPng).blur(1.2).png().toBuffer();
  const sharpness = (await laplacianVariance(grayPng)) / Math.max(await laplacianVariance(blurredPng), 1);

  const problems = [];
  if (Math.min(width, height) < QUALITY_LIMITS.minShortSide) problems.push("low-resolution");
  if (sharpness < QUALITY_LIMITS.minSharpness) problems.push("blurry");
  if (brightness < QUALITY_LIMITS.darkBrightness) problems.push("too-dark");
  if (brightness > QUALITY_LIMITS.brightBrightness && contrast < 22) problems.push("overexposed");
  if (glareShare > QUALITY_LIMITS.maxGlare) problems.push("glare");
  return {
    width, height,
    brightness: Math.round(brightness),
    contrast: Math.round(contrast),
    sharpness: Math.round(sharpness * 100) / 100,
    glare: Math.round(glareShare * 1000) / 1000,
    problems,
    ok: problems.length === 0,
  };
}

export async function textSharpness(buffer, boxes) {
  const meta = await sharp(buffer).metadata();
  const values = [];
  for (const box of boxes.slice(0, 12)) {
    const left = Math.max(0, Math.floor(box.x0));
    const top = Math.max(0, Math.floor(box.y0));
    const width = Math.min(meta.width - left, Math.ceil(box.x1 - box.x0));
    const height = Math.min(meta.height - top, Math.ceil(box.y1 - box.y0));
    if (width < 16 || height < 8) continue;
    const crop = await sharp(buffer).extract({ left, top, width, height }).grayscale().png().toBuffer();
    const blurred = await sharp(crop).blur(1.2).png().toBuffer();
    values.push((await laplacianVariance(crop)) / Math.max(await laplacianVariance(blurred), 1));
  }
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  return Math.round(values[Math.floor(values.length / 2)] * 100) / 100;
}

export async function estimateSkew(buffer) {
  const gray = await sharp(buffer).grayscale().resize({ width: 700 }).png().toBuffer();
  const { data, info } = await sharp(gray)
    .convolve({ width: 3, height: 3, kernel: [0, 1, 0, 1, -4, 1, 0, 1, 0], offset: 128 })
    .extractChannel(0).raw().toBuffer({ resolveWithObject: true });
  const points = [];
  for (let y = 1; y < info.height - 1; y++) {
    for (let x = 1; x < info.width - 1; x++) {
      if (Math.abs(data[y * info.width + x] - 128) > 40) points.push(x - info.width / 2, y - info.height / 2);
    }
  }
  if (points.length < 200) return 0;
  const score = (degrees) => {
    const radians = (degrees * Math.PI) / 180;
    const sin = Math.sin(radians);
    const cos = Math.cos(radians);
    const rows = new Float64Array(info.height * 2);
    for (let i = 0; i < points.length; i += 2) {
      const y = Math.round(points[i] * sin + points[i + 1] * cos + info.height);
      if (y >= 0 && y < rows.length) rows[y]++;
    }
    let total = 0;
    for (let i = 1; i < rows.length; i++) total += (rows[i] - rows[i - 1]) ** 2;
    return total;
  };
  let best = 0;
  let bestScore = score(0);
  for (let degrees = -8; degrees <= 8; degrees += 0.5) {
    const value = score(degrees);
    if (value > bestScore) { best = degrees; bestScore = value; }
  }
  for (let degrees = best - 0.4; degrees <= best + 0.4; degrees += 0.1) {
    const value = score(degrees);
    if (value > bestScore) { best = degrees; bestScore = value; }
  }
  return Math.abs(best) < 0.4 ? 0 : Math.round(best * 10) / 10;
}

export async function upright(buffer, angle = 0) {
  return sharp(buffer).rotate().rotate(angle).png().toBuffer();
}

export async function forOcr(buffer) {
  const meta = await sharp(buffer).metadata();
  const scale = Math.min(MAX_UPSCALE, TARGET_WIDTH / (meta.width || TARGET_WIDTH));
  const width = Math.round((meta.width || TARGET_WIDTH) * scale);
  const result = await sharp(buffer)
    .resize({ width, kernel: "lanczos3" })
    .grayscale()
    .normalize()
    .sharpen({ sigma: 0.8 })
    .png()
    .toBuffer({ resolveWithObject: true });
  return { buffer: result.data, width: result.info.width, height: result.info.height, scale };
}

export async function cropPng(buffer, box, targetHeight = 96) {
  const meta = await sharp(buffer).metadata();
  const left = Math.max(0, Math.floor(box.x0));
  const top = Math.max(0, Math.floor(box.y0));
  const width = Math.min(meta.width - left, Math.ceil(box.x1 - box.x0));
  const height = Math.min(meta.height - top, Math.ceil(box.y1 - box.y0));
  if (width < 4 || height < 4) return null;
  return sharp(buffer).extract({ left, top, width, height }).resize({ height: targetHeight })
    .extend({ top: 20, bottom: 20, left: 20, right: 20, background: "#ffffff" }).png().toBuffer();
}

export async function cropGray(buffer, box, targetHeight = 110) {
  const meta = await sharp(buffer).metadata();
  const left = Math.max(0, Math.floor(box.x0));
  const top = Math.max(0, Math.floor(box.y0));
  const width = Math.min(meta.width - left, Math.ceil(box.x1 - box.x0));
  const height = Math.min(meta.height - top, Math.ceil(box.y1 - box.y0));
  if (width < 4 || height < 4) return null;
  const { data, info } = await sharp(buffer)
    .extract({ left, top, width, height })
    .resize({ height: targetHeight })
    .grayscale()
    .normalize()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { pixels: data, width: info.width, height: info.height };
}
