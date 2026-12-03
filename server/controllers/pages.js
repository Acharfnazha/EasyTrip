import fs from "fs";
import path from "path";

import rootDir from "../utils/path.js";

export const viewsDir = path.join(rootDir, "views");

const PAGES = new Set(
  fs.readdirSync(viewsDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ejs"))
    .map((entry) => entry.name.slice(0, -".ejs".length))
);

function cleanUrl(page, originalUrl) {
  const queryStart = originalUrl.indexOf("?");
  const query = queryStart === -1 ? "" : originalUrl.slice(queryStart);
  return (page === "index" ? "/" : "/" + page) + query;
}

export function redirectToCleanUrl(req, res, next) {
  if (!PAGES.has(req.params.page)) return next();
  res.redirect(301, cleanUrl(req.params.page, req.originalUrl));
}

export function showPage(req, res, next) {
  const page = req.params.page ?? "index";
  if (!PAGES.has(page)) return next();
  if (req.params.page === "index" || (req.path.length > 1 && req.path.endsWith("/"))) {
    return res.redirect(301, cleanUrl(page, req.originalUrl));
  }
  res.render(page);
}
