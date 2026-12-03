export const description = "Stored files (uploaded photos kept in the database when STORAGE_DRIVER=database)";

export async function up(h) {
  await h.createTable("stored_files", `
    area       VARCHAR(40)  NOT NULL,
    name       VARCHAR(120) NOT NULL,
    part       INT UNSIGNED NOT NULL,
    parts      INT UNSIGNED NOT NULL,
    size       INT UNSIGNED NOT NULL,
    data       MEDIUMBLOB   NOT NULL,
    created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (area, name, part)`);
}
