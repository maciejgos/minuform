use super::*;

fn clock(wall_ms: i64, continuous_ms: i64) -> ClockReading {
    ClockReading {
        boot_id: Uuid::from_u128(1),
        wall_ms,
        continuous_ms,
    }
}

fn run_at(
    db: &mut Connection,
    records: &[Value],
    mutation: Option<Mutation>,
    clock: ClockReading,
) -> StoreResult<(Value, bool)> {
    run(db, records, mutation, None, None, || Ok(clock))
}

#[derive(Deserialize)]
struct Fixture {
    name: String,
    journal: Journal,
    steps: Vec<Step>,
    expected: Journal,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Step {
    action: Transition,
    at: i64,
    elapsed_ms: Option<i64>,
    error: Option<String>,
}

#[test]
fn shared_timer_transitions() {
    let fixtures: Vec<Fixture> = serde_json::from_str(include_str!(
        "../../../../../packages/contracts/fixtures/timer-transitions.json"
    ))
    .unwrap();
    for fixture in fixtures {
        let mut journal = fixture.journal;
        for step in fixture.steps {
            let result = journal.transition(step.action, step.at);
            if let Some(error) = step.error {
                assert_eq!(result, Err(error.as_str()), "{}", fixture.name);
            } else {
                result.unwrap();
                assert_eq!(
                    Some(journal.elapsed(step.at)),
                    step.elapsed_ms,
                    "{}",
                    fixture.name
                );
            }
        }
        assert_eq!(journal, fixture.expected, "{}", fixture.name);
    }
}

#[test]
fn sqlite_reopens_and_keeps_recovery_completion_and_outbox_atomic() {
    let dir = std::env::temp_dir().join(format!("minuform-timer-test-{}", Uuid::new_v4()));
    fs::create_dir(&dir).unwrap();
    let path = dir.join("account.sqlite3");
    let project = Uuid::new_v4();
    let records =
        vec![json!({"id": project, "kind": "project", "archived": false, "billable": false})];
    let start = json!({"key": Uuid::new_v4(), "command": {
        "action": "start", "projectId": project, "taskId": null, "description": ""
    }});
    let mut db = database(&path).unwrap();
    let (started, _) = run_at(
        &mut db,
        &records,
        Some(serde_json::from_value(start.clone()).unwrap()),
        clock(1_000, 10),
    )
    .unwrap();
    let session_id = started["active"]["id"].clone();
    assert!(session_id.is_string());
    drop(db);
    let mut db = database(&path).unwrap();
    let (wake, _) = run_at(&mut db, &records, None, clock(3_601_000, 3_600_010)).unwrap();
    assert_eq!(wake["elapsedMs"], 3_600_000);
    let (sleep, _) = run_at(&mut db, &records, None, clock(3_611_000, 3_610_010)).unwrap();
    assert_eq!(sleep["elapsedMs"], 3_610_000);
    assert!(sleep["recovery"].is_null());
    let (jumped, _) = run_at(&mut db, &records, None, clock(4_000_000, 3_610_011)).unwrap();
    assert_eq!(jumped["recovery"]["minimumEndMs"], 1_000);
    assert_eq!(jumped["elapsedMs"], 3_610_000);
    drop(db);
    let mut db = database(&path).unwrap();
    let (regressed, _) = run_at(&mut db, &records, None, clock(2_000, 3_610_020)).unwrap();
    assert_eq!(regressed["recovery"]["minimumEndMs"], 1_000);
    assert_eq!(regressed["elapsedMs"], 3_610_000);

    let stop = json!({"key": Uuid::new_v4(), "command": {
        "action": "stop", "sessionId": session_id, "expectedVersion": 1
    }});
    let (failed, changed) = run_at(
        &mut db,
        &records,
        Some(serde_json::from_value(stop.clone()).unwrap()),
        clock(2_000, 3_610_020),
    )
    .unwrap();
    assert!(!changed);
    assert_eq!(failed["error"]["code"], "clock_recovery");

    db.execute_batch(
        "CREATE TEMP TRIGGER fail_outbox BEFORE INSERT ON timer_outbox
         BEGIN SELECT RAISE(ABORT, 'simulated outbox write failure'); END;",
    )
    .unwrap();
    let mut corrected = stop;
    corrected["command"]["recoveryEndMs"] = json!(3_601_000);
    let failed = run_at(
        &mut db,
        &records,
        Some(serde_json::from_value(corrected.clone()).unwrap()),
        clock(2_000, 3_610_020),
    );
    assert!(failed.is_err());
    drop(db);
    let mut db = database(&path).unwrap();
    let (restored, _) = run_at(&mut db, &records, None, clock(2_000, 3_610_020)).unwrap();
    assert_eq!(restored["active"]["id"], session_id);
    for (table, count) in [("timer_entries", 0), ("timer_receipts", 1), ("timer_outbox", 1)] {
        let sql = format!("SELECT count(*) FROM {table}");
        assert_eq!(db.query_row(&sql, [], |row| row.get::<_, u32>(0)).unwrap(), count);
    }
    let (completed, changed) = run_at(
        &mut db,
        &records,
        Some(serde_json::from_value(corrected.clone()).unwrap()),
        clock(2_000, 3_610_020),
    )
    .unwrap();
    assert!(changed);
    assert_eq!(completed["entry"]["durationMs"], 3_600_000);
    let (replayed, changed) = run_at(
        &mut db,
        &records,
        Some(serde_json::from_value(corrected).unwrap()),
        clock(2_001, 3_610_021),
    )
    .unwrap();
    assert!(!changed);
    assert_eq!(completed, replayed);
    let mut another_start = start;
    another_start["key"] = json!(Uuid::new_v4());
    let (overlap, _) = run_at(
        &mut db,
        &records,
        Some(serde_json::from_value(another_start).unwrap()),
        clock(2_001, 3_610_021),
    )
    .unwrap();
    assert_eq!(overlap["error"]["code"], "overlap");
    assert_eq!(
        db.query_row("SELECT count(*) FROM timer_outbox", [], |row| row
            .get::<_, u32>(0))
            .unwrap(),
        2
    );
    assert_eq!(
        db.query_row("SELECT count(*) FROM timer_entries", [], |row| row
            .get::<_, u32>(0))
            .unwrap(),
        1
    );
    drop(db);
    fs::remove_dir_all(dir).unwrap();
}
#[test]
fn same_boot_relaunch_rejects_a_forward_jump_before_stop() {
    let dir = std::env::temp_dir().join(format!("minuform-timer-clock-{}", Uuid::new_v4()));
    let path = dir.join("account.sqlite3");
    let project = Uuid::new_v4();
    let records =
        vec![json!({"id": project, "kind": "project", "archived": false, "billable": false})];
    let start = Command::Start(Target {
        project_id: project,
        task_id: None,
        description: String::new(),
    });
    let mutation = |command| {
        Some(Mutation {
            key: Uuid::new_v4(),
            command,
        })
    };
    let mut db = database(&path).unwrap();
    let (started, _) = run_at(&mut db, &records, mutation(start), clock(1_000, 1_000)).unwrap();
    let session_id = serde_json::from_value(started["active"]["id"].clone()).unwrap();
    drop(db);

    let mut db = database(&path).unwrap();
    let stop = |recovery_end_ms| Command::Stop {
        version: Version {
            session_id,
            expected_version: 1,
        },
        recovery_end_ms,
    };
    let jumped = clock(3_602_000, 2_000);
    let (failed, changed) = run_at(&mut db, &[], mutation(stop(None)), jumped).unwrap();
    assert!(!changed);
    assert_eq!(failed["error"]["code"], "clock_recovery");
    let (state, _) = run_at(&mut db, &[], None, jumped).unwrap();
    assert_eq!(state["recovery"]["minimumEndMs"], 1_000);
    assert_eq!(state["active"]["version"], 1);
    let (completed, changed) = run_at(&mut db, &[], mutation(stop(Some(2_000))), jumped).unwrap();
    assert!(changed);
    assert_eq!(completed["entry"]["durationMs"], 1_000);
    drop(db);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn paused_legacy_timer_resumes_when_wall_time_reaches_the_last_segment_end() {
    let dir = std::env::temp_dir().join(format!("minuform-timer-migration-{}", Uuid::new_v4()));
    fs::create_dir(&dir).unwrap();
    let path = dir.join("account.sqlite3");
    let db = Connection::open(&path).unwrap();
    db.execute_batch("CREATE TABLE active_timer (
        slot INTEGER PRIMARY KEY, session TEXT NOT NULL, observed_ms INTEGER NOT NULL, recovery INTEGER NOT NULL
    );
    CREATE TABLE timer_entries (session_id TEXT PRIMARY KEY, entry TEXT NOT NULL);
    CREATE TABLE timer_receipts (key TEXT PRIMARY KEY, command TEXT NOT NULL, result TEXT NOT NULL);
    CREATE TABLE timer_outbox (sequence INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE,
        occurred_at_ms INTEGER NOT NULL, command TEXT NOT NULL, result TEXT NOT NULL);
    PRAGMA user_version = 1;").unwrap();
    let id = Uuid::new_v4();
    let session = Session {
        id,
        version: 2,
        category: json!({}),
        journal: Journal {
            segments: vec![Segment {
                start_ms: 1_000,
                end_ms: 2_000,
            }],
            open_since_ms: None,
        },
    };
    db.execute(
        "INSERT INTO active_timer VALUES (1, ?1, 5000, 1)",
        [serde_json::to_string(&session).unwrap()],
    )
    .unwrap();
    drop(db);

    let mut db = database(&path).unwrap();
    let schema_version: u32 = db
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .unwrap();
    assert_eq!(schema_version, 4);
    let resume = || {
        Some(Mutation {
            key: Uuid::new_v4(),
            command: Command::Resume(Version {
                session_id: id,
                expected_version: 2,
            }),
        })
    };
    let (early, changed) = run_at(&mut db, &[], resume(), clock(1_999, 6_000)).unwrap();
    assert!(!changed);
    assert_eq!(early["error"]["code"], "clock_recovery");

    let (resumed, changed) = run_at(&mut db, &[], resume(), clock(2_000, 6_001)).unwrap();
    assert!(changed);
    assert_eq!(resumed["active"]["version"], 3);
    assert_eq!(resumed["elapsedMs"], 1_000);
    assert!(resumed["recovery"].is_null());
    drop(db);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn reboot_uses_wall_time_then_reanchors_clock_detection() {
    let dir = std::env::temp_dir().join(format!("minuform-timer-reboot-{}", Uuid::new_v4()));
    let path = dir.join("account.sqlite3");
    let mut db = database(&path).unwrap();
    let session = Session {
        id: Uuid::new_v4(),
        version: 1,
        category: json!({}),
        journal: Journal {
            segments: vec![],
            open_since_ms: Some(1_000),
        },
    };
    let previous = clock(1_000, 100_000);
    db.execute(
        "INSERT INTO active_timer VALUES (1, ?1, 1000, 0, ?2)",
        params![
            serde_json::to_string(&session).unwrap(),
            serde_json::to_string(&previous).unwrap()
        ],
    )
    .unwrap();
    let after_reboot = ClockReading {
        boot_id: Uuid::from_u128(2),
        ..clock(60_000, 500)
    };
    let (reopened, _) = run_at(&mut db, &[], None, after_reboot).unwrap();
    assert_eq!(reopened["elapsedMs"], 59_000);
    assert!(reopened["recovery"].is_null());
    let jumped = ClockReading {
        wall_ms: 99_000,
        continuous_ms: 1_500,
        ..after_reboot
    };
    let (state, _) = run_at(&mut db, &[], None, jumped).unwrap();
    assert_eq!(state["elapsedMs"], 59_000);
    assert_eq!(state["recovery"]["minimumEndMs"], 1_000);
    drop(db);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn tauri_ipc_scopes_commands_and_replays_completion() {
    use crate::auth::{Account, Auth};
    use tauri::ipc::{CallbackFn, InvokeBody};
    use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};
    use tauri::webview::InvokeRequest;

    let dir = std::env::temp_dir().join(format!("minuform-timer-ipc-{}", Uuid::new_v4()));
    let account = Account {
        user_id: Uuid::new_v4().to_string(),
        workspace_id: Uuid::new_v4().to_string(),
    };
    let project = Uuid::new_v4();
    let cache = catalog_path(&dir, &account).unwrap();
    fs::create_dir_all(cache.parent().unwrap()).unwrap();
    fs::write(
        &cache,
        json!([{"id": project, "kind": "project", "archived": false, "billable": false}])
            .to_string(),
    )
    .unwrap();

    let app = mock_builder()
        .manage(AuthState::new(Auth::with_local_test_account(
            account.clone(),
        )))
        .manage(TimerStorage::new(dir.clone()))
        .invoke_handler(tauri::generate_handler![timer_request])
        .build(mock_context(noop_assets()))
        .unwrap();
    let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    let popover = tauri::WebviewWindowBuilder::new(&app, "menu-bar", Default::default())
        .build()
        .unwrap();
    let request_from = |surface, workspace: &str, mutation: Value, day: Value| {
        get_ipc_response(
            surface,
            InvokeRequest {
                cmd: "timer_request".into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: "tauri://localhost".parse().unwrap(),
                body: InvokeBody::Json(
                    json!({"workspaceId": workspace, "mutation": mutation, "day": day}),
                ),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.into(),
            },
        )
        .map(|body| body.deserialize::<Value>().unwrap())
    };

    let request = |workspace: &str, mutation, day| request_from(&webview, workspace, mutation, day);
    let invoke = |workspace: &str, mutation: Value| request(workspace, mutation, Value::Null);
    assert!(invoke(&Uuid::new_v4().to_string(), Value::Null).is_err());
    let workspace = &account.workspace_id;
    let send = |command| {
        invoke(
            workspace,
            json!({"key": Uuid::new_v4(), "command": command}),
        )
        .unwrap()
    };
    let selection =
        json!({"action": "start", "projectId": project, "taskId": null, "description": ""});
    let started = send(selection);
    let id = &started["active"]["id"];
    assert!(id.is_string(), "{started}");
    let paused = request_from(
        &popover,
        workspace,
        json!({"key": Uuid::new_v4(), "command": {
            "action": "pause", "sessionId": id, "expectedVersion": 1
        }}),
        Value::Null,
    )
    .unwrap();
    assert_eq!(invoke(workspace, Value::Null).unwrap()["active"], paused["active"]);
    assert_eq!(paused["active"]["version"], 2);
    let resumed = send(json!({"action": "resume", "sessionId": id, "expectedVersion": 2}));
    assert_eq!(resumed["active"]["version"], 3);
    let switched = send(json!({
        "action": "switch", "sessionId": id, "expectedVersion": 3,
        "projectId": project, "taskId": null, "description": ""
    }));
    assert_eq!(&switched["entry"]["sessionId"], id);
    let stop = json!({"key": Uuid::new_v4(), "command": {
        "action": "stop", "sessionId": switched["active"]["id"], "expectedVersion": 1
    }});
    let completed = invoke(workspace, stop.clone()).unwrap();
    assert_eq!(completed["entry"]["sessionId"], switched["active"]["id"]);
    assert_eq!(invoke(workspace, stop).unwrap(), completed);
    assert!(invoke(workspace, Value::Null).unwrap()["active"].is_null());
    let start = started["active"]["journal"]["openSinceMs"]
        .as_i64()
        .unwrap();
    let day = json!({"startMs": start - 1, "endMs": start + 60_000});
    let read = request(workspace, Value::Null, day.clone()).unwrap();
    assert!(read["active"].is_null());
    let entries = read["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 2);
    assert!(entries.contains(&completed["entry"]));
    assert!(entries.contains(&switched["entry"]));
    assert_eq!(read["recentProjectIds"], json!([project]));
    assert!(request(&Uuid::new_v4().to_string(), Value::Null, day).is_err());
    let following = request(
        workspace,
        Value::Null,
        json!({"startMs": start + 60_000, "endMs": start + 120_000}),
    )
    .unwrap();
    assert_eq!(following["entries"], json!([]));
    assert_eq!(following["recentProjectIds"], json!([project]));
    let month = request(
        workspace,
        Value::Null,
        json!({"startMs": start - 1, "endMs": start + 31 * 86_400_000}),
    )
    .unwrap();
    assert_eq!(month["entries"], read["entries"]);

    let record = json!({"id": project, "kind": "project", "version": 1,
        "effectiveAt": "1970-01-01T00:00:00.000Z", "archived": false, "billable": false});
    fs::write(
        &cache,
        json!({"records": [record], "revisions": [record]}).to_string(),
    )
    .unwrap();
    let added = send(
        json!({"action": "add_entry", "projectId": project, "taskId": null,
        "description": "Manual", "billable": true, "startMs": start - 60_000, "endMs": start}),
    );
    assert_eq!(added["entry"]["durationMs"], 60_000, "{added}");
    let active = send(json!({
        "action": "start", "projectId": project, "taskId": null, "description": "Current work"
    }))["active"]
        .clone();
    assert!(active["id"].is_string());
    let corrected = send(json!({
        "action": "edit_entry", "entryId": added["entry"]["id"], "expectedVersion": 1,
        "projectId": project, "taskId": null, "description": "Corrected older work",
        "billable": true, "startMs": start - 60_000, "endMs": start
    }));
    assert_eq!(corrected["active"], active);
    let history = request(
        workspace,
        Value::Null,
        json!({"startMs": start - 31 * 86_400_000, "endMs": start + 60_000}),
    )
    .unwrap();
    assert_eq!(history["active"], active);
    assert!(history["entries"].as_array().unwrap().contains(&corrected["entry"]));
    let deleted = send(
        json!({"action": "delete_entry", "entryId": added["entry"]["id"], "expectedVersion": 2}),
    );
    assert_eq!(deleted["entry"]["deleted"], true, "{deleted}");

    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn entry_mutations_keep_timer_and_receipts_across_restart() {
    let dir = std::env::temp_dir().join(format!("minuform-entry-test-{}", Uuid::new_v4()));
    let path = dir.join("account.sqlite3");
    let project = Uuid::new_v4();
    let other_project = Uuid::new_v4();
    let records = [
        json!({"id": other_project, "kind": "project", "version": 1, "effectiveAt": "1970-01-01T00:00:00.001Z",
            "archived": false, "billable": true, "rate": {"hourlyMinor": 25000, "currency": "EUR"}}),
        json!({"id": project, "kind": "project", "version": 1, "effectiveAt": "1970-01-01T00:00:00.001Z",
            "archived": false, "billable": true}),
        json!({"id": project, "kind": "project", "version": 2, "effectiveAt": "1970-01-01T00:00:02.000Z",
            "archived": true, "billable": true}),
    ];
    let mut db = database(&path).unwrap();
    let invoke = |db: &mut Connection, key: Uuid, command: Value| {
        run_at(
            db,
            &records,
            Some(serde_json::from_value(json!({"key": key, "command": command})).unwrap()),
            clock(5_000, 5_000),
        )
        .unwrap()
        .0
    };
    let active = invoke(
        &mut db,
        Uuid::new_v4(),
        json!({
            "action": "start", "projectId": project, "taskId": null, "description": ""
        }),
    )["active"]
        .clone();
    assert!(active.is_object());
    let insert = json!({"action": "add_entry", "projectId": project, "taskId": null, "description": "Manual",
        "startMs": 1_000, "endMs": 2_000, "billable": true});
    let mut future = insert.clone();
    future["endMs"] = json!(5_001);
    let rejected = invoke(&mut db, Uuid::new_v4(), future);
    assert_eq!(rejected["error"]["message"], "End can’t be in the future.");
    let key = Uuid::new_v4();
    let added = invoke(&mut db, key, insert.clone());
    assert_eq!(added["entry"]["durationMs"], 1000);
    assert_eq!(added["active"], active);
    drop(db);
    let mut db = database(&path).unwrap();
    assert_eq!(invoke(&mut db, key, insert.clone()), added);
    let mut edit = insert.clone();
    edit["action"] = json!("edit_entry");
    edit["entryId"] = added["entry"]["id"].clone();
    edit["expectedVersion"] = json!(1);
    edit["endMs"] = json!(1900);
    edit["projectId"] = json!(other_project);
    db.execute_batch(
        "CREATE TEMP TRIGGER fail_outbox BEFORE INSERT ON timer_outbox
         BEGIN SELECT RAISE(ABORT, 'simulated outbox write failure'); END;",
    )
    .unwrap();
    let edit_key = Uuid::new_v4();
    let failed = run_at(
        &mut db,
        &records,
        Some(serde_json::from_value(json!({"key": edit_key, "command": edit})).unwrap()),
        clock(5_000, 5_000),
    );
    assert!(failed.is_err());
    drop(db);
    let mut db = database(&path).unwrap();
    let (restored, _) = run(
        &mut db,
        &records,
        None,
        Some(TimerDay {
            start_ms: 0,
            end_ms: 6_000,
        }),
        None,
        || Ok(clock(5_000, 5_000)),
    )
    .unwrap();
    assert_eq!(restored["entries"], json!([added["entry"]]));
    let edited = invoke(&mut db, edit_key, edit.clone());
    assert_eq!(edited["entry"]["durationMs"], 900);
    assert_eq!(
        edited["entry"]["category"]["projectId"],
        json!(other_project)
    );
    assert!(edited["entry"]["category"]["rate"].is_null());
    let stale = invoke(&mut db, Uuid::new_v4(), edit.clone());
    assert_eq!(stale["error"]["current"]["version"], 2);
    edit["expectedVersion"] = json!(2);
    edit["reprice"] = Value::Null;
    let mismatched = invoke(&mut db, Uuid::new_v4(), edit.clone());
    assert_eq!(mismatched["error"]["code"], "validation");
    edit["reprice"] = json!({"hourlyMinor": 25000, "currency": "EUR"});
    let repricing_key = Uuid::new_v4();
    let repriced = invoke(&mut db, repricing_key, edit.clone());
    assert_eq!(repriced["entry"]["category"]["rate"], edit["reprice"]);
    assert_eq!(invoke(&mut db, repricing_key, edit), repriced);
    let deleted = invoke(
        &mut db,
        Uuid::new_v4(),
        json!({"action": "delete_entry",
        "entryId": added["entry"]["id"], "expectedVersion": 3}),
    );
    assert_eq!(deleted["entry"]["deleted"], true);
    let (day, _) = run(
        &mut db,
        &records,
        None,
        Some(TimerDay {
            start_ms: 0,
            end_ms: 6000,
        }),
        None,
        || Ok(clock(5_000, 5_000)),
    )
    .unwrap();
    assert_eq!(day["entries"], json!([]));
    assert_eq!(day["active"], active);
    let outbox: i64 = db
        .query_row("SELECT count(*) FROM timer_outbox", [], |row| row.get(0))
        .unwrap();
    assert_eq!(outbox, 5);
    drop(db);
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn settings_exports_and_protects_pending_work_by_account() {
    let dir = std::env::temp_dir().join(format!("minuform-settings-test-{}", Uuid::new_v4()));
    let storage = TimerStorage::new(dir.clone());
    let owner = crate::auth::Account {
        user_id: Uuid::new_v4().to_string(),
        workspace_id: Uuid::new_v4().to_string(),
    };
    let other = crate::auth::Account {
        user_id: Uuid::new_v4().to_string(),
        workspace_id: Uuid::new_v4().to_string(),
    };
    let path = timer_path(&storage, &owner).unwrap();
    let mut db = database(&path).unwrap();
    let project = Uuid::new_v4();
    let records = vec![json!({"id": project, "kind": "project", "archived": false, "billable": false})];
    let start = json!({"key": Uuid::new_v4(), "command": {
        "action": "start", "projectId": project, "taskId": null, "description": "Pending owner work"
    }});
    run_at(&mut db, &records, Some(serde_json::from_value(start).unwrap()), clock(1000, 10)).unwrap();
    drop(db);

    assert!(has_local_work(&storage, &owner).unwrap());
    assert!(!has_local_work(&storage, &other).unwrap());
    let exported = export_journal(&storage, &owner).unwrap();
    assert_eq!(exported["pendingMutations"].as_array().unwrap().len(), 1);
    assert_eq!(exported["activeTimer"]["category"]["description"], "Pending owner work");
    let other_export = export_journal(&storage, &other).unwrap();
    assert!(other_export["activeTimer"].is_null());
    assert_eq!(other_export["pendingMutations"], json!([]));
    assert_eq!(export_journal(&storage, &owner).unwrap(), exported);
    fs::remove_dir_all(dir).unwrap();
}
