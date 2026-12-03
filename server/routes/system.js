import express from "express";
import * as systemController from "../controllers/system.js";

const router = express.Router();

router.get("/health", systemController.health);
router.get("/cron/daily", systemController.dailyJobs);

export default router;
