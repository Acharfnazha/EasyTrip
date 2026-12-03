import express from "express";

import * as pagesController from "../controllers/pages.js";

const router = express.Router();

router.get("/", pagesController.showPage);
router.get("/:page.html", pagesController.redirectToCleanUrl);
router.get("/:page", pagesController.showPage);

export default router;
