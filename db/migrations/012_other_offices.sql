-- Other cities where a GP's senior partners (founders included) are based, besides
-- the HQ. Each entry reads like "Austin, TX, United States" or "Stockholm, Sweden".
-- The map shows a pin for each, and the GP page lists them. Safe to run more than once.
alter table firms add column if not exists other_offices text[];
