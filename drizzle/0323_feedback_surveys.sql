-- Feedback forms open to anyone (a null clan is a report from the apex or a clanless sender), with
-- the structured answers, screenshots, browser info and the sender's context; "me too" votes on
-- feature requests; and Anvil's own platform surveys (lib/platformSurvey).
ALTER TABLE "feedback" ALTER COLUMN "clan_id" DROP NOT NULL;
ALTER TABLE "feedback" ADD COLUMN IF NOT EXISTS "details" text;
ALTER TABLE "feedback" ADD COLUMN IF NOT EXISTS "attachments" text;
ALTER TABLE "feedback" ADD COLUMN IF NOT EXISTS "client_info" text;
ALTER TABLE "feedback" ADD COLUMN IF NOT EXISTS "context" text;
CREATE INDEX IF NOT EXISTS "feedback_kind_idx" ON "feedback" ("kind");

CREATE TABLE IF NOT EXISTS "feedback_votes" (
  "id" serial PRIMARY KEY,
  "feedback_id" integer NOT NULL REFERENCES "feedback"("id") ON DELETE CASCADE,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "created_at" text DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS') NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "feedback_votes_unique" ON "feedback_votes" ("feedback_id", "user_id");

CREATE TABLE IF NOT EXISTS "platform_surveys" (
  "id" serial PRIMARY KEY,
  "slug" text NOT NULL,
  "title" text NOT NULL,
  "intro" text,
  "status" text DEFAULT 'draft' NOT NULL,
  "closes_at" text,
  "created_by_user_id" integer REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" text DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS') NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "platform_surveys_slug_unique" ON "platform_surveys" ("slug");

CREATE TABLE IF NOT EXISTS "platform_survey_questions" (
  "id" serial PRIMARY KEY,
  "survey_id" integer NOT NULL REFERENCES "platform_surveys"("id") ON DELETE CASCADE,
  "position" integer DEFAULT 0 NOT NULL,
  "type" text NOT NULL,
  "prompt" text NOT NULL,
  "options" text,
  "max_picks" integer,
  "required" boolean DEFAULT false NOT NULL
);
CREATE INDEX IF NOT EXISTS "platform_survey_questions_survey_idx" ON "platform_survey_questions" ("survey_id");

CREATE TABLE IF NOT EXISTS "platform_survey_responses" (
  "id" serial PRIMARY KEY,
  "survey_id" integer NOT NULL REFERENCES "platform_surveys"("id") ON DELETE CASCADE,
  "user_id" integer NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "answers" text NOT NULL,
  "context" text,
  "completed_at" text,
  "created_at" text DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS') NOT NULL,
  "updated_at" text DEFAULT to_char(now() at time zone 'utc', 'YYYY-MM-DD HH24:MI:SS') NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "platform_survey_responses_unique" ON "platform_survey_responses" ("survey_id", "user_id");
