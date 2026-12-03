import { test } from "node:test";
import assert from "node:assert/strict";
import { FARES, ticketPrice } from "../server/utils/fares.js";
import { money } from "../server/utils/money.js";
import { buildNotice, canGetEmail } from "../server/utils/mailer.js";
import { write } from "../server/utils/notices.js";
import { isoDate, today } from "../server/validators/common.js";
import { checkBooking, checkBookingStatus, nightsBetween, MAX_NIGHTS } from "../server/validators/bookings.js";
import { checkTicket } from "../server/validators/tickets.js";
import { checkCreditChange, MAX_CHANGE } from "../server/validators/credit.js";

function inDays(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return isoDate(date);
}

test("money is written without cents for a whole amount, and with two for the rest", () => {
  assert.equal(money("560.00"), "$560");
  assert.equal(money("1000.50"), "$1,000.50");
  assert.equal(money(0), "$0");
});

test("a ticket's price is the fare for every traveler, twice for a round trip", () => {
  assert.equal(ticketPrice("flight", "economy", 1, false), FARES.flight.economy);
  assert.equal(ticketPrice("flight", "economy", 2, true), FARES.flight.economy * 4);
  assert.equal(ticketPrice("bus", "standard", 3, false), FARES.bus.standard * 3);
});

test("a class that the transport doesn't have has no price", () => {
  assert.equal(ticketPrice("bus", "business", 1, false), null);
  assert.equal(ticketPrice("train", "economy", 1, false), null);
  assert.equal(ticketPrice("boat", "standard", 1, false), null);
});

test("nights are counted between two days", () => {
  assert.equal(nightsBetween("2027-01-18", "2027-01-20"), 2);
  assert.equal(nightsBetween("2027-03-27", "2027-03-29"), 2);
  assert.equal(nightsBetween("2027-01-20", "2027-01-20"), 0);
});

test("a correct booking passes, and its nights are worked out", () => {
  const { data, errors } = checkBooking({ accId: 28, startDate: inDays(10), endDate: inDays(13), travelers: "2" });
  assert.deepEqual(errors, {});
  assert.equal(data.nights, 3);
  assert.equal(data.accId, 28);
  assert.equal(data.travelers, 2);
});

test("a booking can start today, but not yesterday", () => {
  assert.equal(checkBooking({ accId: 1, startDate: today(), endDate: inDays(1), travelers: 1 }).errors.startDate, undefined);
  assert.ok(checkBooking({ accId: 1, startDate: inDays(-1), endDate: inDays(1), travelers: 1 }).errors.startDate);
});

test("a booking needs a check-out after the check-in, and at most 30 nights", () => {
  assert.ok(checkBooking({ accId: 1, startDate: inDays(5), endDate: inDays(5), travelers: 1 }).errors.endDate);
  assert.ok(checkBooking({ accId: 1, startDate: inDays(5), endDate: inDays(4), travelers: 1 }).errors.endDate);
  assert.ok(checkBooking({ accId: 1, startDate: inDays(5), endDate: inDays(5 + MAX_NIGHTS + 1), travelers: 1 }).errors.endDate);
  assert.equal(checkBooking({ accId: 1, startDate: inDays(5), endDate: inDays(5 + MAX_NIGHTS), travelers: 1 }).errors.endDate, undefined);
});

test("a booking refuses dates that don't exist, more than a year ahead, and 0 or 10 travelers", () => {
  assert.ok(checkBooking({ accId: 1, startDate: "2027-02-30", endDate: "2027-03-02", travelers: 1 }).errors.startDate);
  assert.ok(checkBooking({ accId: 1, startDate: inDays(400), endDate: inDays(402), travelers: 1 }).errors.startDate);
  assert.ok(checkBooking({ accId: 1, startDate: inDays(5), endDate: inDays(6), travelers: 0 }).errors.travelers);
  assert.ok(checkBooking({ accId: 1, startDate: inDays(5), endDate: inDays(6), travelers: 10 }).errors.travelers);
});

test("a booking ignores a price sent by the browser", () => {
  const { data } = checkBooking({ accId: 1, startDate: inDays(5), endDate: inDays(6), travelers: 1, total: 1, price: 0 });
  assert.equal("total" in data, false);
  assert.equal("price" in data, false);
});

test("the admin can only choose confirmed or cancelled", () => {
  assert.deepEqual(checkBookingStatus({ status: "confirmed" }).errors, {});
  assert.deepEqual(checkBookingStatus({ status: "cancelled" }).errors, {});
  assert.ok(checkBookingStatus({ status: "pending" }).errors.status);
  assert.ok(checkBookingStatus({}).errors.status);
});

const FLIGHT = {
  type: "flight", origin: "Beirut", destination: "Paris", tripType: "round",
  departDate: inDays(20), returnDate: inDays(30), travelers: 2, seatClass: "economy",
};

test("a correct ticket passes", () => {
  const { data, errors } = checkTicket(FLIGHT);
  assert.deepEqual(errors, {});
  assert.equal(data.travelers, 2);
});

test("a one-way ticket has no return date, even when one is sent", () => {
  const { data, errors } = checkTicket({ ...FLIGHT, tripType: "oneway" });
  assert.deepEqual(errors, {});
  assert.equal(data.returnDate, null);
});

test("a round trip needs a return on or after the departure", () => {
  assert.ok(checkTicket({ ...FLIGHT, returnDate: "" }).errors.returnDate);
  assert.ok(checkTicket({ ...FLIGHT, returnDate: inDays(19) }).errors.returnDate);
  assert.deepEqual(checkTicket({ ...FLIGHT, returnDate: FLIGHT.departDate }).errors, {});
});

test("the two places of a ticket must be different, whatever the capitals and accents", () => {
  assert.ok(checkTicket({ ...FLIGHT, destination: "beirut" }).errors.destination);
  assert.ok(checkTicket({ ...FLIGHT, origin: "Göreme", destination: " goreme " }).errors.destination);
});

test("the class must be one that the transport has", () => {
  assert.ok(checkTicket({ ...FLIGHT, type: "bus" }).errors.seatClass);
  assert.deepEqual(checkTicket({ ...FLIGHT, type: "bus", seatClass: "premium" }).errors, {});
  assert.ok(checkTicket({ ...FLIGHT, type: "train", seatClass: "business" }).errors.seatClass);
  assert.ok(checkTicket({ ...FLIGHT, type: "boat" }).errors.type);
});

test("a ticket can't leave in the past", () => {
  assert.ok(checkTicket({ ...FLIGHT, departDate: inDays(-1) }).errors.departDate);
});

test("credit amounts are digits with at most two decimals", () => {
  for (const amount of ["200", "49.9", "49.99", "0.5", 200]) {
    assert.deepEqual(checkCreditChange({ action: "add", amount: amount }).errors, {}, String(amount));
  }
  for (const amount of ["", "-5", "0", "0.00", "1e3", "5.999", "12,50", "abc", String(MAX_CHANGE + 1)]) {
    assert.ok(checkCreditChange({ action: "add", amount: amount }).errors.amount, amount);
  }
});

test("a credit change is add or remove, with a note of 255 characters at most", () => {
  assert.ok(checkCreditChange({ action: "give", amount: "5" }).errors.action);
  assert.deepEqual(checkCreditChange({ action: "remove", amount: "5", note: "  Too   much  " }).data.note, "Too much");
  assert.ok(checkCreditChange({ action: "add", amount: "5", note: "x".repeat(256) }).errors.note);
});

const BOOKING = {
  email: "lara@gmail.com", first_name: "Lara", last_name: "Haddad",
  stay_name: "Mountain Top Cabin", dest_name: "Faraya", country: "Lebanon",
  start_date: "2027-01-18", end_date: "2027-01-20", nights: 2, travelers: 2, total_price: "560.00",
};
const TICKET = {
  email: "lara@gmail.com", first_name: "Lara", last_name: "Haddad",
  type: "flight", origin: "Beirut", destination: "Paris", depart_date: "2027-03-01",
  return_date: "2027-03-10", travelers: 2, seat_class: "economy", total_price: "880.00",
};

test("a booking request emails the customer (funds reserved) and whoever confirms it", () => {
  const emails = write.reservationRequested("stay", { ...BOOKING, reference: "ETB-TEST-0001", user_id: 2, payment_status: "held", status: "pending" }, "440.00", null);
  assert.equal(emails.length, 2);
  const [to, notice] = emails[0];
  assert.equal(to, "lara@gmail.com");
  assert.match(notice.subject, /Booking Request Received — Mountain Top Cabin/);
  assert.ok(notice.lines.some((line) => line.includes("560.00 USD") && line.includes("reserved") && line.includes("440.00 USD")));
  assert.deepEqual(notice.details.find(([label]) => label === "Check-in"), ["Check-in", "18 Jan 2027"]);
  assert.match(emails[1][1].subject, /New booking request to confirm/);
  const provider = write.reservationRequested("stay", { ...BOOKING, reference: "ETB-TEST-0001" }, "440.00", { email: "owner@gmail.com", first_name: "Sami" });
  assert.equal(provider[1][0], "owner@gmail.com");
});

test("the booking confirmation uses the required subject, attaches the invoice, and shows only relevant fields", () => {
  const stay = { ...BOOKING, reference: "ETB-TEST-0002", user_id: 2, payment_status: "captured", status: "confirmed", check_in_time: "14:00" };
  const [[, notice, options]] = write.reservationConfirmed("stay", stay, { invoice_id: 7, invoice_number: "INV-2026-000007" });
  assert.equal(notice.subject, "Booking Confirmed — Get Ready for Your Next Experience!");
  assert.equal(notice.lines[0], "Great news! Your booking with EasyTrip has been successfully confirmed.");
  assert.deepEqual(notice.details.find(([label]) => label === "Check-in"), ["Check-in", "18 Jan 2027, 14:00"]);
  assert.deepEqual(notice.details.find(([label]) => label === "Payment status"), ["Payment status", "Paid from wallet"]);
  assert.equal(notice.details.some(([label]) => label === "Departure"), false, "no ticket field on a stay");
  assert.deepEqual(options.attachments, [{ kind: "invoice", invoiceId: 7 }]);
  assert.equal(options.dedupeKey, "stay-confirmed:ETB-TEST-0002");
  const ticket = write.reservationConfirmed("ticket", { ...TICKET, reference: "ETT-TEST-0001", payment_status: "captured", status: "confirmed" }, null)[0][1];
  assert.deepEqual(ticket.details.find(([label]) => label === "Return"), ["Return", "10 Mar 2027"]);
  assert.equal(ticket.details.some(([label]) => label === "Check-in"), false, "no stay field on a ticket");
  const oneWay = write.reservationConfirmed("ticket", { ...TICKET, return_date: null }, null)[0][1];
  assert.equal(oneWay.details.some(([label]) => label === "Return"), false);
});

test("a rejected or cancelled reservation says whether the funds were released or refunded", () => {
  const released = write.reservationClosed("stay", BOOKING, { paymentStatus: "released", amount: "560.00" }, "rejected")[0][1];
  assert.ok(released.lines.some((line) => line.includes("560.00 USD reserved in your wallet has been released")));
  const refunded = write.reservationClosed("stay", BOOKING, { paymentStatus: "refunded", amount: "560.00" }, "customer")[0][1];
  assert.ok(refunded.lines.some((line) => line.includes("refund of 560.00 USD")));
  assert.match(refunded.lines[0], /as you requested/);
  const unpaid = write.reservationClosed("ticket", TICKET, { paymentStatus: "unpaid", amount: "0.00" }, "team")[0][1];
  assert.ok(unpaid.lines.includes("No payment was taken for this reservation."));
});

test("the deposit confirmation uses the required subject and details", () => {
  const [[, notice, options]] = write.depositConfirmed({ email: "lara@gmail.com", first_name: "Lara", user_id: 2 },
    { reference: "ETD-TEST-0001", amount: "200", balanceAfter: "640.00", createdAt: new Date("2026-11-28T10:00:00Z") });
  assert.equal(notice.subject, "Your EasyTrip Wallet Has Been Successfully Credited");
  assert.equal(notice.lines[0], "We are pleased to confirm that a deposit of 200.00 USD has been successfully credited to your EasyTrip wallet.");
  assert.deepEqual(notice.details.slice(0, 3), [["Transaction Reference", "ETD-TEST-0001"], ["Deposit Amount", "200.00 USD"], ["Available Balance", "640.00 USD"]]);
  assert.equal(options.dedupeKey, "deposit:ETD-TEST-0001");
});

test("a withdrawal request is clearly not a payment; the completion email is sent separately", () => {
  const user = { email: "owner@gmail.com", first_name: "Sami", last_name: "K", user_id: 9 };
  const withdrawal = { reference: "ETW-TEST-0001", amount: "250.00", payout_method: "bank_transfer", external_reference: "TR-1", completed_at: new Date() };
  const requested = write.withdrawalRequested(user, withdrawal)[0][1];
  assert.ok(requested.lines.some((line) => line.includes("The payment has not been made yet")));
  const done = write.withdrawalCompleted(user, withdrawal, "100.00")[0][1];
  assert.equal(done.subject, "Your EasyTrip Withdrawal Has Been Successfully Processed");
  assert.deepEqual(done.details.find(([label]) => label === "Remaining Available Balance"), ["Remaining Available Balance", "100.00 USD"]);
});

test("the reminder and the feedback request are written once per reservation", () => {
  const reminder = write.reservationReminder("stay", { ...BOOKING, reference: "ETB-R" })[0];
  assert.match(reminder[1].subject, /Reminder/);
  assert.equal(reminder[2].dedupeKey, "stay-reminder:ETB-R");
  const feedback = write.feedbackRequest("stay", { ...BOOKING, reference: "ETB-R" })[0];
  assert.equal(feedback[1].subject, "How Was Your EasyTrip Experience?");
  assert.match(feedback[1].button.url, /review=ETB-R/);
  assert.equal(feedback[2].dedupeKey, "stay-feedback:ETB-R");
});

test("text from a form is escaped in the email's HTML, and left as it is in the text version", () => {
  const email = buildNotice({
    subject: "Test", greeting: "Hello <b>Lara</b>,", lines: ["Tom & Jerry"], details: [["Note", '<script>alert("x")</script>']],
  });
  assert.ok(email.html.includes("Hello &lt;b&gt;Lara&lt;/b&gt;,"));
  assert.ok(email.text.includes("The EasyTrip Team"), "every email signs off");
  assert.ok(email.html.includes("cid:easytrip-logo"), "the logo is embedded");
  assert.ok(email.html.includes("Tom &amp; Jerry"));
  assert.equal(email.html.includes("<script>"), false);
  assert.ok(email.text.includes("Hello <b>Lara</b>,"));
});

test("no email goes to a test address", () => {
  for (const address of ["lara.haddad@example.com", "a@mail.example.org", "b@site.test", "c@localhost"]) {
    assert.equal(canGetEmail(address), false, address);
  }
  for (const address of ["someone@gmail.com", "x@myexample.com", "y@contest.com"]) {
    assert.equal(canGetEmail(address), true, address);
  }
});
