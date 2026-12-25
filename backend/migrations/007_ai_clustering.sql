ALTER TABLE ai_jobs ADD COLUMN kind text NOT NULL DEFAULT 'summary' CHECK (kind IN ('summary', 'cluster'));
ALTER TABLE ai_jobs ADD COLUMN source_version text;
ALTER TABLE ai_jobs ADD COLUMN application jsonb;
ALTER TABLE ai_jobs ADD COLUMN undone_at timestamptz;
