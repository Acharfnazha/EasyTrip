import express from "express";
import * as inquiriesController from "../controllers/inquiries.js";
import { isAuth, loadUser } from "../middleware/is-auth.js";
import { limitMessages } from "../middleware/limit-attempts.js";

const router = express.Router();

router.post("/", limitMessages, loadUser, inquiriesController.sendInquiry);

router.get("/mine", isAuth, inquiriesController.getMyInquiries);

export default router;
