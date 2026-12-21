-- Accounts that sign in with their own OpenAI API key instead of Sign in with ChatGPT.
-- For these, access_token holds the sealed key and refresh_token stays NULL.
ALTER TABLE users ADD COLUMN kind TEXT NOT NULL DEFAULT 'chatgpt';
