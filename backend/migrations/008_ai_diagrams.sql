ALTER TABLE ai_jobs DROP CONSTRAINT ai_jobs_kind_check;
ALTER TABLE ai_jobs ADD CONSTRAINT ai_jobs_kind_check CHECK (kind IN ('summary', 'cluster', 'diagram'));
ALTER TABLE ai_jobs ADD COLUMN edit_revision integer NOT NULL DEFAULT 0 CHECK (edit_revision >= 0);
