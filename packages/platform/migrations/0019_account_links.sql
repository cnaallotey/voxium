-- What a verification link is for. 'signup' confirms the address an account signed up with; 'change' adds or changes
-- the address of the account in user_id, and works only for that account, signed in. A sign-up link carries the hash of
-- the password chosen with it, put in place only when the link is used, and the hash of a value kept in the browser that
-- asked for it: only that browser is signed in by the link. Links made before have no kind and start no session.
ALTER TABLE email_tokens ADD COLUMN kind TEXT;
ALTER TABLE email_tokens ADD COLUMN password_hash TEXT;
ALTER TABLE email_tokens ADD COLUMN browser_hash TEXT;

-- An impact check asked for with a form: what it is about (a draft or a proposal) and what it found, kept for an hour
-- for whoever ran it, to show it on the page they came from. Only counts, rule ids, paths and messages, never code.
ALTER TABLE impact_runs ADD COLUMN subject TEXT;
ALTER TABLE impact_runs ADD COLUMN result_json TEXT;
