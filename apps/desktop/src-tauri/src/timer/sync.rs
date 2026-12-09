use super::{database, timer_path, ClockReading, Session, StoreResult, TimerStorage};
use crate::auth::{auth_origin, client, AuthState};
use reqwest::StatusCode;
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::Path;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

#[derive(Deserialize)]
struct Snapshot {
    cursor: String,
    active: Option<Session>,
    entries: Vec<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Page {
    cursor: String,
    changes: Vec<Change>,
    has_more: bool,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum Change {
    Active { active: Option<Session> },
    Entry { entry: Value },
}

struct Pending {
    key: String,
    occurred_at: i64,
    command: Value,
    result: Value,
}

impl Pending {
    fn request(&self) -> Value {
        let action = self.command["action"].as_str().unwrap_or_default();
        let mut body = json!({
            "key": self.key, "occurredAtMs": self.occurred_at, "command": self.command
        });
        if matches!(action, "start" | "switch") {
            body["sessionId"] = self.result["active"]["id"].clone();
            if let Some(rate) = self.result["active"]["category"].get("rate") {
                body["expectedRate"] = rate.clone();
            }
        }
        if action == "add_entry" {
            if let Some(rate) = self.result["entry"]["category"].get("rate") {
                body["expectedRate"] = rate.clone();
            }
        }
        if matches!(action, "add_entry" | "stop" | "switch") {
            body["entryId"] = self.result["entry"]["id"].clone();
        }
        body
    }

    fn blocked_by_conflict(&self, db: &Connection) -> StoreResult<bool> {
        Ok(db.query_row(
            "SELECT EXISTS(SELECT 1 FROM timer_outbox WHERE blocks_pending = 1 AND (
                (json_extract(command, '$.action') IN ('start', 'switch')
                  AND json_extract(result, '$.active.id') = ?1)
                OR json_extract(result, '$.entry.id') = ?2
                OR json_extract(command, '$.sessionId') = ?1
            ))",
            params![
                self.command["sessionId"].as_str(),
                self.command["entryId"].as_str()
            ],
            |row| row.get(0),
        )?)
    }
}

fn next_pending(db: &Connection) -> StoreResult<Option<Pending>> {
    let row = db
        .query_row(
            "SELECT key, occurred_at_ms, command, result FROM timer_outbox
         WHERE rejection IS NULL ORDER BY sequence LIMIT 1",
            [],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                ))
            },
        )
        .optional()?;
    row.map(|(key, occurred_at, command, result)| {
        Ok(Pending {
            key,
            occurred_at,
            command: serde_json::from_str(&command)?,
            result: serde_json::from_str(&result)?,
        })
    })
    .transpose()
}

fn acknowledge(path: &Path, key: &str, rejection: Option<&Value>) -> StoreResult<()> {
    let mut db = database(path)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if let Some(rejection) = rejection {
        tx.execute(
            "UPDATE timer_outbox SET rejection = ?1, blocks_pending = 1 WHERE key = ?2",
            params![rejection.to_string(), key],
        )?;
        // A rejected optimistic write needs authoritative state even when no new revision exists.
        tx.execute("DELETE FROM sync_cursor", [])?;
    } else {
        super::conflict::confirmed(&tx, key)?;
        tx.execute("DELETE FROM timer_outbox WHERE key = ?1", [key])?;
    }
    tx.commit()?;
    Ok(())
}

fn apply_entry(tx: &Transaction<'_>, entry: &Value) -> StoreResult<bool> {
    let session_id = entry["sessionId"]
        .as_str()
        .ok_or("Missing entry session identity")?;
    let changed = tx.execute(
        "INSERT INTO timer_entries (session_id, entry) VALUES (?1, ?2)
         ON CONFLICT(session_id) DO UPDATE SET entry = excluded.entry
         WHERE timer_entries.entry <> excluded.entry",
        params![session_id, entry.to_string()],
    )?;
    Ok(changed != 0)
}

fn apply_active(
    tx: &Transaction<'_>,
    active: Option<Session>,
    clock: ClockReading,
) -> StoreResult<bool> {
    let changed = if let Some(active) = active {
        let reference = active
            .journal
            .open_since_ms
            .map(|_| serde_json::to_string(&clock))
            .transpose()?;
        tx.execute(
            "INSERT INTO active_timer (slot, session, observed_ms, recovery, clock_reference)
             VALUES (1, ?1, ?2, 0, ?3)
             ON CONFLICT(slot) DO UPDATE SET session = excluded.session, observed_ms = excluded.observed_ms,
                recovery = excluded.recovery, clock_reference = excluded.clock_reference
             WHERE active_timer.session <> excluded.session",
            params![serde_json::to_string(&active)?, clock.wall_ms, reference],
        )?
    } else {
        tx.execute("DELETE FROM active_timer", [])?
    };
    Ok(changed != 0)
}

fn apply(
    path: &Path,
    token: &str,
    changes: Vec<Change>,
    reset: bool,
    clock: ClockReading,
) -> StoreResult<bool> {
    let mut db = database(path)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    // If a write arrived during the request, push it first and fetch this page again.
    if next_pending(&tx)?.is_some() {
        return Ok(false);
    }
    let mut changed = false;
    if reset {
        super::conflict::capture(&tx, clock)?;
        changed = tx.execute("DELETE FROM timer_entries", [])? != 0;
        tx.execute(
            "UPDATE timer_outbox SET blocks_pending = 0 WHERE blocks_pending = 1",
            [],
        )?;
    }
    let mut latest_active = None;
    for change in changes {
        match change {
            Change::Active { active } => latest_active = Some(active),
            Change::Entry { entry } => changed |= apply_entry(&tx, &entry)?,
        }
    }
    if let Some(active) = latest_active {
        changed |= apply_active(&tx, active, clock)?;
    }
    if reset || changed {
        super::conflict::apply_server_versions(&tx)?;
    }
    tx.execute("INSERT OR REPLACE INTO sync_cursor VALUES (1, ?1)", [token])?;
    tx.commit()?;
    Ok(changed)
}

async fn sync_workspace(app: &AppHandle) -> StoreResult<()> {
    let storage = app.state::<TimerStorage>();
    let (path, workspace_id, token) = {
        let state = app.state::<AuthState>();
        let auth = state.lock().await;
        let (Some(account), Some(token)) = (auth.local_account()?, auth.access_token.clone())
        else {
            return Ok(());
        };
        (timer_path(&storage, &account)?, account.workspace_id, token)
    };
    let result = sync_path(app, &storage, &path, &workspace_id, &token).await;
    let mut health = storage
        .sync_health
        .lock()
        .map_err(|_| "Couldn’t read sync status.")?;
    let healthy = result.is_ok();
    if health.as_ref() != Some(&(path.clone(), healthy)) {
        *health = Some((path, healthy));
        let _ = app.emit("timer-sync-changed", &workspace_id);
    }
    result
}

async fn sync_path(
    app: &AppHandle,
    storage: &TimerStorage,
    path: &Path,
    workspace_id: &str,
    token: &str,
) -> StoreResult<()> {
    let base = auth_origin()?.join(&format!("/api/v1/workspaces/{workspace_id}/sync/"))?;
    let http = client()?;
    for _ in 0..100 {
        let (pending, blocked) = {
            let db = database(path)?;
            let Some(pending) = next_pending(&db)? else {
                break;
            };
            let blocked = pending.blocked_by_conflict(&db)?;
            (pending, blocked)
        };
        let result: Value = if blocked {
            json!({"error": {"code": "dependency_conflict", "message": "An earlier change needs review."}})
        } else {
            http.post(base.join("push")?)
                .bearer_auth(token)
                .json(&pending.request())
                .send()
                .await?
                .error_for_status()?
                .json()
                .await?
        };
        if result.get("error").is_none() && result.get("active").is_none() {
            return Err("Invalid sync receipt".into());
        }
        acknowledge(path, &pending.key, result.get("error"))?;
        let _ = app.emit("timer-sync-changed", &workspace_id);
    }

    let mut cursor: Option<String> = {
        let db = database(path)?;
        if next_pending(&db)?.is_some() {
            return Ok(());
        }
        db.query_row("SELECT token FROM sync_cursor", [], |row| row.get(0))
            .optional()?
    };
    let mut changes = Vec::new();
    // Publish a complete catch-up together so an old active slot cannot briefly
    // replace a more recent state while successive pages are being downloaded.
    for _ in 0..100 {
        let Some(position) = cursor.take() else { break };
        let response = http
            .get(base.join("pull")?)
            .query(&[("cursor", position)])
            .bearer_auth(token)
            .send()
            .await?;
        if response.status() == StatusCode::CONFLICT {
            break;
        }
        let page: Page = response.error_for_status()?.json().await?;
        changes.extend(page.changes);
        if !page.has_more {
            if apply(path, &page.cursor, changes, false, storage.clock()?)? {
                let _ = app.emit("timer-changed", &workspace_id);
            }
            return Ok(());
        }
        cursor = Some(page.cursor);
    }

    let snapshot: Snapshot = http
        .get(base.join("bootstrap")?)
        .bearer_auth(token)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let changes = std::iter::once(Change::Active {
        active: snapshot.active,
    })
    .chain(
        snapshot
            .entries
            .into_iter()
            .map(|entry| Change::Entry { entry }),
    )
    .collect();
    if apply(path, &snapshot.cursor, changes, true, storage.clock()?)? {
        let _ = app.emit("timer-changed", &workspace_id);
    }
    let _ = app.emit("timer-sync-changed", &workspace_id);
    Ok(())
}

pub(crate) fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            // The desktop auth polling loop renews credentials. Transport failures leave SQLite intact.
            let _ = sync_workspace(&app).await;
            tokio::time::sleep(Duration::from_secs(5)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    #[test]
    fn snapshot_preserves_pending_replay_and_applies_cursor_with_entries() {
        let directory = std::env::temp_dir().join(format!("minuform-sync-{}", Uuid::new_v4()));
        let path = directory.join("journal.sqlite3");
        let key = Uuid::new_v4().to_string();
        let entry_id = Uuid::new_v4().to_string();
        let entry = json!({"id": entry_id, "sessionId": entry_id, "version": 1});
        let clock = ClockReading {
            boot_id: Uuid::new_v4(),
            wall_ms: 20,
            continuous_ms: 20,
        };
        let mut db = database(&path).unwrap();
        let tx = db.transaction().unwrap();
        super::super::save_mutation(
            &tx,
            &key,
            10,
            r#"{"action":"add_entry"}"#,
            &json!({"active": null, "entry": entry}),
        )
        .unwrap();
        apply_entry(&tx, &entry).unwrap();
        tx.commit().unwrap();
        drop(db);

        assert!(!apply(&path, "fresh", vec![], true, clock).unwrap());
        let db = database(&path).unwrap();
        let pending = next_pending(&db).unwrap().unwrap();
        assert_eq!(pending.request()["key"], key);
        assert_eq!(pending.request()["entryId"], entry_id);
        assert_eq!(
            db.query_row("SELECT count(*) FROM timer_entries", [], |row| row
                .get::<_, u32>(0))
                .unwrap(),
            1
        );
        assert_eq!(
            db.query_row("SELECT count(*) FROM sync_cursor", [], |row| row
                .get::<_, u32>(0))
                .unwrap(),
            0
        );
        drop(db);

        acknowledge(&path, &key, None).unwrap();
        assert!(apply(
            &path,
            "fresh",
            vec![Change::Entry {
                entry: entry.clone()
            }],
            true,
            clock
        )
        .unwrap());
        let mut tombstone = entry;
        tombstone["deleted"] = json!(true);
        tombstone["version"] = json!(2);
        let db = database(&path).unwrap();
        db.execute_batch(
            "CREATE TRIGGER fail_cursor BEFORE INSERT ON sync_cursor
            BEGIN SELECT RAISE(ABORT, 'simulated cursor write failure'); END;",
        )
        .unwrap();
        assert!(apply(
            &path,
            "after-delete",
            vec![Change::Entry {
                entry: tombstone.clone()
            }],
            false,
            clock
        )
        .is_err());
        assert_eq!(
            db.query_row("SELECT token FROM sync_cursor", [], |row| row
                .get::<_, String>(0))
                .unwrap(),
            "fresh"
        );
        assert_eq!(
            db.query_row(
                "SELECT json_extract(entry, '$.version') FROM timer_entries",
                [],
                |row| row.get::<_, u32>(0)
            )
            .unwrap(),
            1
        );
        db.execute_batch("DROP TRIGGER fail_cursor").unwrap();
        assert!(apply(
            &path,
            "after-delete",
            vec![Change::Entry { entry: tombstone }],
            false,
            clock
        )
        .unwrap());
        assert_eq!(
            db.query_row("SELECT token FROM sync_cursor", [], |row| row
                .get::<_, String>(0))
                .unwrap(),
            "after-delete"
        );
        assert_eq!(
            db.query_row(
                "SELECT json_extract(entry, '$.deleted') FROM timer_entries",
                [],
                |row| row.get::<_, bool>(0)
            )
            .unwrap(),
            true
        );
        drop(db);
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn rejected_work_is_retained_and_only_its_queued_dependents_are_blocked() {
        let directory = std::env::temp_dir().join(format!("minuform-sync-{}", Uuid::new_v4()));
        let path = directory.join("journal.sqlite3");
        let key = Uuid::new_v4().to_string();
        let session_id = Uuid::new_v4().to_string();
        let mut db = database(&path).unwrap();
        let tx = db.transaction().unwrap();
        super::super::save_mutation(
            &tx,
            &key,
            10,
            r#"{"action":"start"}"#,
            &json!({"active": {"id": session_id, "journal": {"segments": [], "openSinceMs": 10}}}),
        )
        .unwrap();
        tx.commit().unwrap();
        drop(db);

        let error = json!({"code": "active_timer"});
        acknowledge(&path, &key, Some(&error)).unwrap();
        let db = database(&path).unwrap();
        assert!(next_pending(&db).unwrap().is_none());
        let pause = Pending {
            key: Uuid::new_v4().to_string(),
            occurred_at: 20,
            command: json!({"action": "pause", "sessionId": session_id}),
            result: Value::Null,
        };
        assert!(pause.blocked_by_conflict(&db).unwrap());
        let unrelated = Pending {
            command: json!({"action":"start"}),
            ..pause
        };
        assert!(!unrelated.blocked_by_conflict(&db).unwrap());
        let clock = ClockReading {
            boot_id: Uuid::new_v4(),
            wall_ms: 20,
            continuous_ms: 20,
        };
        apply(&path, "reconciled", vec![], true, clock).unwrap();
        let saved: (String, String, bool) = db
            .query_row(
                "SELECT result, rejection, blocks_pending FROM timer_outbox WHERE key = ?1",
                [&key],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert!(saved.0.contains(&session_id));
        assert_eq!(saved.1, error.to_string());
        assert!(!saved.2);
        drop(db);
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn losing_timer_keeps_segments_across_restart_and_failed_recovery() {
        let directory = std::env::temp_dir().join(format!("minuform-sync-{}", Uuid::new_v4()));
        let path = directory.join("journal.sqlite3");
        let project_id = Uuid::new_v4();
        let records = vec![json!({
            "kind": "project", "id": project_id, "archived": false, "clientId": null,
            "billable": false, "effectiveAt": "1970-01-01T00:00:00Z", "version": 1
        })];
        let clock = |ms| ClockReading {
            boot_id: Uuid::nil(),
            wall_ms: ms,
            continuous_ms: ms,
        };
        let mut db = database(&path).unwrap();
        let start = Uuid::new_v4();
        let change = |db: &mut Connection, key: Uuid, command: Value, ms| {
            let mutation =
                serde_json::from_value(json!({ "key": key, "command": command })).unwrap();
            super::super::run(db, &records, Some(mutation), None, None, || Ok(clock(ms)))
                .unwrap()
                .0
        };
        let started = change(
            &mut db,
            start,
            json!({
                "action": "start", "projectId": project_id, "taskId": null, "description": "Losing timer"
            }),
            10,
        );
        let id = started["active"]["id"].clone();
        let pause = Uuid::new_v4();
        assert_eq!(
            change(
                &mut db,
                pause,
                json!({
                    "action": "pause", "sessionId": id, "expectedVersion": 1
                }),
                20
            )["elapsedMs"],
            10
        );
        let resume = Uuid::new_v4();
        assert_eq!(
            change(
                &mut db,
                resume,
                json!({
                    "action": "resume", "sessionId": id, "expectedVersion": 2
                }),
                30
            )["active"]["version"],
            3
        );
        drop(db);
        acknowledge(
            &path,
            &start.to_string(),
            Some(&json!({"code": "active_timer"})),
        )
        .unwrap();
        for key in [pause, resume] {
            let db = database(&path).unwrap();
            let pending = next_pending(&db).unwrap().unwrap();
            assert_eq!(pending.key, key.to_string());
            assert!(pending.blocked_by_conflict(&db).unwrap());
            acknowledge(
                &path,
                &pending.key,
                Some(&json!({"code": "dependency_conflict"})),
            )
            .unwrap();
        }
        let winning_id = Uuid::new_v4();
        let winner = serde_json::from_value(json!({
            "id": winning_id, "version": 1, "category": started["active"]["category"],
            "journal": { "segments": [], "openSinceMs": 35 }
        }))
        .unwrap();
        apply(
            &path,
            "reconciled",
            vec![Change::Active {
                active: Some(winner),
            }],
            true,
            clock(40),
        )
        .unwrap();
        let mut db = database(&path).unwrap();
        let sample = super::super::conflict::read(&db).unwrap();
        assert_eq!(sample["active"]["id"], json!(winning_id));
        assert_eq!(sample["drafts"].as_array().unwrap().len(), 1);
        let draft = &sample["drafts"][0];
        assert_eq!(
            draft["local"]["segments"],
            json!([
                { "startMs": 10, "endMs": 20 }, { "startMs": 30, "endMs": 40 }
            ])
        );
        let draft_id = draft["id"].as_str().unwrap();
        let resolve = |db: &mut Connection, key: Uuid, end| {
            let mutation = serde_json::from_value(json!({ "key": key, "command": {
                "action": "add_entry", "projectId": project_id, "taskId": null, "description": "",
                "startMs": 31, "endMs": end, "billable": false
            }}))
            .unwrap();
            super::super::run(
                db,
                &records,
                Some(mutation),
                None,
                Some(super::super::conflict::Resolution {
                    id: draft_id.to_owned(),
                    segment: Some(1),
                }),
                || Ok(clock(41)),
            )
            .unwrap()
            .0
        };
        assert_eq!(
            resolve(&mut db, Uuid::new_v4(), 42)["error"]["code"],
            "validation"
        );
        assert_eq!(
            resolve(&mut db, Uuid::new_v4(), 38)["error"]["code"],
            "overlap"
        );
        let key = Uuid::new_v4();
        let accepted = resolve(&mut db, key, 35);
        assert_eq!(accepted["entry"]["durationMs"], 4);
        drop(db);

        let mut db = database(&path).unwrap();
        assert_eq!(
            super::super::conflict::read(&db).unwrap()["drafts"][0]["pending"],
            true
        );
        assert_eq!(resolve(&mut db, key, 35), accepted);
        let failure = json!({"code": "overlap", "message": "Server overlap"});
        acknowledge(&path, &key.to_string(), Some(&failure)).unwrap();
        apply(&path, "retry", vec![], true, clock(45)).unwrap();
        let after = super::super::conflict::read(&db).unwrap();
        assert_eq!(after["drafts"].as_array().unwrap().len(), 1);
        assert_eq!(after["drafts"][0]["retryError"], failure);
        assert_eq!(after["drafts"][0]["resolvedSegments"], json!([]));
        assert_eq!(after["drafts"][0]["pending"], false);
        assert_eq!(after["drafts"][0]["local"], draft["local"]);

        let next = Uuid::new_v4();
        assert_eq!(resolve(&mut db, next, 34)["entry"]["durationMs"], 3);
        acknowledge(&path, &next.to_string(), None).unwrap();
        assert_eq!(
            super::super::conflict::read(&db).unwrap()["drafts"][0]["resolvedSegments"],
            json!([1])
        );
        super::super::run(
            &mut db,
            &records,
            None,
            None,
            Some(super::super::conflict::Resolution {
                id: draft_id.to_owned(),
                segment: Some(0),
            }),
            || Ok(clock(46)),
        )
        .unwrap();
        assert_eq!(
            super::super::conflict::read(&db).unwrap()["drafts"],
            json!([])
        );
        drop(db);
        std::fs::remove_dir_all(directory).unwrap();
    }
}
