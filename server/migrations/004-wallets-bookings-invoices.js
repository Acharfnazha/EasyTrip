import { reference } from "../utils/secrets.js";

export const description = "Customer ledger references, booking workflow, provider wallets, withdrawals, invoices";

async function backfillReferences(h, table, idColumn, prefix) {
  const rows = await h.query(`SELECT ${idColumn} AS id FROM ${table} WHERE reference IS NULL`);
  for (const row of rows) {
    await h.query(`UPDATE ${table} SET reference = ? WHERE ${idColumn} = ?`, [reference(prefix), row.id]);
  }
}

export async function up(h) {
  await h.addColumn("credit_transactions", "reference", "VARCHAR(20) NULL AFTER transaction_id");
  await h.addColumn("credit_transactions", "currency", "CHAR(3) NOT NULL DEFAULT 'USD' AFTER amount");
  await h.addColumn("credit_transactions", "idempotency_key", "VARCHAR(64) NULL AFTER note");
  await h.addColumn("credit_transactions", "external_reference", "VARCHAR(100) NULL AFTER idempotency_key");
  await backfillReferences(h, "credit_transactions", "transaction_id", "ETX");
  await h.addIndex("credit_transactions", "uq_credit_transactions_reference", "UNIQUE KEY uq_credit_transactions_reference (reference)");
  await h.addIndex("credit_transactions", "uq_credit_transactions_idempotency", "UNIQUE KEY uq_credit_transactions_idempotency (idempotency_key)");
  await h.addIndex("credit_transactions", "uq_credit_transactions_external",
    "UNIQUE KEY uq_credit_transactions_external (type, external_reference)");

  await h.modifyColumn("bookings", "status",
    "ENUM('pending','confirmed','rejected','cancelled','completed','refunded') NOT NULL DEFAULT 'pending'",
    "enum('pending','confirmed','rejected','cancelled','completed','refunded')");
  await h.addColumn("bookings", "reference", "VARCHAR(20) NULL AFTER booking_id");
  await h.addColumn("bookings", "payment_status", "ENUM('unpaid','held','captured','released','refunded') NOT NULL DEFAULT 'unpaid' AFTER status");
  await h.addColumn("bookings", "provider_id", "INT UNSIGNED NULL AFTER acc_id");
  await h.addColumn("bookings", "special_requests", "VARCHAR(500) NULL AFTER travelers");
  await h.addColumn("bookings", "expires_at", "DATETIME NULL AFTER payment_status");
  await h.addColumn("bookings", "decided_by", "INT UNSIGNED NULL AFTER expires_at");
  await h.addColumn("bookings", "decided_at", "DATETIME NULL AFTER decided_by");
  await h.addColumn("bookings", "decision_note", "VARCHAR(255) NULL AFTER decided_at");
  await h.addColumn("bookings", "completed_at", "DATETIME NULL AFTER decision_note");
  await h.addColumn("bookings", "reminder_sent_at", "DATETIME NULL AFTER completed_at");
  await h.addColumn("bookings", "feedback_sent_at", "DATETIME NULL AFTER reminder_sent_at");
  await h.addColumn("bookings", "updated_at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP");
  await backfillReferences(h, "bookings", "booking_id", "ETB");
  await h.addIndex("bookings", "uq_bookings_reference", "UNIQUE KEY uq_bookings_reference (reference)");
  await h.addIndex("bookings", "idx_bookings_provider", "KEY idx_bookings_provider (provider_id, status)");
  await h.addConstraint("bookings", "fk_bookings_provider",
    "FOREIGN KEY (provider_id) REFERENCES users (user_id) ON UPDATE CASCADE ON DELETE SET NULL");
  await h.addConstraint("bookings", "fk_bookings_decider",
    "FOREIGN KEY (decided_by) REFERENCES users (user_id) ON UPDATE CASCADE ON DELETE SET NULL");
  await h.query(`
    UPDATE bookings b SET b.payment_status = CASE
      WHEN NOT EXISTS (SELECT 1 FROM credit_transactions t WHERE t.booking_id = b.booking_id AND t.type = 'booking') THEN 'unpaid'
      WHEN b.status = 'pending' THEN 'held'
      WHEN b.status = 'confirmed' THEN 'captured'
      ELSE 'released' END
    WHERE b.payment_status = 'unpaid'`);
  await h.query("UPDATE bookings b JOIN accommodations a ON a.acc_id = b.acc_id SET b.provider_id = a.provider_id WHERE b.provider_id IS NULL AND a.provider_id IS NOT NULL");

  await h.modifyColumn("tickets", "status",
    "ENUM('pending','confirmed','rejected','cancelled','completed','refunded') NOT NULL DEFAULT 'pending'",
    "enum('pending','confirmed','rejected','cancelled','completed','refunded')");
  await h.addColumn("tickets", "reference", "VARCHAR(20) NULL AFTER ticket_id");
  await h.addColumn("tickets", "payment_status", "ENUM('unpaid','held','captured','released','refunded') NOT NULL DEFAULT 'unpaid' AFTER status");
  await h.addColumn("tickets", "decided_by", "INT UNSIGNED NULL AFTER payment_status");
  await h.addColumn("tickets", "decided_at", "DATETIME NULL AFTER decided_by");
  await h.addColumn("tickets", "decision_note", "VARCHAR(255) NULL AFTER decided_at");
  await h.addColumn("tickets", "completed_at", "DATETIME NULL AFTER decision_note");
  await h.addColumn("tickets", "reminder_sent_at", "DATETIME NULL AFTER completed_at");
  await h.addColumn("tickets", "feedback_sent_at", "DATETIME NULL AFTER reminder_sent_at");
  await h.addColumn("tickets", "updated_at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP");
  await backfillReferences(h, "tickets", "ticket_id", "ETT");
  await h.addIndex("tickets", "uq_tickets_reference", "UNIQUE KEY uq_tickets_reference (reference)");
  await h.addConstraint("tickets", "fk_tickets_decider",
    "FOREIGN KEY (decided_by) REFERENCES users (user_id) ON UPDATE CASCADE ON DELETE SET NULL");
  await h.query(`
    UPDATE tickets k SET k.payment_status = CASE
      WHEN NOT EXISTS (SELECT 1 FROM credit_transactions t WHERE t.ticket_id = k.ticket_id AND t.type = 'ticket') THEN 'unpaid'
      WHEN k.status = 'pending' THEN 'held'
      WHEN k.status = 'confirmed' THEN 'captured'
      ELSE 'released' END
    WHERE k.payment_status = 'unpaid'`);

  await h.createTable("provider_wallets", `
    provider_id       INT UNSIGNED  NOT NULL,
    currency          CHAR(3)       NOT NULL DEFAULT 'USD',
    pending_balance   DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    available_balance DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    reserved_balance  DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    total_earned      DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    total_withdrawn   DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    updated_at        DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (provider_id),
    CONSTRAINT fk_provider_wallets_user FOREIGN KEY (provider_id) REFERENCES users (user_id)
      ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT chk_provider_wallets_balances CHECK (pending_balance >= 0 AND available_balance >= 0
      AND reserved_balance >= 0 AND total_earned >= 0 AND total_withdrawn >= 0)`);

  await h.createTable("withdrawal_requests", `
    withdrawal_id      INT UNSIGNED  NOT NULL AUTO_INCREMENT,
    reference          VARCHAR(20)   NOT NULL,
    provider_id        INT UNSIGNED  NOT NULL,
    amount             DECIMAL(12,2) NOT NULL,
    currency           CHAR(3)       NOT NULL DEFAULT 'USD',
    status             ENUM('pending','under_review','approved','processing','completed','rejected','cancelled') NOT NULL DEFAULT 'pending',
    payout_method      VARCHAR(60)   NOT NULL,
    payout_details     VARCHAR(255)  NOT NULL,
    provider_note      VARCHAR(500)  NULL,
    admin_note         VARCHAR(500)  NULL,
    external_reference VARCHAR(100)  NULL,
    reviewed_by        INT UNSIGNED  NULL,
    reviewed_at        DATETIME      NULL,
    completed_by       INT UNSIGNED  NULL,
    completed_at       DATETIME      NULL,
    created_at         DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at         DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (withdrawal_id),
    UNIQUE KEY uq_withdrawal_requests_reference (reference),
    KEY idx_withdrawal_requests_provider (provider_id, created_at),
    KEY idx_withdrawal_requests_status (status, created_at),
    CONSTRAINT fk_withdrawal_requests_provider FOREIGN KEY (provider_id) REFERENCES users (user_id)
      ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_withdrawal_requests_reviewer FOREIGN KEY (reviewed_by) REFERENCES users (user_id)
      ON UPDATE CASCADE ON DELETE SET NULL,
    CONSTRAINT fk_withdrawal_requests_completer FOREIGN KEY (completed_by) REFERENCES users (user_id)
      ON UPDATE CASCADE ON DELETE SET NULL,
    CONSTRAINT chk_withdrawal_requests_amount CHECK (amount > 0),
    CONSTRAINT chk_withdrawal_requests_completed CHECK (status <> 'completed' OR (external_reference IS NOT NULL AND completed_at IS NOT NULL))`);

  await h.createTable("provider_transactions", `
    transaction_id    INT UNSIGNED  NOT NULL AUTO_INCREMENT,
    reference         VARCHAR(20)   NOT NULL,
    provider_id       INT UNSIGNED  NOT NULL,
    type              ENUM('earning_pending','earning_released','earning_reversed','withdrawal_reserved',
                           'withdrawal_released','withdrawal_paid','adjustment') NOT NULL,
    pending_change    DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    available_change  DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    reserved_change   DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    pending_after     DECIMAL(12,2) NOT NULL,
    available_after   DECIMAL(12,2) NOT NULL,
    reserved_after    DECIMAL(12,2) NOT NULL,
    currency          CHAR(3)       NOT NULL DEFAULT 'USD',
    booking_id        INT UNSIGNED  NULL,
    withdrawal_id     INT UNSIGNED  NULL,
    admin_id          INT UNSIGNED  NULL,
    note              VARCHAR(255)  NULL,
    once_key          VARCHAR(60)   NULL,
    created_at        DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (transaction_id),
    UNIQUE KEY uq_provider_transactions_reference (reference),
    UNIQUE KEY uq_provider_transactions_once (once_key),
    KEY idx_provider_transactions_provider (provider_id, created_at),
    CONSTRAINT fk_provider_transactions_provider FOREIGN KEY (provider_id) REFERENCES users (user_id)
      ON UPDATE CASCADE ON DELETE RESTRICT,
    CONSTRAINT fk_provider_transactions_booking FOREIGN KEY (booking_id) REFERENCES bookings (booking_id)
      ON UPDATE CASCADE ON DELETE SET NULL,
    CONSTRAINT fk_provider_transactions_withdrawal FOREIGN KEY (withdrawal_id) REFERENCES withdrawal_requests (withdrawal_id)
      ON UPDATE CASCADE ON DELETE SET NULL,
    CONSTRAINT fk_provider_transactions_admin FOREIGN KEY (admin_id) REFERENCES users (user_id)
      ON UPDATE CASCADE ON DELETE SET NULL,
    CONSTRAINT chk_provider_transactions_after CHECK (pending_after >= 0 AND available_after >= 0 AND reserved_after >= 0)`);

  await h.createTable("invoices", `
    invoice_id      INT UNSIGNED  NOT NULL AUTO_INCREMENT,
    invoice_number  VARCHAR(20)   NULL,
    booking_id      INT UNSIGNED  NULL,
    ticket_id       INT UNSIGNED  NULL,
    user_id         INT UNSIGNED  NOT NULL,
    provider_id     INT UNSIGNED  NULL,
    currency        CHAR(3)       NOT NULL DEFAULT 'USD',
    subtotal        DECIMAL(12,2) NOT NULL,
    discount_amount DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    total           DECIMAL(12,2) NOT NULL,
    payment_status  VARCHAR(20)   NOT NULL,
    data            JSON          NOT NULL,
    issued_at       DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (invoice_id),
    UNIQUE KEY uq_invoices_number (invoice_number),
    UNIQUE KEY uq_invoices_booking (booking_id),
    UNIQUE KEY uq_invoices_ticket (ticket_id),
    KEY idx_invoices_user (user_id, issued_at),
    CONSTRAINT fk_invoices_booking FOREIGN KEY (booking_id) REFERENCES bookings (booking_id)
      ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_invoices_ticket FOREIGN KEY (ticket_id) REFERENCES tickets (ticket_id)
      ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_invoices_user FOREIGN KEY (user_id) REFERENCES users (user_id)
      ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_invoices_provider FOREIGN KEY (provider_id) REFERENCES users (user_id)
      ON UPDATE CASCADE ON DELETE SET NULL,
    CONSTRAINT chk_invoices_amounts CHECK (subtotal >= 0 AND discount_amount >= 0 AND total >= 0)`);
}
