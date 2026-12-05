CREATE TABLE "sync_changes" (
	"workspace_id" uuid NOT NULL,
	"revision" bigint NOT NULL,
	"change" jsonb NOT NULL,
	CONSTRAINT "sync_changes_workspace_id_revision_pk" PRIMARY KEY("workspace_id","revision")
);
--> statement-breakpoint
CREATE TABLE "sync_heads" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"revision" bigint NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sync_changes" ADD CONSTRAINT "sync_changes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_heads" ADD CONSTRAINT "sync_heads_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE FUNCTION record_workspace_sync_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  scope uuid := COALESCE(NEW.workspace_id, OLD.workspace_id);
  next_revision bigint;
  payload jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM workspaces WHERE id = scope) THEN
    RETURN NULL;
  END IF;
  IF TG_TABLE_NAME = 'active_timers' THEN
    payload := jsonb_build_object('kind', 'active', 'active', NEW.session);
  ELSE
    payload := jsonb_build_object('kind', 'entry', 'entry', NEW.entry);
  END IF;
  INSERT INTO sync_heads(workspace_id, revision) VALUES (scope, 1)
    ON CONFLICT (workspace_id) DO UPDATE SET revision = sync_heads.revision + 1
    RETURNING revision INTO next_revision;
  INSERT INTO sync_changes VALUES (scope, next_revision, payload);
  DELETE FROM sync_changes WHERE workspace_id = scope AND revision <= next_revision - 10000;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER active_timer_sync AFTER INSERT OR UPDATE OR DELETE ON active_timers
  FOR EACH ROW EXECUTE FUNCTION record_workspace_sync_change();
--> statement-breakpoint
CREATE TRIGGER timer_entry_sync AFTER INSERT OR UPDATE ON timer_entries
  FOR EACH ROW EXECUTE FUNCTION record_workspace_sync_change();
