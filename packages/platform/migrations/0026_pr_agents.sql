-- The coding agent that opened a checked pull request (coding-agents.ts), and the signal that told it, for the Coding
-- agents report. Null for checks stored before this, and for inferences: the report leaves those out. The report reads
-- a repository's checks since a date, which idx_analyses_repo (repo_id, created_at) already serves.
ALTER TABLE analyses ADD COLUMN agent TEXT;
ALTER TABLE analyses ADD COLUMN agent_signal TEXT;
