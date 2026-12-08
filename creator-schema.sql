CREATE TABLE IF NOT EXISTS creator_attempts (
  subject TEXT NOT NULL,
  window INTEGER NOT NULL,
  attempts INTEGER NOT NULL,
  PRIMARY KEY (subject, window)
);
