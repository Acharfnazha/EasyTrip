import express from "express";
import * as adminController from "../controllers/admin.js";
import * as inquiriesController from "../controllers/inquiries.js";
import * as bookingsController from "../controllers/bookings.js";
import * as ticketsController from "../controllers/tickets.js";
import * as creditController from "../controllers/credit.js";
import * as accountsController from "../controllers/accounts.js";
import * as verificationsController from "../controllers/verifications.js";
import * as destinationsController from "../controllers/destinations.js";
import * as discountsController from "../controllers/discounts.js";
import * as businessController from "../controllers/admin-business.js";
import { isAuth, isAdmin } from "../middleware/is-auth.js";
import { limitMoneyActions } from "../middleware/limit-attempts.js";

const router = express.Router();

router.use(isAuth, isAdmin);

router.get("/stats", adminController.getStats);
router.get("/overview", adminController.getOverview);

router.get("/database", adminController.listTables);
router.get("/database/:table", adminController.getTable);

router.get("/inquiries", inquiriesController.listInquiries);
router.get("/inquiries/:id", inquiriesController.getInquiry);
router.post("/inquiries/:id/replies", inquiriesController.replyToInquiry);
router.patch("/inquiries/:id", inquiriesController.changeInquiryStatus);
router.delete("/inquiries/:id", inquiriesController.deleteInquiry);

router.get("/bookings", bookingsController.listBookings);
router.patch("/bookings/:id", limitMoneyActions, bookingsController.changeBookingStatus);
router.get("/tickets", ticketsController.listTickets);
router.patch("/tickets/:id", limitMoneyActions, ticketsController.changeTicketStatus);

router.get("/users", creditController.listUsers);
router.get("/users/:id/credit", creditController.getUserCredit);
router.post("/users/:id/credit", limitMoneyActions, creditController.changeUserCredit);
router.patch("/users/:id", accountsController.changeRole);
router.patch("/users/:id/status", accountsController.changeStatus);
router.delete("/users/:id", accountsController.deleteAccount);

router.get("/verifications/:userId/document", verificationsController.getDocumentPhoto);
router.get("/verifications", verificationsController.listVerifications);
router.get("/verifications/:userId", verificationsController.getVerification);
router.get("/verifications/:userId/selfie", verificationsController.getSelfie);
router.post("/verifications/:userId", verificationsController.decideVerification);

router.get("/providers", businessController.listProviders);
router.get("/providers/:userId", businessController.getProvider);
router.post("/providers/:userId/decision", businessController.decideProvider);

router.get("/finance/ledger", creditController.listLedger);
router.get("/withdrawals", businessController.listWithdrawals);
router.patch("/withdrawals/:id", limitMoneyActions, businessController.changeWithdrawal);

router.get("/emails", businessController.listEmails);
router.post("/emails/:id/retry", businessController.retryFailedEmail);
router.post("/emails/process", businessController.runOutbox);
router.get("/audit", businessController.listAudit);

router.get("/destinations", destinationsController.listForAdmin);
router.post("/destinations", destinationsController.createDestination);
router.put("/destinations/:id", destinationsController.updateDestination);
router.delete("/destinations/:id", destinationsController.deleteDestination);

router.get("/discounts", discountsController.listDiscounts);
router.post("/discounts", discountsController.createDiscount);
router.put("/discounts/:id", discountsController.updateDiscount);
router.delete("/discounts/:id", discountsController.deleteDiscount);

export default router;
