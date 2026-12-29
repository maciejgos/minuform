CREATE TABLE "agent_grants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"client_id" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"resource" text NOT NULL,
	"scope" text[] NOT NULL,
	"challenge" text NOT NULL,
	"state" text NOT NULL,
	"consent_hash" text,
	"code_hash" text,
	"consumed" integer DEFAULT 0 NOT NULL,
	"token_hash" text,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "agent_grants_consent_hash_unique" UNIQUE("consent_hash"),
	CONSTRAINT "agent_grants_code_hash_unique" UNIQUE("code_hash"),
	CONSTRAINT "agent_grants_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "agent_limits" (
	"bucket" integer PRIMARY KEY NOT NULL,
	"minute" timestamp with time zone NOT NULL,
	"calls" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_grants" ADD CONSTRAINT "agent_grants_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_grants_expiry" ON "agent_grants" USING btree ("expires_at");