-- Which saved person is the signed-in user, so "you" joins every new split automatically.
ALTER TABLE users ADD COLUMN me_person_id TEXT;
