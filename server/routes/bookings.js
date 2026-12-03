import express from "express";
import * as bookingsController from "../controllers/bookings.js";
import * as ticketsController from "../controllers/tickets.js";
import * as creditController from "../controllers/credit.js";
import * as searchController from "../controllers/search.js";
import { isAuth, loadUser } from "../middleware/is-auth.js";
import { limitMoneyActions, limitSearch } from "../middleware/limit-attempts.js";

export const bookingRoutes = express.Router();
bookingRoutes.post("/", isAuth, limitMoneyActions, bookingsController.createBooking);
bookingRoutes.get("/mine", isAuth, bookingsController.getMyBookings);
bookingRoutes.post("/:id/cancel", isAuth, limitMoneyActions, bookingsController.cancelMyBooking);
bookingRoutes.post("/:id/review", isAuth, bookingsController.reviewBooking);

export const ticketRoutes = express.Router();
ticketRoutes.get("/fares", loadUser, ticketsController.getFares);
ticketRoutes.post("/", isAuth, limitMoneyActions, ticketsController.createTicket);
ticketRoutes.get("/mine", isAuth, ticketsController.getMyTickets);
ticketRoutes.post("/:id/cancel", isAuth, limitMoneyActions, ticketsController.cancelMyTicket);

export const creditRoutes = express.Router();
creditRoutes.get("/mine", isAuth, creditController.getMyCredit);

export const invoiceRoutes = express.Router();
invoiceRoutes.get("/:id/pdf", isAuth, bookingsController.downloadInvoice);

export const searchRoutes = express.Router();
searchRoutes.get("/", limitSearch, searchController.search);
