-- Trey chose to show his Word meeting notes (the .docx at the top of each GP's
-- OneDrive folder) to all clients. This switch lets him hide one GP's notes again.
-- Saved emails, NDA agreements and the internal summary stay hidden as before.
-- Safe to run more than once.
alter table firms add column if not exists notes_hidden_from_clients boolean not null default false;
