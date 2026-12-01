-- Why each part of a drafted system map was suggested, as JSON, with the repository it was found in, so that the System
-- page shows a person only the evidence from repositories they can open. Null for a draft a person wrote.
ALTER TABLE org_system_drafts ADD COLUMN evidence_json TEXT;
