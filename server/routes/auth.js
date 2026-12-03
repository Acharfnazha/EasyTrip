import express from "express";
import * as authController from "../controllers/auth.js";
import * as googleController from "../controllers/google.js";
import { limitAttempts, limitCodeSends, limitLoginCodeGuesses, limitResetCodeGuesses } from "../middleware/limit-attempts.js";

const router = express.Router();

router.post("/register", limitAttempts, limitCodeSends, authController.register);

router.post("/login", limitAttempts, limitCodeSends, authController.login);
router.get("/pending-code", authController.getPendingCode);
router.post("/verify-code", limitAttempts, limitLoginCodeGuesses, authController.verifyCode);
router.post("/resend-code", limitCodeSends, authController.resendCode);

router.post("/forgot-password", limitAttempts, limitCodeSends, authController.forgotPassword);
router.get("/forgot-password", authController.getPendingReset);
router.post("/forgot-password/resend", limitCodeSends, authController.resendResetCode);
router.post("/reset-password", limitAttempts, limitResetCodeGuesses, authController.resetPassword);

router.get("/google", googleController.start);
router.get("/google/callback", googleController.callback);

router.post("/logout", authController.logout);
router.get("/me", authController.getMe);

export default router;
