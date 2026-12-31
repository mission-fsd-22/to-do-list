CREATE TABLE IF NOT EXISTS tasks (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,
  account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  modified_by_account_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  title VARCHAR(255) NOT NULL,
  priority ENUM('LOW', 'MEDIUM', 'HIGH') NOT NULL,
  status ENUM('TODO', 'DONE') NOT NULL,
  start_date DATE NULL,
  due_date DATE NULL,
  content JSON NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  completed_at TIMESTAMP(3) NULL,
  CONSTRAINT fk_tasks_account FOREIGN KEY (account_id) REFERENCES accounts(id),
  CONSTRAINT fk_tasks_modified_by FOREIGN KEY (modified_by_account_id) REFERENCES accounts(id),
  INDEX ix_tasks_account_updated_id (account_id, updated_at, id)
) ENGINE=InnoDB;
