CREATE TABLE "catalog_mutations" (
	"workspace_id" uuid NOT NULL,
	"key" uuid NOT NULL,
	"fingerprint" text NOT NULL,
	"record" jsonb NOT NULL,
	CONSTRAINT "catalog_mutations_workspace_id_key_pk" PRIMARY KEY("workspace_id","key")
);
--> statement-breakpoint
CREATE TABLE "catalog_revisions" (
	"workspace_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"version" integer NOT NULL,
	"effective_at" timestamp with time zone NOT NULL,
	"fields" jsonb NOT NULL,
	CONSTRAINT "catalog_revisions_workspace_id_id_version_pk" PRIMARY KEY("workspace_id","id","version"),
	CONSTRAINT "catalog_version_positive" CHECK ("catalog_revisions"."version" > 0)
);
--> statement-breakpoint
ALTER TABLE "catalog_mutations" ADD CONSTRAINT "catalog_mutations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_revisions" ADD CONSTRAINT "catalog_revisions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;