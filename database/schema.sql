CREATE DATABASE IF NOT EXISTS easytrip_db
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE easytrip_db;

SET FOREIGN_KEY_CHECKS = 0;
DROP TABLE IF EXISTS schema_migrations;
DROP TABLE IF EXISTS audit_logs;
DROP TABLE IF EXISTS email_outbox;
DROP TABLE IF EXISTS invoices;
DROP TABLE IF EXISTS reviews;
DROP TABLE IF EXISTS provider_transactions;
DROP TABLE IF EXISTS withdrawal_requests;
DROP TABLE IF EXISTS provider_wallets;
DROP TABLE IF EXISTS provider_profiles;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS discount_exclusions;
DROP TABLE IF EXISTS discounts;
DROP TABLE IF EXISTS id_documents;
DROP TABLE IF EXISTS inquiry_replies;
DROP TABLE IF EXISTS inquiries;
DROP TABLE IF EXISTS credit_transactions;
DROP TABLE IF EXISTS tickets;
DROP TABLE IF EXISTS bookings;
DROP TABLE IF EXISTS accommodations;
DROP TABLE IF EXISTS destinations;
DROP TABLE IF EXISTS users;
SET FOREIGN_KEY_CHECKS = 1;

CREATE TABLE users (
  user_id       INT UNSIGNED NOT NULL AUTO_INCREMENT,
  first_name    VARCHAR(50)  NOT NULL,
  last_name     VARCHAR(50)  NOT NULL,
  email         VARCHAR(190) NOT NULL,
  password_hash VARCHAR(255) NULL,
  role          ENUM('customer', 'admin') NOT NULL DEFAULT 'customer',
  credit        DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (user_id),
  UNIQUE KEY uq_users_email (email),
  CONSTRAINT chk_users_credit CHECK (credit >= 0)
) ENGINE=InnoDB;

CREATE TABLE destinations (
  dest_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name    VARCHAR(80)  NOT NULL,
  season  ENUM('winter', 'spring', 'summer', 'autumn') NOT NULL,
  country VARCHAR(60)  NOT NULL,

  PRIMARY KEY (dest_id),
  UNIQUE KEY uq_destinations_place (name, country, season),
  KEY idx_destinations_season (season)
) ENGINE=InnoDB;

CREATE TABLE accommodations (
  acc_id      INT UNSIGNED NOT NULL AUTO_INCREMENT,
  dest_id     INT UNSIGNED NOT NULL,
  name        VARCHAR(100) NOT NULL,
  type        ENUM('hotel', 'chalet') NOT NULL,
  category    VARCHAR(30)  NULL,
  setting     ENUM('mountain', 'coastal', 'countryside', 'forest', 'desert', 'tropical') NULL,
  price       DECIMAL(8,2) NOT NULL,
  description VARCHAR(255) NOT NULL,
  image       VARCHAR(255) NOT NULL,
  image_alt   VARCHAR(255) NOT NULL,

  PRIMARY KEY (acc_id),
  KEY idx_accommodations_type_price (type, price),
  CONSTRAINT fk_accommodations_destination
    FOREIGN KEY (dest_id) REFERENCES destinations (dest_id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT chk_accommodations_price CHECK (price > 0)
) ENGINE=InnoDB;

CREATE TABLE bookings (
  booking_id  INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  user_id     INT UNSIGNED  NOT NULL,
  acc_id      INT UNSIGNED  NOT NULL,
  start_date  DATE          NOT NULL,
  end_date    DATE          NOT NULL,
  travelers   TINYINT UNSIGNED NOT NULL DEFAULT 1,
  total_price DECIMAL(10,2) NOT NULL,
  discount_percent TINYINT UNSIGNED NULL,
  status      ENUM('pending', 'confirmed', 'cancelled') NOT NULL DEFAULT 'pending',
  created_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (booking_id),
  KEY idx_bookings_user (user_id),
  KEY idx_bookings_acc_dates (acc_id, start_date, end_date),
  KEY idx_bookings_status (status),
  CONSTRAINT fk_bookings_user
    FOREIGN KEY (user_id) REFERENCES users (user_id)
    ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT fk_bookings_accommodation
    FOREIGN KEY (acc_id) REFERENCES accommodations (acc_id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT chk_bookings_dates CHECK (end_date > start_date),
  CONSTRAINT chk_bookings_travelers CHECK (travelers BETWEEN 1 AND 9),
  CONSTRAINT chk_bookings_total CHECK (total_price >= 0)
) ENGINE=InnoDB;

CREATE TABLE tickets (
  ticket_id   INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     INT UNSIGNED NOT NULL,
  type        ENUM('flight', 'bus', 'train') NOT NULL,
  origin      VARCHAR(80)  NOT NULL,
  destination VARCHAR(80)  NOT NULL,
  trip_type   ENUM('round', 'oneway') NOT NULL DEFAULT 'round',
  depart_date DATE         NOT NULL,
  return_date DATE         NULL,
  travelers   TINYINT UNSIGNED NOT NULL DEFAULT 1,
  seat_class  ENUM('economy', 'premium', 'business', 'first', 'standard', 'sleeper') NOT NULL,
  total_price DECIMAL(10,2) NULL,
  discount_percent TINYINT UNSIGNED NULL,
  status      ENUM('pending', 'confirmed', 'cancelled') NOT NULL DEFAULT 'pending',
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (ticket_id),
  KEY idx_tickets_user_date (user_id, depart_date),
  KEY idx_tickets_status (status),
  CONSTRAINT fk_tickets_user
    FOREIGN KEY (user_id) REFERENCES users (user_id)
    ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT chk_tickets_route CHECK (origin <> destination),
  CONSTRAINT chk_tickets_return CHECK (
    (trip_type = 'round'  AND return_date IS NOT NULL AND return_date >= depart_date) OR
    (trip_type = 'oneway' AND return_date IS NULL)
  ),
  CONSTRAINT chk_tickets_travelers CHECK (travelers BETWEEN 1 AND 9),
  CONSTRAINT chk_tickets_total CHECK (total_price IS NULL OR total_price >= 0),
  CONSTRAINT chk_tickets_class CHECK (
    (type = 'flight' AND seat_class IN ('economy', 'premium', 'business', 'first')) OR
    (type = 'bus'    AND seat_class IN ('standard', 'premium')) OR
    (type = 'train'  AND seat_class IN ('standard', 'first', 'sleeper'))
  )
) ENGINE=InnoDB;

CREATE TABLE credit_transactions (
  transaction_id INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  user_id        INT UNSIGNED  NOT NULL,
  type           ENUM('top_up', 'deduction', 'booking', 'ticket', 'refund') NOT NULL,
  amount         DECIMAL(10,2) NOT NULL,
  balance_after  DECIMAL(10,2) NOT NULL,
  booking_id     INT UNSIGNED  NULL,
  ticket_id      INT UNSIGNED  NULL,
  admin_id       INT UNSIGNED  NULL,
  note           VARCHAR(255)  NULL,
  created_at     DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (transaction_id),
  KEY idx_credit_transactions_user (user_id, created_at),
  KEY idx_credit_transactions_booking (booking_id),
  KEY idx_credit_transactions_ticket (ticket_id),
  CONSTRAINT fk_credit_transactions_user
    FOREIGN KEY (user_id) REFERENCES users (user_id)
    ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT fk_credit_transactions_booking
    FOREIGN KEY (booking_id) REFERENCES bookings (booking_id)
    ON UPDATE CASCADE ON DELETE SET NULL,
  CONSTRAINT fk_credit_transactions_ticket
    FOREIGN KEY (ticket_id) REFERENCES tickets (ticket_id)
    ON UPDATE CASCADE ON DELETE SET NULL,
  CONSTRAINT fk_credit_transactions_admin
    FOREIGN KEY (admin_id) REFERENCES users (user_id)
    ON UPDATE CASCADE ON DELETE SET NULL,
  CONSTRAINT chk_credit_transactions_amount CHECK (
    (type IN ('top_up', 'refund') AND amount > 0) OR
    (type IN ('deduction', 'booking', 'ticket') AND amount < 0)
  ),
  CONSTRAINT chk_credit_transactions_balance CHECK (balance_after >= 0)
) ENGINE=InnoDB;

CREATE TABLE inquiries (
  inquiry_id INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  user_id    INT UNSIGNED  NULL,
  name       VARCHAR(120)  NOT NULL,
  email      VARCHAR(190)  NOT NULL,
  phone      VARCHAR(40)   NULL,
  topic      ENUM('general', 'destinations', 'stays', 'flights', 'bus-train', 'website', 'other') NOT NULL,
  message    VARCHAR(2000) NOT NULL,
  status     ENUM('new', 'read', 'answered', 'closed') NOT NULL DEFAULT 'new',
  created_at DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (inquiry_id),
  KEY idx_inquiries_status (status),
  CONSTRAINT fk_inquiries_user
    FOREIGN KEY (user_id) REFERENCES users (user_id)
    ON UPDATE CASCADE ON DELETE SET NULL
) ENGINE=InnoDB;

CREATE TABLE inquiry_replies (
  reply_id   INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  inquiry_id INT UNSIGNED  NOT NULL,
  admin_id   INT UNSIGNED  NULL,
  message    VARCHAR(2000) NOT NULL,
  created_at DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (reply_id),
  KEY idx_inquiry_replies_inquiry (inquiry_id, created_at),
  CONSTRAINT fk_inquiry_replies_inquiry
    FOREIGN KEY (inquiry_id) REFERENCES inquiries (inquiry_id)
    ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT fk_inquiry_replies_admin
    FOREIGN KEY (admin_id) REFERENCES users (user_id)
    ON UPDATE CASCADE ON DELETE SET NULL,
  CONSTRAINT chk_inquiry_replies_message CHECK (CHAR_LENGTH(TRIM(message)) > 0)
) ENGINE=InnoDB;

CREATE TABLE id_documents (
  document_id        INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id            INT UNSIGNED NOT NULL,
  document_type      ENUM('passport', 'id_card', 'driving_licence') NOT NULL,
  surname            VARCHAR(50)  NOT NULL,
  given_names        VARCHAR(50)  NOT NULL DEFAULT '',
  document_number    VARCHAR(20)  NOT NULL,
  issuing_country    CHAR(3)      NOT NULL,
  nationality        CHAR(3)      NULL,
  date_of_birth      DATE         NOT NULL,
  expiry_date        DATE         NULL,
  read_method        ENUM('machine_code', 'typed') NOT NULL,
  same_as_read       BOOLEAN      NULL,
  check_digits_valid BOOLEAN      NULL,
  found_on_photo     SET('surname', 'given_names', 'document_number', 'date_of_birth', 'expiry_date') NULL,
  status             ENUM('unverified', 'pending', 'verified', 'rejected') NOT NULL DEFAULT 'unverified',
  document_file      VARCHAR(100) NULL,
  selfie_file        VARCHAR(100) NULL,
  liveness_steps     SET('straight', 'left', 'right', 'closer') NULL,
  submitted_at       DATETIME     NULL,
  reviewed_by        INT UNSIGNED NULL,
  reviewed_at        DATETIME     NULL,
  review_note        VARCHAR(255) NULL,
  created_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at         DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  PRIMARY KEY (document_id),
  UNIQUE KEY uq_id_documents_user (user_id),
  KEY idx_id_documents_status (status),
  CONSTRAINT fk_id_documents_reviewer
    FOREIGN KEY (reviewed_by) REFERENCES users (user_id)
    ON UPDATE CASCADE ON DELETE SET NULL,
  CONSTRAINT fk_id_documents_user
    FOREIGN KEY (user_id) REFERENCES users (user_id)
    ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT chk_id_documents_dates CHECK (expiry_date > date_of_birth),
  CONSTRAINT chk_id_documents_expiry CHECK (document_type <> 'passport' OR expiry_date IS NOT NULL),
  CONSTRAINT chk_id_documents_nationality CHECK (
    (document_type = 'driving_licence' AND nationality IS NULL) OR
    (document_type <> 'driving_licence' AND nationality IS NOT NULL)
  ),
  CONSTRAINT chk_id_documents_method CHECK (
    (document_type <> 'passport' OR read_method = 'machine_code') AND
    (document_type <> 'driving_licence' OR read_method = 'typed')
  ),
  CONSTRAINT chk_id_documents_checks CHECK (
    (read_method = 'machine_code' AND same_as_read IS NOT NULL
      AND check_digits_valid IS NOT NULL AND found_on_photo IS NULL) OR
    (read_method = 'typed' AND same_as_read IS NULL
      AND check_digits_valid IS NULL AND found_on_photo IS NOT NULL)
  )
) ENGINE=InnoDB;

CREATE TABLE discounts (
  discount_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name        VARCHAR(80)  NOT NULL,
  percent     TINYINT UNSIGNED NOT NULL,
  applies_to  ENUM('everything', 'stays', 'hotels', 'chalets', 'tickets') NOT NULL,
  user_id     INT UNSIGNED NULL,
  start_date  DATE NULL,
  end_date    DATE NULL,
  is_active   TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (discount_id),
  KEY idx_discounts_user (user_id),
  CONSTRAINT fk_discounts_user
    FOREIGN KEY (user_id) REFERENCES users (user_id)
    ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT chk_discounts_percent CHECK (percent BETWEEN 1 AND 90),
  CONSTRAINT chk_discounts_dates CHECK (start_date IS NULL OR end_date IS NULL OR end_date >= start_date)
) ENGINE=InnoDB;

CREATE TABLE discount_exclusions (
  discount_id INT UNSIGNED NOT NULL,
  acc_id      INT UNSIGNED NOT NULL,

  PRIMARY KEY (discount_id, acc_id),
  KEY idx_discount_exclusions_acc (acc_id),
  CONSTRAINT fk_discount_exclusions_discount
    FOREIGN KEY (discount_id) REFERENCES discounts (discount_id)
    ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT fk_discount_exclusions_accommodation
    FOREIGN KEY (acc_id) REFERENCES accommodations (acc_id)
    ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE sessions (
  session_id VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
  expires    INT UNSIGNED NOT NULL,
  data       MEDIUMTEXT   COLLATE utf8mb4_bin,

  PRIMARY KEY (session_id)
) ENGINE=InnoDB;
