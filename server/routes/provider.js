import express from "express";
import * as providerController from "../controllers/provider.js";
import { isAuth, isProviderAccount, isApprovedProvider } from "../middleware/is-auth.js";
import { uploadImage } from "../middleware/upload-image.js";
import { limitMoneyActions } from "../middleware/limit-attempts.js";

const router = express.Router();
router.use(isAuth);

router.post("/apply", providerController.becomeProvider);

router.get("/me", isProviderAccount, providerController.getMe);
router.put("/profile", isProviderAccount, providerController.saveProfile);

router.get("/listings", isApprovedProvider, providerController.listListings);
router.post("/listings", isApprovedProvider, uploadImage, providerController.createListing);
router.put("/listings/:id", isApprovedProvider, uploadImage, providerController.updateListing);
router.delete("/listings/:id", isApprovedProvider, providerController.deleteListing);

router.get("/bookings", isApprovedProvider, providerController.listBookings);
router.patch("/bookings/:id", isApprovedProvider, limitMoneyActions, providerController.decideBooking);

router.get("/wallet", isApprovedProvider, providerController.getWallet);
router.post("/withdrawals", isApprovedProvider, limitMoneyActions, providerController.requestWithdrawal);
router.post("/withdrawals/:id/cancel", isApprovedProvider, limitMoneyActions, providerController.cancelWithdrawal);

export default router;
