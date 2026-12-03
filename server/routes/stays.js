import express from "express";
import * as staysController from "../controllers/stays.js";
import * as bookingsController from "../controllers/bookings.js";
import { isAuth, isAdmin, loadUser } from "../middleware/is-auth.js";
import { uploadImage } from "../middleware/upload-image.js";

const router = express.Router();

router.get("/", loadUser, staysController.listStays);
router.get("/:id", loadUser, staysController.getStay);
router.get("/:id/booked-dates", bookingsController.getBookedDates);

router.post("/", isAuth, isAdmin, uploadImage, staysController.createStay);
router.put("/:id", isAuth, isAdmin, uploadImage, staysController.updateStay);
router.delete("/:id", isAuth, isAdmin, staysController.deleteStay);

export default router;
