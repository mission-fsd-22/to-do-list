ALTER TABLE accounts
  ADD COLUMN theme ENUM('light', 'dark') NOT NULL DEFAULT 'light';
