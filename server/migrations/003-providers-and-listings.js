export const description = "Service provider profiles and provider-owned listings";

export async function up(h) {
  await h.createTable("provider_profiles", `
    user_id            INT UNSIGNED NOT NULL,
    legal_name         VARCHAR(120) NOT NULL,
    phone_e164         VARCHAR(20)  NOT NULL,
    phone_country      CHAR(2)      NULL,
    business_name      VARCHAR(120) NOT NULL,
    business_category  ENUM('hotel','chalet','accommodation','travel_agency','tickets','tourism','other') NOT NULL,
    business_location  VARCHAR(160) NOT NULL,
    description        VARCHAR(2000) NOT NULL,
    extra_info         VARCHAR(2000) NULL,
    status             ENUM('draft','pending','info_required','approved','rejected','suspended') NOT NULL DEFAULT 'draft',
    submitted_at       DATETIME NULL,
    reviewed_by        INT UNSIGNED NULL,
    reviewed_at        DATETIME NULL,
    review_note        VARCHAR(500) NULL,
    created_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at         DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id),
    KEY idx_provider_profiles_status (status, submitted_at),
    CONSTRAINT fk_provider_profiles_user FOREIGN KEY (user_id) REFERENCES users (user_id)
      ON UPDATE CASCADE ON DELETE CASCADE,
    CONSTRAINT fk_provider_profiles_reviewer FOREIGN KEY (reviewed_by) REFERENCES users (user_id)
      ON UPDATE CASCADE ON DELETE SET NULL`);

  await h.addColumn("accommodations", "provider_id", "INT UNSIGNED NULL AFTER dest_id");
  await h.addColumn("accommodations", "status", "ENUM('published','hidden') NOT NULL DEFAULT 'published' AFTER image_alt");
  await h.addColumn("accommodations", "max_guests", "TINYINT UNSIGNED NOT NULL DEFAULT 9 AFTER price");
  await h.addColumn("accommodations", "cancellation_policy", "VARCHAR(255) NULL AFTER description");
  await h.addColumn("accommodations", "check_in_time", "VARCHAR(5) NULL AFTER cancellation_policy");
  await h.addColumn("accommodations", "check_out_time", "VARCHAR(5) NULL AFTER check_in_time");
  await h.addColumn("accommodations", "created_at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP");
  await h.addColumn("accommodations", "updated_at", "DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP");
  await h.addIndex("accommodations", "idx_accommodations_provider", "KEY idx_accommodations_provider (provider_id, status)");
  await h.addConstraint("accommodations", "fk_accommodations_provider",
    "FOREIGN KEY (provider_id) REFERENCES users (user_id) ON UPDATE CASCADE ON DELETE RESTRICT");
  await h.addConstraint("accommodations", "chk_accommodations_guests", "CHECK (max_guests BETWEEN 1 AND 9)");
}
