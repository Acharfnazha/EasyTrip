import fs from "fs";
import path from "path";

import rootDir from "../utils/path.js";

export const viewsDir = path.join(rootDir, "views");

const PAGES = new Set(
  fs.readdirSync(viewsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ejs"))
    .map((entry) => entry.name.slice(0, -".ejs".length))
);

export function showPage(req, res, next) {
  const page = req.params.page ?? "index";
  if (!PAGES.has(page)) return next();
  res.render(page);
}
