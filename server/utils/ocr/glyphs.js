export const GRID = 16;

export function otsu(pixels) {
  const histogram = new Array(256).fill(0);
  for (const value of pixels) histogram[value]++;
  const total = pixels.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * histogram[i];
  let sumBackground = 0;
  let weightBackground = 0;
  let best = 0;
  let threshold = 127;
  for (let i = 0; i < 256; i++) {
    weightBackground += histogram[i];
    if (weightBackground === 0) continue;
    const weightForeground = total - weightBackground;
    if (weightForeground === 0) break;
    sumBackground += i * histogram[i];
    const meanBackground = sumBackground / weightBackground;
    const meanForeground = (sum - sumBackground) / weightForeground;
    const between = weightBackground * weightForeground * (meanBackground - meanForeground) ** 2;
    if (between > best) {
      best = between;
      threshold = i;
    }
  }
  return threshold;
}

export function binarize(pixels) {
  const threshold = otsu(pixels);
  const ink = new Uint8Array(pixels.length);
  let dark = 0;
  for (let i = 0; i < pixels.length; i++) {
    if (pixels[i] <= threshold) {
      ink[i] = 1;
      dark++;
    }
  }
  if (dark > pixels.length / 2) for (let i = 0; i < ink.length; i++) ink[i] = 1 - ink[i];
  return ink;
}

export function components(ink, width, height) {
  const seen = new Uint8Array(ink.length);
  const found = [];
  const stack = [];
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start] || seen[start]) continue;
    const shape = { x0: width, y0: height, x1: 0, y1: 0, area: 0, pixels: [] };
    stack.push(start);
    seen[start] = 1;
    while (stack.length) {
      const index = stack.pop();
      const x = index % width;
      const y = (index - x) / width;
      shape.pixels.push(index);
      shape.area++;
      if (x < shape.x0) shape.x0 = x;
      if (x > shape.x1) shape.x1 = x;
      if (y < shape.y0) shape.y0 = y;
      if (y > shape.y1) shape.y1 = y;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const next = ny * width + nx;
          if (ink[next] && !seen[next]) {
            seen[next] = 1;
            stack.push(next);
          }
        }
      }
    }
    found.push(shape);
  }
  return found;
}

export function featureGrid(shape, width) {
  const w = shape.x1 - shape.x0 + 1;
  const h = shape.y1 - shape.y0 + 1;
  const side = Math.max(w, h);
  const offsetX = (side - w) / 2;
  const offsetY = (side - h) / 2;
  const grid = new Float32Array(GRID * GRID);
  const counts = new Float32Array(GRID * GRID);
  const cell = side / GRID;
  for (let gy = 0; gy < GRID; gy++) for (let gx = 0; gx < GRID; gx++) counts[gy * GRID + gx] = Math.max(cell * cell, 1);
  for (const index of shape.pixels) {
    const x = (index % width) - shape.x0 + offsetX;
    const y = Math.floor(index / width) - shape.y0 + offsetY;
    const gx = Math.min(GRID - 1, Math.floor(x / cell));
    const gy = Math.min(GRID - 1, Math.floor(y / cell));
    grid[gy * GRID + gx] += 1;
  }
  for (let i = 0; i < grid.length; i++) grid[i] = Math.min(grid[i] / counts[i], 1);
  return Array.from(grid, (value) => Math.round(value * 100) / 100);
}

export function similarity(a, b) {
  const n = a.length;
  let meanA = 0;
  let meanB = 0;
  for (let i = 0; i < n; i++) { meanA += a[i]; meanB += b[i]; }
  meanA /= n;
  meanB /= n;
  let top = 0;
  let sa = 0;
  let sb = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    top += da * db;
    sa += da * da;
    sb += db * db;
  }
  return sa === 0 || sb === 0 ? 0 : top / Math.sqrt(sa * sb);
}
