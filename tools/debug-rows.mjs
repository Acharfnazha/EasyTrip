import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { readText } from "../server/utils/ocr/paddle.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const name of process.argv.slice(2)) {
  const { lines } = await readText(fs.readFileSync(path.join(root, "test", "fixtures", "id-documents", name)));
  console.log("==", name);
  for (const line of lines) {
    console.log(`${line.confidence.toFixed(2)} ${line.alternate ? "alt " : "    "}x${Math.round(line.x0)}-${Math.round(line.x1)} y${Math.round(line.y0)}-${Math.round(line.y1)} ${JSON.stringify(line.text)}`);
  }
}
