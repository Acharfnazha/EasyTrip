import config from "../config.js";
import { TEAM_ADDRESS } from "./mailer.js";
import { enqueueQuietly } from "./outbox.js";

const SITE = config.siteUrl;
const ACCOUNT_PAGE = SITE + "/account.html";
const PROVIDER_PAGE = SITE + "/provider.html";
const ADMIN_PAGE = SITE + "/admin.html";
const CONTACT_PAGE = SITE + "/contact.html";
const CURRENCY = config.currency;

export function amount(value) {
  return Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " " + CURRENCY;
}

function dollars(value) {
  const number = Number(value);
  const digits = Number.isInteger(number) ? 0 : 2;
  return "$" + number.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function day(iso) {
  if (!iso) return "";
  return new Date(String(iso).slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-GB", {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
  });
}

function dateTime(value) {
  return new Date(value).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) + " UTC";
}

const dear = (name) => `Dear ${name || "Customer"},`;

const TRANSPORTS = { flight: "Flight", bus: "Bus", train: "Train" };
const CLASSES = { economy: "Economy", premium: "Premium", business: "Business", first: "First", standard: "Standard", sleeper: "Sleeper" };
const STAY_TYPES = { hotel: "Hotel", chalet: "Chalet" };
export const PAYMENT_LABELS = {
  unpaid: "Not paid",
  held: "Funds reserved in your wallet",
  captured: "Paid from wallet",
  released: "Reserved funds released",
  refunded: "Refunded to wallet",
};
export const STATUS_LABELS = {
  pending: "Awaiting confirmation", confirmed: "Confirmed", rejected: "Rejected", cancelled: "Cancelled",
  completed: "Completed", refunded: "Refunded",
};

export function stayView(row) {
  const location = row.dest_name === row.country ? row.country : `${row.dest_name}, ${row.country}`;
  const withTime = (date, time) => (time ? `${day(date)}, ${time}` : day(date));
  return {
    kind: "stay",
    reference: row.reference || `#${row.booking_id}`,
    serviceName: row.stay_name,
    serviceType: STAY_TYPES[row.stay_type] || "Stay",
    location,
    startDate: row.start_date,
    firstName: row.first_name,
    email: row.email,
    details: [
      ["Booking reference", row.reference || `#${row.booking_id}`],
      ["Service", row.stay_name],
      ["Service type", STAY_TYPES[row.stay_type] || "Stay"],
      ["Service provider", row.provider_name || "EasyTrip"],
      ["Location", location],
      ["Check-in", withTime(row.start_date, row.check_in_time)],
      ["Check-out", withTime(row.end_date, row.check_out_time)],
      ["Nights", row.nights !== undefined ? String(row.nights) : ""],
      ["Guests", String(row.travelers)],
      ["Special requests", row.special_requests || ""],
      ["Total amount", amount(row.total_price)],
      ["Payment status", PAYMENT_LABELS[row.payment_status] || ""],
      ["Booking status", STATUS_LABELS[row.status] || ""],
      ["Cancellation policy", row.cancellation_policy || ""],
    ],
    preparation: "Bring a valid photo ID that matches your verified identity; the property may ask for it at check-in.",
  };
}

export function ticketView(row) {
  const transport = TRANSPORTS[row.type] || "Ticket";
  const name = `${transport} ${row.origin} to ${row.destination}`;
  return {
    kind: "ticket",
    reference: row.reference || `#${row.ticket_id}`,
    serviceName: name,
    serviceType: `${transport} ticket`,
    location: `${row.origin} to ${row.destination}`,
    startDate: row.depart_date,
    firstName: row.first_name,
    email: row.email,
    details: [
      ["Booking reference", row.reference || `#${row.ticket_id}`],
      ["Service", name],
      ["Service type", `${transport} ticket`],
      ["Service provider", "EasyTrip"],
      ["Departure", day(row.depart_date)],
      ["Return", row.return_date ? day(row.return_date) : ""],
      ["Passengers", String(row.travelers)],
      ["Class", CLASSES[row.seat_class] || ""],
      ["Total amount", row.total_price === null || row.total_price === undefined ? "" : amount(row.total_price)],
      ["Payment status", PAYMENT_LABELS[row.payment_status] || ""],
      ["Booking status", STATUS_LABELS[row.status] || ""],
    ],
    preparation: transport === "Flight"
      ? "Check in with the airline early and arrive at the airport at least 2 hours before an international departure, with your passport."
      : "Arrive at the station at least 20 minutes before departure, with a valid photo ID.",
  };
}

function viewOf(kind, row) {
  const view = kind === "ticket" ? ticketView(row) : stayView(row);
  view.details = view.details.filter(([, value]) => value !== "" && value !== null && value !== undefined);
  return view;
}

function moneyLine(paymentStatus, value) {
  if (paymentStatus === "released") return `The ${amount(value)} reserved in your wallet has been released and is available again.`;
  if (paymentStatus === "refunded") return `A refund of ${amount(value)} has been credited to your EasyTrip wallet.`;
  return "No payment was taken for this reservation.";
}

export const write = {
  verificationCode(user, code, minutes, purpose = "login") {
    const reset = purpose === "reset";
    return [[user.email, {
      subject: "Your EasyTrip Verification Code",
      heading: reset ? "Reset your password" : "Confirm it's you",
      greeting: dear(user.first_name),
      lines: [
        reset ? "Use this verification code to choose a new EasyTrip password:" : "Use this verification code to finish signing in to EasyTrip:",
        code,
        `The code expires in ${minutes} minutes and can be used only once.`,
      ],
      security: "For your security, never share this code with anyone. EasyTrip staff will never ask you for it. " +
        (reset ? "If you didn't ask to reset your password, ignore this email: your password stays the same."
          : "If you didn't try to sign in, ignore this email and consider changing your password."),
    }, { template: reset ? "code.reset" : "code.login", userId: user.user_id }]];
  },

  identityVerified(user, isProvider, stamp = "") {
    const lines = [
      "We are pleased to inform you that your identity verification has been successfully completed.",
      "Your identity has now been verified by EasyTrip.",
      "Thank you for helping us maintain a secure and trusted travel community.",
    ];
    if (isProvider) {
      lines.push("Please note: identity verification does not yet authorize you to publish listings or receive bookings. " +
        "Your service provider application is now waiting for review by our team, who may contact you by phone. We will email you as soon as a decision is made.");
    }
    return [[user.email, {
      subject: "Your Identity Has Been Successfully Verified",
      greeting: dear(user.first_name),
      lines,
      button: { label: isProvider ? "View your application" : "Go to my account", url: isProvider ? PROVIDER_PAGE : ACCOUNT_PAGE },
    }, { template: "identity.verified", userId: user.user_id, dedupeKey: `identity-verified:${user.user_id}:${stamp}` }]];
  },

  identityDecision(user, status, note) {
    const more = status === "info_required";
    return [[user.email, {
      subject: more ? "Action Needed: More Information for Your Identity Verification" : "Your Identity Verification Was Not Approved",
      greeting: dear(user.first_name),
      lines: more
        ? ["We reviewed your identity verification and need a little more information before we can complete it.",
           `What we need: ${note}`,
           "Please open your account, follow the instructions, and submit your verification again."]
        : ["We reviewed your identity verification but were unable to approve it.",
           `Reason: ${note}`,
           "You can submit a new verification at any time from your account, with a clear photo of a valid document and a new selfie."],
      button: { label: "Open my account", url: ACCOUNT_PAGE + "#verify" },
    }, { template: more ? "identity.info_required" : "identity.rejected", userId: user.user_id }]];
  },

  verificationSubmitted(user, reasons) {
    return [[TEAM_ADDRESS, {
      subject: `Identity to verify: ${user.first_name} ${user.last_name}`,
      greeting: "Hello team,",
      lines: [`${user.first_name} ${user.last_name} (${user.email}) submitted an identity verification that needs a manual review.`,
        ...(reasons && reasons.length ? [`Why it needs a person: ${reasons.join("; ")}`] : [])],
      button: { label: "Review in the dashboard", url: ADMIN_PAGE + "#verifications" },
    }, { template: "team.identity" }]];
  },

  providerApproved(user) {
    return [[user.email, {
      subject: "Welcome to EasyTrip — Your Business Account Is Approved",
      greeting: dear(user.first_name),
      lines: [
        "Congratulations! Your service provider application has been reviewed and approved.",
        "You can now access your business dashboard, publish your services, manage listings, receive bookings, and track your earnings through EasyTrip.",
        "We look forward to supporting your business and building a successful partnership.",
      ],
      button: { label: "Open my business dashboard", url: PROVIDER_PAGE },
    }, { template: "provider.approved", userId: user.user_id }]];
  },

  providerDecision(user, status, note) {
    const texts = {
      info_required: {
        subject: "Action Needed: More Information for Your EasyTrip Business Application",
        lines: ["Thank you for applying to offer your services on EasyTrip. Before we can complete our review, we need some more information.",
          `What we need: ${note}`, "Please update your application from your business dashboard and submit it again."],
      },
      rejected: {
        subject: "Your EasyTrip Business Application Was Not Approved",
        lines: ["Thank you for your interest in offering your services on EasyTrip. After careful review, we are unable to approve your application at this time.",
          `Reason: ${note}`, "You may update your details and apply again later. If you have questions, reply to this email."],
      },
      suspended: {
        subject: "Your EasyTrip Business Account Has Been Suspended",
        lines: ["Your EasyTrip business account has been suspended. While it is suspended your listings are hidden and you can't receive new bookings or request withdrawals.",
          `Reason: ${note}`, "If you believe this is a mistake, please reply to this email."],
      },
    }[status];
    return [[user.email, {
      subject: texts.subject, greeting: dear(user.first_name), lines: texts.lines,
      button: { label: "Open my business dashboard", url: PROVIDER_PAGE },
    }, { template: `provider.${status}`, userId: user.user_id }]];
  },

  providerSubmitted(user, profile) {
    return [
      [user.email, {
        subject: "We Received Your EasyTrip Business Application",
        greeting: dear(user.first_name),
        lines: ["Thank you for applying to offer your services on EasyTrip. Our team will review your application and may call you on the phone number you provided.",
          "You will receive an email as soon as a decision is made. Until your account is approved, you can't publish listings or receive bookings."],
        details: [["Business", profile.business_name], ["Category", profile.business_category], ["Phone", profile.phone_e164]],
      }, { template: "provider.submitted", userId: user.user_id }],
      [TEAM_ADDRESS, {
        subject: `Business application to review: ${profile.business_name}`,
        greeting: "Hello team,",
        lines: [`${user.first_name} ${user.last_name} (${user.email}) applied as a service provider.`],
        details: [["Business", profile.business_name], ["Category", profile.business_category], ["Location", profile.business_location], ["Phone", profile.phone_e164]],
        button: { label: "Review in the dashboard", url: ADMIN_PAGE + "#providers" },
      }, { template: "team.provider" }],
    ];
  },

  depositConfirmed(user, deposit) {
    return [[user.email, {
      subject: "Your EasyTrip Wallet Has Been Successfully Credited",
      greeting: dear(user.first_name),
      lines: [
        `We are pleased to confirm that a deposit of ${amount(deposit.amount)} has been successfully credited to your EasyTrip wallet.`,
        "Your funds are now available for booking travel services through EasyTrip.",
        "Thank you for choosing EasyTrip.",
      ],
      details: [
        ["Transaction Reference", deposit.reference],
        ["Deposit Amount", amount(deposit.amount)],
        ["Available Balance", amount(deposit.balanceAfter)],
        ["Transaction Date", dateTime(deposit.createdAt || Date.now())],
      ],
      button: { label: "View my wallet", url: ACCOUNT_PAGE },
    }, { template: "wallet.deposit", userId: user.user_id, dedupeKey: `deposit:${deposit.reference}` }]];
  },

  creditRemoved(user, removal) {
    return [[user.email, {
      subject: "Your EasyTrip Wallet Balance Was Adjusted",
      greeting: dear(user.first_name),
      lines: [`The EasyTrip team adjusted your wallet balance by -${amount(removal.amount)}.`],
      details: [["Transaction Reference", removal.reference], ["Adjustment", "-" + amount(removal.amount)],
        ["Available Balance", amount(removal.balanceAfter)], ["Note", removal.note || ""]],
      closing: "If you have any questions about this adjustment, reply to this email.",
    }, { template: "wallet.deduction", userId: user.user_id, dedupeKey: `deduction:${removal.reference}` }]];
  },

  withdrawalRequested(user, withdrawal) {
    return [
      [user.email, {
        subject: "We Received Your EasyTrip Withdrawal Request",
        greeting: dear(user.first_name),
        lines: [
          `We have received your request to withdraw ${amount(withdrawal.amount)}. It is now awaiting review by our team.`,
          "Please note: this is a confirmation of your request only. The payment has not been made yet. The requested amount is reserved from your available balance until the request is completed or declined.",
          "We will email you again when the payment has been processed.",
        ],
        details: [["Request Reference", withdrawal.reference], ["Requested Amount", amount(withdrawal.amount)],
          ["Payout Method", withdrawal.payout_method], ["Status", "Pending review"]],
      }, { template: "withdrawal.requested", userId: user.user_id, dedupeKey: `withdrawal-requested:${withdrawal.reference}` }],
      [TEAM_ADDRESS, {
        subject: `Withdrawal to review: ${amount(withdrawal.amount)} (${withdrawal.reference})`,
        greeting: "Hello team,",
        lines: [`${user.first_name} ${user.last_name} (${user.email}) requested a withdrawal.`],
        details: [["Reference", withdrawal.reference], ["Amount", amount(withdrawal.amount)], ["Payout method", withdrawal.payout_method]],
        button: { label: "Review in the dashboard", url: ADMIN_PAGE + "#finance" },
      }, { template: "team.withdrawal" }],
    ];
  },

  withdrawalCompleted(user, withdrawal, remainingAvailable) {
    return [[user.email, {
      subject: "Your EasyTrip Withdrawal Has Been Successfully Processed",
      greeting: dear(user.first_name),
      lines: [
        "We are pleased to confirm that your withdrawal request has been successfully processed.",
        "Thank you for being a valued EasyTrip business partner.",
      ],
      details: [
        ["Withdrawal Amount", amount(withdrawal.amount)],
        ["Transaction Reference", withdrawal.reference],
        ["Payment Reference", withdrawal.external_reference || ""],
        ["Completion Date", dateTime(withdrawal.completed_at || Date.now())],
        ["Remaining Available Balance", amount(remainingAvailable)],
      ],
    }, { template: "withdrawal.completed", userId: user.user_id, dedupeKey: `withdrawal-completed:${withdrawal.reference}` }]];
  },

  withdrawalClosed(user, withdrawal, status) {
    const rejected = status === "rejected";
    return [[user.email, {
      subject: rejected ? "Your EasyTrip Withdrawal Request Was Declined" : "Your EasyTrip Withdrawal Request Was Cancelled",
      greeting: dear(user.first_name),
      lines: [
        rejected ? `Your request to withdraw ${amount(withdrawal.amount)} was declined.` : `Your request to withdraw ${amount(withdrawal.amount)} was cancelled.`,
        ...(withdrawal.admin_note && rejected ? [`Reason: ${withdrawal.admin_note}`] : []),
        `The reserved ${amount(withdrawal.amount)} is available in your balance again. No payment was made.`,
      ],
      details: [["Request Reference", withdrawal.reference]],
    }, { template: `withdrawal.${status}`, userId: user.user_id, dedupeKey: `withdrawal-${status}:${withdrawal.reference}` }]];
  },

  reservationRequested(kind, row, walletLeft, confirmer) {
    const view = viewOf(kind, row);
    const emails = [[view.email, {
      subject: `Booking Request Received — ${view.serviceName}`,
      greeting: dear(view.firstName),
      lines: [
        `Thank you for your booking request for ${view.serviceName}. It is now awaiting confirmation of availability.`,
        `${amount(row.total_price)} has been reserved from your EasyTrip wallet (available balance: ${amount(walletLeft)}). ` +
          "If the booking is not confirmed, the reserved amount is released back to your wallet.",
      ],
      details: view.details,
      button: { label: "View my bookings", url: ACCOUNT_PAGE },
    }, { template: `${kind}.requested`, userId: row.user_id, dedupeKey: `${kind}-requested:${view.reference}` }]];
    const to = confirmer && confirmer.email ? confirmer.email : TEAM_ADDRESS;
    emails.push([to, {
      subject: `New booking request to confirm: ${view.serviceName}`,
      greeting: confirmer && confirmer.first_name ? dear(confirmer.first_name) : "Hello team,",
      lines: [`${row.first_name} ${row.last_name} requested ${view.serviceName}. Please check availability and approve or reject the request.`],
      details: view.details.filter(([label]) => label !== "Payment status"),
      button: confirmer && confirmer.email
        ? { label: "Open my business dashboard", url: PROVIDER_PAGE + "#requests" }
        : { label: "Open the dashboard", url: ADMIN_PAGE + (kind === "ticket" ? "#tickets" : "#bookings") },
    }, { template: `${kind}.request_notice` }]);
    return emails;
  },

  reservationConfirmed(kind, row, invoice) {
    const view = viewOf(kind, row);
    return [[view.email, {
      subject: "Booking Confirmed — Get Ready for Your Next Experience!",
      greeting: dear(view.firstName),
      lines: [
        "Great news! Your booking with EasyTrip has been successfully confirmed.",
        "Please review your booking details and make sure you are prepared for your scheduled experience.",
        `Your invoice${invoice ? ` (${invoice.invoice_number})` : ""} and complete reservation details are available with this confirmation.`,
        "Thank you for choosing EasyTrip. We wish you a wonderful experience!",
      ],
      details: view.details,
      button: { label: "View my booking and invoice", url: ACCOUNT_PAGE },
      notes: [view.preparation],
    }, {
      template: `${kind}.confirmed`, userId: row.user_id, dedupeKey: `${kind}-confirmed:${view.reference}`,
      attachments: invoice ? [{ kind: "invoice", invoiceId: invoice.invoice_id }] : undefined,
    }]];
  },

  reservationClosed(kind, row, money, how) {
    const view = viewOf(kind, row);
    const firstLine = {
      rejected: `Unfortunately, your booking request for ${view.serviceName} could not be confirmed: the service is not available for your request.`,
      customer: `Your booking for ${view.serviceName} has been cancelled, as you requested.`,
      team: `Your booking for ${view.serviceName} has been cancelled by EasyTrip.`,
      expired: `Your booking request for ${view.serviceName} has been cancelled because it could not be confirmed in time.`,
    }[how];
    const subject = how === "rejected" ? `Booking Request Not Confirmed — ${view.serviceName}` : `Booking Cancelled — ${view.serviceName}`;
    return [[view.email, {
      subject,
      greeting: dear(view.firstName),
      lines: [firstLine, ...(row.decision_note ? [`Note: ${row.decision_note}`] : []), moneyLine(money.paymentStatus, money.amount)],
      details: view.details,
      button: { label: "Find another option", url: SITE + (kind === "ticket" ? "/tickets.html" : "/stays.html") },
      closing: `If you have any questions, reply to this email or contact us at ${CONTACT_PAGE}.`,
    }, { template: `${kind}.${how === "rejected" ? "rejected" : "cancelled"}`, userId: row.user_id, dedupeKey: `${kind}-closed:${view.reference}` }]];
  },

  reservationReminder(kind, row) {
    const view = viewOf(kind, row);
    return [[view.email, {
      subject: `Reminder: Your ${kind === "ticket" ? "Trip" : "Stay"} Is Coming Up — ${view.serviceName}`,
      greeting: dear(view.firstName),
      lines: [
        `This is a friendly reminder that your ${kind === "ticket" ? "departure" : "stay"} is coming up on ${day(view.startDate)}.`,
        view.preparation,
      ],
      details: view.details.filter(([label]) => !["Payment status", "Booking status"].includes(label)),
      button: { label: "View my booking", url: ACCOUNT_PAGE },
    }, { template: `${kind}.reminder`, userId: row.user_id, dedupeKey: `${kind}-reminder:${view.reference}` }]];
  },

  feedbackRequest(kind, row) {
    const view = viewOf(kind, row);
    const reviewUrl = kind === "stay" ? `${ACCOUNT_PAGE}?review=${encodeURIComponent(view.reference)}#bookings` : ACCOUNT_PAGE;
    return [[view.email, {
      subject: "How Was Your EasyTrip Experience?",
      greeting: dear(view.firstName),
      lines: [
        "We hope you had a wonderful experience with your recent booking through EasyTrip.",
        "Your opinion matters to us, and we would love to hear about your experience.",
        kind === "stay"
          ? "Please take a moment to share your feedback by replying to this email or submitting a review through your EasyTrip account."
          : "Please take a moment to share your feedback by replying to this email.",
        "Your feedback helps us improve our services and provide better experiences for our travel community.",
        "Thank you for choosing EasyTrip. We look forward to welcoming you again!",
      ],
      details: [["Booking reference", view.reference], ["Service", view.serviceName]],
      button: kind === "stay" ? { label: "Write a review", url: reviewUrl } : undefined,
    }, { template: `${kind}.feedback`, userId: row.user_id, dedupeKey: `${kind}-feedback:${view.reference}` }]];
  },

  inquiryReplied(row, reply) {
    return [[row.email, {
      subject: "Re: your message to EasyTrip",
      greeting: dear(row.name),
      lines: ["Thank you for your message. Here is our answer:", reply],
      details: [["Your message", row.message.length > 300 ? row.message.slice(0, 300) + "…" : row.message]],
      closing: row.user_id !== null
        ? `You can also read it on your account page, under "My messages": ${ACCOUNT_PAGE}`
        : `To write to us again: ${CONTACT_PAGE}`,
    }, { template: "inquiry.reply" }]];
  },
};

function sender(writer) {
  return (...args) => {
    writer(...args).forEach(([address, notice, options]) => enqueueQuietly(address, notice, options));
  };
}

export const identityVerified = sender(write.identityVerified);
export const identityDecision = sender(write.identityDecision);
export const verificationSubmitted = sender(write.verificationSubmitted);
export const providerApproved = sender(write.providerApproved);
export const providerDecision = sender(write.providerDecision);
export const providerSubmitted = sender(write.providerSubmitted);
export const depositConfirmed = sender(write.depositConfirmed);
export const creditRemoved = sender(write.creditRemoved);
export const withdrawalRequested = sender(write.withdrawalRequested);
export const withdrawalCompleted = sender(write.withdrawalCompleted);
export const withdrawalClosed = sender(write.withdrawalClosed);
export const reservationRequested = sender(write.reservationRequested);
export const reservationConfirmed = sender(write.reservationConfirmed);
export const reservationClosed = sender(write.reservationClosed);
export const reservationReminder = sender(write.reservationReminder);
export const feedbackRequest = sender(write.feedbackRequest);
export const inquiryReplied = sender(write.inquiryReplied);

export { dollars };
