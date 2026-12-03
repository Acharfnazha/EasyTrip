export const description = "Email outbox and delivery log, audit log, reviews";

export async function up(h) {
  await h.createTable("email_outbox", `
    email_id        INT UNSIGNED NOT NULL AUTO_INCREMENT,
    dedupe_key      VARCHAR(120) NULL,
    template        VARCHAR(40)  NOT NULL,
    to_address      VARCHAR(190) NOT NULL,
    user_id         INT UNSIGNED NULL,
    subject         VARCHAR(200) NOT NULL,
    html_body       MEDIUMTEXT   NULL,
    text_body       MEDIUMTEXT   NULL,
    attachments     JSON         NULL,
    status          ENUM('queued','sending','sent','failed','skipped') NOT NULL DEFAULT 'queued',
    attempts        TINYINT UNSIGNED NOT NULL DEFAULT 0,
    last_error      VARCHAR(255) NULL,
    next_attempt_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sent_at         DATETIME     NULL,
    created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (email_id),
    UNIQUE KEY uq_email_outbox_dedupe (dedupe_key),
    KEY idx_email_outbox_queue (status, next_attempt_at),
    KEY idx_email_outbox_user (user_id, created_at),
    CONSTRAINT fk_email_outbox_user FOREIGN KEY (user_id) REFERENCES users (user_id)
      ON UPDATE CASCADE ON DELETE SET NULL`);

  await h.createTable("audit_logs", `
    audit_id    BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    actor_id    INT UNSIGNED NULL,
    actor_role  VARCHAR(20)  NULL,
    action      VARCHAR(60)  NOT NULL,
    target_type VARCHAR(40)  NULL,
    target_id   VARCHAR(40)  NULL,
    details     JSON         NULL,
    ip_address  VARCHAR(45)  NULL,
    created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (audit_id),
    KEY idx_audit_logs_created (created_at),
    KEY idx_audit_logs_actor (actor_id, created_at),
    KEY idx_audit_logs_target (target_type, target_id),
    KEY idx_audit_logs_action (action, created_at),
    CONSTRAINT fk_audit_logs_actor FOREIGN KEY (actor_id) REFERENCES users (user_id)
      ON UPDATE CASCADE ON DELETE SET NULL`);

  await h.createTable("reviews", `
    review_id   INT UNSIGNED NOT NULL AUTO_INCREMENT,
    booking_id  INT UNSIGNED NOT NULL,
    user_id     INT UNSIGNED NOT NULL,
    acc_id      INT UNSIGNED NOT NULL,
    rating      TINYINT UNSIGNED NOT NULL,
    comment     VARCHAR(1000) NULL,
    status      ENUM('published','hidden') NOT NULL DEFAULT 'published',
    created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (review_id),
    UNIQUE KEY uq_reviews_booking (booking_id),
    KEY idx_reviews_acc (acc_id, status),
    CONSTRAINT fk_reviews_booking FOREIGN KEY (booking_id) REFERENCES bookings (booking_id)
      ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_reviews_user FOREIGN KEY (user_id) REFERENCES users (user_id)
      ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_reviews_acc FOREIGN KEY (acc_id) REFERENCES accommodations (acc_id)
      ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT chk_reviews_rating CHECK (rating BETWEEN 1 AND 5)`);
}
