mod conflict;
mod entry;
pub(crate) mod sync;

use crate::{
    auth::{auth_origin, AuthState},
    catalog::catalog_path,
};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::ffi::{c_char, c_int, c_void, CStr};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Runtime, State};
use uuid::Uuid;

const STORAGE_ERROR: &str = "Couldn’t open or save the local timer journal.";

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Segment {
    start_ms: i64,
    end_ms: i64,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Journal {
    segments: Vec<Segment>,
    open_since_ms: Option<i64>,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Transition {
    Pause,
    Resume,
    Stop,
}

impl Journal {
    fn boundary(&self) -> i64 {
        self.open_since_ms
            .or_else(|| self.segments.last().map(|segment| segment.end_ms))
            .unwrap_or(0)
    }

    fn elapsed(&self, now: i64) -> i64 {
        self.segments
            .iter()
            .map(|segment| segment.end_ms - segment.start_ms)
            .sum::<i64>()
            + self.open_since_ms.map_or(0, |open| (now - open).max(0))
    }

    fn transition(&mut self, action: Transition, now: i64) -> Result<(), &'static str> {
        let open = self.open_since_ms;
        if (matches!(action, Transition::Pause) && open.is_none())
            || (matches!(action, Transition::Resume) && open.is_some())
        {
            return Err("invalid_transition");
        }
        if (open.is_some() || matches!(action, Transition::Resume)) && now < self.boundary() {
            return Err("clock_recovery");
        }
        self.open_since_ms = if matches!(action, Transition::Resume) {
            Some(now)
        } else {
            if let Some(start_ms) = open {
                self.segments.push(Segment {
                    start_ms,
                    end_ms: now,
                });
            }
            None
        };
        Ok(())
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Target {
    project_id: Uuid,
    task_id: Option<Uuid>,
    description: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Version {
    session_id: Uuid,
    expected_version: u32,
}

#[derive(Deserialize, Serialize)]
#[serde(
    tag = "action",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
enum Command {
    AddEntry(entry::Details),
    EditEntry {
        #[serde(flatten)]
        version: entry::EntryVersion,
        #[serde(flatten)]
        details: entry::Details,
    },
    DeleteEntry(entry::EntryVersion),
    Start(Target),
    Pause(Version),
    Resume(Version),
    Stop {
        #[serde(flatten)]
        version: Version,
        #[serde(skip_serializing_if = "Option::is_none")]
        recovery_end_ms: Option<i64>,
    },
    Switch {
        #[serde(flatten)]
        version: Version,
        #[serde(flatten)]
        target: Target,
    },
}

#[derive(Deserialize, Serialize)]
struct Mutation {
    key: Uuid,
    command: Command,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Session {
    id: Uuid,
    version: u32,
    category: Value,
    journal: Journal,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimerDay {
    start_ms: i64,
    end_ms: i64,
}

type StoreResult<T> = Result<T, Box<dyn std::error::Error>>;

fn database(path: &Path) -> StoreResult<Connection> {
    fs::create_dir_all(path.parent().ok_or(STORAGE_ERROR)?)?;
    let mut db = Connection::open(path)?;
    db.busy_timeout(std::time::Duration::from_secs(5))?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let version: u32 = tx.pragma_query_value(None, "user_version", |row| row.get(0))?;
    match version {
        0 => tx.execute_batch(
            "CREATE TABLE active_timer (
                slot INTEGER PRIMARY KEY CHECK (slot = 1),
                session TEXT NOT NULL, observed_ms INTEGER NOT NULL, recovery INTEGER NOT NULL,
                clock_reference TEXT
             );
             CREATE TABLE timer_entries (session_id TEXT PRIMARY KEY, entry TEXT NOT NULL);
             CREATE TABLE timer_receipts (key TEXT PRIMARY KEY, command TEXT NOT NULL, result TEXT NOT NULL);
             CREATE TABLE timer_outbox (
                sequence INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE,
                occurred_at_ms INTEGER NOT NULL, command TEXT NOT NULL, result TEXT NOT NULL
             );
             PRAGMA user_version = 2;",
        )?,
        1 => tx.execute_batch(
            "ALTER TABLE active_timer ADD COLUMN clock_reference TEXT;
             PRAGMA user_version = 2;",
        )?,
        2..=4 => {}
        _ => return Err(STORAGE_ERROR.into()),
    }
    if version < 3 {
        tx.execute_batch(
            "ALTER TABLE timer_outbox ADD COLUMN rejection TEXT;
             ALTER TABLE timer_outbox ADD COLUMN blocks_pending INTEGER NOT NULL DEFAULT 0;
             CREATE TABLE sync_cursor (slot INTEGER PRIMARY KEY CHECK (slot = 1), token TEXT NOT NULL);
             PRAGMA user_version = 3;",
        )?;
    }
    if version < 4 {
        tx.execute_batch(
            "CREATE TABLE timer_conflicts (
                id TEXT PRIMARY KEY, session_id TEXT NOT NULL, draft TEXT NOT NULL,
                pending_key TEXT UNIQUE, pending_segment INTEGER, server_entry TEXT,
                resolved_segments TEXT NOT NULL DEFAULT '[]', retry_error TEXT
             );
             ALTER TABLE timer_outbox ADD COLUMN reviewed INTEGER NOT NULL DEFAULT 0;
             DELETE FROM sync_cursor;
             PRAGMA user_version = 4;",
        )?;
    }
    tx.commit()?;
    Ok(db)
}

fn effective_rate(records: &[Value], project: &Value) -> Value {
    if project["rate"].is_null() {
        records
            .iter()
            .find(|record| record["kind"] == "workspace_rate")
            .map_or(Value::Null, |record| record["rate"].clone())
    } else {
        project["rate"].clone()
    }
}

fn category(records: &[Value], target: &Target) -> Option<Value> {
    let eligible = |record: &&Value| record["archived"] == false;
    let project_id = target.project_id.to_string();
    let project = records
        .iter()
        .filter(eligible)
        .find(|record| record["id"] == project_id && record["kind"] == "project")?;
    let client = &project["clientId"];
    if !client.is_null()
        && !records
            .iter()
            .filter(eligible)
            .any(|record| record["id"] == *client && record["kind"] == "client")
    {
        return None;
    }
    if let Some(task) = target.task_id {
        let task = task.to_string();
        if !records.iter().filter(eligible).any(|record| {
            record["id"] == task && record["kind"] == "task" && record["projectId"] == project_id
        }) {
            return None;
        }
    }
    let rate = effective_rate(records, project);
    Some(json!({
        "projectId": target.project_id, "taskId": target.task_id, "description": target.description,
        "clientId": client, "billable": project["billable"], "rate": rate
    }))
}

fn view(active: Option<&Session>, now: i64, recovery: bool) -> Value {
    json!({
        "active": active,
        "elapsedMs": active.map_or(0, |active| active.journal.elapsed(now)),
        "recovery": active.filter(|_| recovery).map(|active| json!({"minimumEndMs": active.journal.boundary()}))
    })
}

fn failure(code: &str, message: &str) -> Value {
    json!({"error": {"code": code, "message": message}})
}

fn clock_error() -> Value {
    failure(
        "clock_recovery",
        "Choose an end time to recover this timer.",
    )
}

#[derive(Clone, Copy, Deserialize, Serialize)]
struct ClockReading {
    boot_id: Uuid,
    wall_ms: i64,
    continuous_ms: i64,
}

impl ClockReading {
    fn predicted_wall(self, reference: Self) -> Option<i64> {
        if self.boot_id != reference.boot_id || self.continuous_ms < reference.continuous_ms {
            return None;
        }
        Some(reference.wall_ms + self.continuous_ms - reference.continuous_ms)
    }
}

pub struct TimerStorage {
    app_data: PathBuf,
    boot_id: Uuid,
    sync_health: Mutex<Option<(PathBuf, bool)>>,
}

impl TimerStorage {
    pub fn new(app_data: PathBuf) -> Self {
        Self {
            app_data,
            sync_health: Mutex::new(None),
            // A process-local reference still detects jumps if the kernel ID is unavailable.
            boot_id: boot_session_id().unwrap_or_else(Uuid::new_v4),
        }
    }

    fn clock(&self) -> Result<ClockReading, &'static str> {
        Ok(ClockReading {
            boot_id: self.boot_id,
            wall_ms: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_err(|_| STORAGE_ERROR)?
                .as_millis() as i64,
            continuous_ms: continuous_ms(),
        })
    }
}

fn boot_session_id() -> Option<Uuid> {
    extern "C" {
        fn sysctlbyname(
            name: *const c_char,
            old_value: *mut c_void,
            old_len: *mut usize,
            new_value: *mut c_void,
            new_len: usize,
        ) -> c_int;
    }
    let mut buffer = [0u8; 37];
    let mut len = buffer.len();
    // Read the kernel's UUID string for the current macOS boot.
    let result = unsafe {
        sysctlbyname(
            c"kern.bootsessionuuid".as_ptr(),
            buffer.as_mut_ptr().cast(),
            &mut len,
            std::ptr::null_mut(),
            0,
        )
    };
    if result != 0 {
        return None;
    }
    let value = CStr::from_bytes_until_nul(buffer.get(..len)?)
        .ok()?
        .to_str()
        .ok()?;
    Uuid::parse_str(value).ok()
}

// macOS continuous time advances through system sleep.
fn continuous_ms() -> i64 {
    #[repr(C)]
    struct Timebase {
        numerator: u32,
        denominator: u32,
    }
    extern "C" {
        fn mach_continuous_time() -> u64;
        fn mach_timebase_info(info: *mut Timebase) -> i32;
    }
    let mut info = Timebase {
        numerator: 1,
        denominator: 1,
    };
    // These kernel APIs only read the clock and write the supplied timebase.
    unsafe {
        mach_timebase_info(&mut info);
        (i128::from(mach_continuous_time()) * i128::from(info.numerator)
            / i128::from(info.denominator)
            / 1_000_000) as i64
    }
}

fn save_receipt(tx: &Transaction<'_>, key: &str, command: &str, result: &Value) -> StoreResult<()> {
    tx.execute(
        "INSERT INTO timer_receipts VALUES (?1, ?2, ?3)",
        params![key, command, result.to_string()],
    )?;
    Ok(())
}

fn execute(
    tx: &Transaction<'_>,
    active: Option<&Session>,
    mutation: Mutation,
    records: &[Value],
    clock: ClockReading,
    recovery: bool,
    elapsed_at: i64,
    resolution: Option<&conflict::Resolution>,
) -> StoreResult<(Value, bool)> {
    let now = clock.wall_ms;
    let key = mutation.key.to_string();
    let command = serde_json::to_string(&mutation.command)?;
    let error = |code, message| Ok((failure(code, message), false));
    let receipt: Option<(String, String)> = tx
        .query_row(
            "SELECT command, result FROM timer_receipts WHERE key = ?1",
            [&key],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    if let Some((original, result)) = receipt {
        return if original == command {
            Ok((serde_json::from_str(&result)?, false))
        } else {
            error(
                "idempotency_conflict",
                "This key already belongs to a different timer command.",
            )
        };
    }

    if let Some(resolution) = resolution {
        if !conflict::permits(tx, resolution, Some(&mutation.command))? {
            return error("validation", "This draft changed or the interval extends outside the recorded segment.");
        }
    }

    let entry_command = match &mutation.command {
        Command::AddEntry(details) => Some((None, Some(details))),
        Command::EditEntry { version, details } => Some((Some(version), Some(details))),
        Command::DeleteEntry(version) => Some((Some(version), None)),
        _ => None,
    };
    if let Some((version, details)) = entry_command {
        let entry = entry::mutate(
            tx,
            version,
            details,
            records,
            active.map(|session| &session.journal),
            now,
        )?;
        if entry.get("error").is_some() {
            return Ok((entry, false));
        }
        let mut result = view(active, elapsed_at, recovery);
        result["entry"] = entry;
        save_mutation(tx, &key, now, &command, &result)?;
        return Ok((result, true));
    }

    let (version, target, transition, edited_end) = match &mutation.command {
        Command::AddEntry(_) | Command::EditEntry { .. } | Command::DeleteEntry(_) => {
            unreachable!()
        }
        Command::Start(target) => (None, Some(target), None, None),
        Command::Pause(version) => (Some(version), None, Some(Transition::Pause), None),
        Command::Resume(version) => (Some(version), None, Some(Transition::Resume), None),
        Command::Stop {
            version,
            recovery_end_ms,
        } => {
            let completed: Option<String> = tx
                .query_row(
                    "SELECT entry FROM timer_entries WHERE session_id = ?1",
                    [version.session_id.to_string()],
                    |row| row.get(0),
                )
                .optional()?;
            if let Some(completed) = completed {
                let mut result = view(active, elapsed_at, recovery);
                result["entry"] = serde_json::from_str(&completed)?;
                save_receipt(tx, &key, &command, &result)?;
                return Ok((result, false));
            }
            (
                Some(version),
                None,
                Some(Transition::Stop),
                *recovery_end_ms,
            )
        }
        Command::Switch { version, target } => {
            (Some(version), Some(target), Some(Transition::Stop), None)
        }
    };
    if let Some(version) = version {
        if !active.is_some_and(|session| {
            session.id == version.session_id && session.version == version.expected_version
        }) {
            return error(
                "stale_version",
                "The active timer changed. Refresh and retry.",
            );
        }
    } else if active.is_some() {
        return error("active_timer", "Finish or switch the active timer first.");
    }

    let mut entry = None;
    let mut completed_id = None;
    let mut next = None;
    if let (Some(session), Some(transition)) = (active, transition) {
        let mut journal = session.journal.clone();
        let end = edited_end.unwrap_or(now);
        if edited_end.is_some()
            && (journal.open_since_ms.is_none()
                || !(journal.boundary()..=8_640_000_000_000_000).contains(&end))
        {
            return error(
                "validation",
                "Choose an end at or after the open segment start.",
            );
        }
        if journal.open_since_ms.is_some() && recovery && edited_end.is_none() {
            return Ok((clock_error(), false));
        }
        if journal.open_since_ms.is_none()
            && (matches!(transition, Transition::Resume) || target.is_some())
            && now < journal.boundary()
        {
            return error(
                "clock_recovery",
                "The clock is behind the last recorded segment. Try again when it catches up.",
            );
        }
        if let Err(code) = journal.transition(transition, end) {
            return if code == "clock_recovery" {
                Ok((clock_error(), false))
            } else {
                error(code, "This action is invalid for the current timer state.")
            };
        }
        if matches!(transition, Transition::Stop) {
            completed_id = Some(session.id);
            entry = Some(json!({
                "id": Uuid::new_v4(), "sessionId": session.id, "version": 1,
                "category": session.category, "durationMs": journal.elapsed(end), "segments": journal.segments
            }));
        } else {
            next = Some(Session {
                id: session.id,
                version: session.version + 1,
                category: session.category.clone(),
                journal,
            });
        }
    }
    if let Some(target) = target {
        let Some(category) =
            category(records, target).filter(|_| target.description.encode_utf16().count() <= 4000)
        else {
            return error(
                "validation",
                "Choose an active project and a task belonging to it.",
            );
        };
        next = Some(Session {
            id: Uuid::new_v4(),
            version: 1,
            category,
            journal: Journal {
                segments: Vec::new(),
                open_since_ms: Some(now),
            },
        });
    }

    let open = next.as_ref().and_then(|next| next.journal.open_since_ms);
    let segments: Vec<Segment> = entry
        .as_ref()
        .map(|entry| serde_json::from_value(entry["segments"].clone()))
        .transpose()?
        .unwrap_or_default();
    if open.is_some() || !segments.is_empty() {
        let conflict: bool = tx.query_row(
            "SELECT EXISTS (
                SELECT 1 FROM timer_entries, json_each(entry, '$.segments') AS prior
                WHERE json_extract(entry, '$.deleted') IS NOT 1
                AND json_extract(prior.value, '$.endMs') > json_extract(prior.value, '$.startMs')
                AND (json_extract(prior.value, '$.endMs') > ?1 OR EXISTS (
                    SELECT 1 FROM json_each(?2) AS proposed
                    WHERE max(json_extract(prior.value, '$.startMs'), json_extract(proposed.value, '$.startMs'))
                        < min(json_extract(prior.value, '$.endMs'), json_extract(proposed.value, '$.endMs'))
                ))
            )", params![open, serde_json::to_string(&segments)?], |row| row.get(0),
        )?;
        if conflict {
            return error("overlap", "This timer would overlap completed work.");
        }
    }
    let mut result = view(next.as_ref(), now, false);
    if let (Some(id), Some(entry)) = (completed_id, entry) {
        tx.execute(
            "INSERT INTO timer_entries VALUES (?1, ?2)",
            params![id.to_string(), entry.to_string()],
        )?;
        result["entry"] = entry;
    }
    if let Some(next) = &next {
        tx.execute(
            "INSERT OR REPLACE INTO active_timer (slot, session, observed_ms, recovery, clock_reference)
             VALUES (1, ?1, ?2, 0, ?3)",
            params![
                serde_json::to_string(next)?,
                now,
                next.journal.open_since_ms.map(|_| serde_json::to_string(&clock)).transpose()?,
            ],
        )?;
    } else {
        tx.execute("DELETE FROM active_timer WHERE slot = 1", [])?;
    }
    save_mutation(tx, &key, now, &command, &result)?;
    Ok((result, true))
}

fn save_mutation(
    tx: &Transaction<'_>,
    key: &str,
    now: i64,
    command: &str,
    result: &Value,
) -> StoreResult<()> {
    save_receipt(tx, key, command, result)?;
    tx.execute(
        "INSERT INTO timer_outbox (key, occurred_at_ms, command, result) VALUES (?1, ?2, ?3, ?4)",
        params![key, now, command, result.to_string()],
    )?;
    Ok(())
}

fn read_day(tx: &Transaction<'_>, day: TimerDay, view: &mut Value) -> StoreResult<()> {
    let mut entries = tx.prepare(
        "SELECT entry FROM timer_entries WHERE json_extract(entry, '$.deleted') IS NOT 1 AND EXISTS (
            SELECT 1 FROM json_each(entry, '$.segments') AS segment
            WHERE json_extract(segment.value, '$.startMs') < ?2
              AND (json_extract(segment.value, '$.endMs') > ?1
                OR (json_extract(segment.value, '$.startMs') = ?1
                  AND json_extract(segment.value, '$.endMs') = ?1))
        )",
    )?;
    let entries = entries
        .query_map(params![day.start_ms, day.end_ms], |row| {
            row.get::<_, String>(0)
        })?
        .map(|row| Ok(serde_json::from_str::<Value>(&row?)?))
        .collect::<StoreResult<Vec<_>>>()?;
    let mut recent = tx.prepare(
        "SELECT json_extract(entry, '$.category.projectId') AS project
         FROM timer_entries WHERE json_extract(entry, '$.deleted') IS NOT 1 GROUP BY project
         ORDER BY max(json_extract(entry, '$.segments[#-1].endMs')) DESC, project",
    )?;
    let projects = recent
        .query_map([], |row| row.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    view["entries"] = json!(entries);
    view["recentProjectIds"] = json!(projects);
    Ok(())
}

fn run(
    db: &mut Connection,
    records: &[Value],
    mutation: Option<Mutation>,
    day: Option<TimerDay>,
    resolution: Option<conflict::Resolution>,
    read_clock: impl FnOnce() -> Result<ClockReading, &'static str>,
) -> StoreResult<(Value, bool)> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if let (Some(resolution), None) = (&resolution, &mutation) {
        if !conflict::permits(&tx, resolution, None)? {
            return Ok((failure("validation", "This draft changed. Review it again."), false));
        }
        conflict::finish(&tx, &resolution.id, resolution.segment)?;
        tx.commit()?;
        return Ok((json!({ "discarded": true }), true));
    }
    let clock = read_clock()?;
    let now = clock.wall_ms;
    let row = tx
        .query_row(
            "SELECT session, observed_ms, recovery, clock_reference FROM active_timer WHERE slot = 1",
            [],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?,
                row.get::<_, bool>(2)?, row.get::<_, Option<String>>(3)?)),
        )
        .optional()?;
    let (active, elapsed_at, recovery) = if let Some((session, observed, recovery, reference)) = row
    {
        let session: Session = serde_json::from_str(&session)?;
        if let Some(open_since) = session.journal.open_since_ms {
            let predicted = reference
                .as_deref()
                .map(serde_json::from_str)
                .transpose()?
                .and_then(|reference| clock.predicted_wall(reference));
            let jumped = predicted.is_some_and(|predicted| now.abs_diff(predicted) > 2_000);
            let recovery = recovery || now < observed || now < open_since || jumped;
            if recovery {
                tx.execute(
                    "UPDATE active_timer SET recovery = 1 WHERE slot = 1 AND recovery = 0",
                    [],
                )?;
                (Some(session), observed, true)
            } else {
                // A legacy journal or a new boot starts a fresh comparison from the wall clock.
                let reference = if predicted.is_some() {
                    reference
                } else {
                    Some(serde_json::to_string(&clock)?)
                };
                tx.execute(
                    "UPDATE active_timer SET observed_ms = ?1, clock_reference = ?2 WHERE slot = 1",
                    params![now, reference],
                )?;
                (Some(session), predicted.unwrap_or(now).max(observed), false)
            }
        } else {
            // Paused time cannot corrupt a closed segment, even if an old build flagged it.
            (Some(session), now, false)
        }
    } else {
        (None, now, false)
    };
    let key = mutation.as_ref().map(|mutation| mutation.key.to_string());
    let mut outcome = match mutation {
        Some(mutation) => execute(
            &tx,
            active.as_ref(),
            mutation,
            records,
            clock,
            recovery,
            elapsed_at,
            resolution.as_ref(),
        )?,
        None => (view(active.as_ref(), elapsed_at, recovery), false),
    };
    if let Some(resolution) = resolution.filter(|_| outcome.1) {
        tx.execute(
            "UPDATE timer_conflicts SET pending_key = ?1, pending_segment = ?2, retry_error = NULL WHERE id = ?3",
            params![key, resolution.segment, resolution.id],
        )?;
    }
    if let Some(day) = day {
        read_day(&tx, day, &mut outcome.0)?;
    }
    tx.commit()?;
    Ok(outcome)
}

fn timer_path(
    storage: &TimerStorage,
    account: &crate::auth::Account,
) -> Result<PathBuf, &'static str> {
    let scope = format!(
        "{}:{}:{}",
        auth_origin()?.origin().ascii_serialization(),
        account.user_id,
        account.workspace_id
    );
    let digest = Sha256::digest(scope.as_bytes());
    Ok(storage
        .app_data
        .join("timers")
        .join(format!("{digest:x}.sqlite3")))
}

pub(crate) fn export_journal(
    storage: &TimerStorage,
    account: &crate::auth::Account,
) -> Result<Value, &'static str> {
    fn snapshot(path: &Path) -> StoreResult<Value> {
        fn rows(db: &Connection, query: &str) -> StoreResult<Vec<Value>> {
            let mut statement = db.prepare(query)?;
            let strings = statement.query_map([], |row| row.get::<_, String>(0))?;
            strings.map(|row| Ok(serde_json::from_str(&row?)?)).collect()
        }
        let mut db = database(path)?;
        let tx = db.transaction()?;
        let active = rows(&tx, "SELECT session FROM active_timer")?.pop();
        Ok(json!({
            "version": 1,
            "activeTimer": active,
            "entries": rows(&tx, "SELECT entry FROM timer_entries ORDER BY session_id")?,
            "pendingMutations": rows(&tx,
                "SELECT json_object('key', key, 'occurredAtMs', occurred_at_ms,
                    'command', json(command), 'result', json(result), 'rejection', rejection)
                 FROM timer_outbox WHERE reviewed = 0 OR blocks_pending = 1 ORDER BY sequence")?,
            "recoveryDrafts": conflict::read(&tx)?["drafts"],
        }))
    }
    snapshot(&timer_path(storage, account)?).map_err(|_| STORAGE_ERROR)
}

pub(crate) fn has_local_work(
    storage: &TimerStorage,
    account: &crate::auth::Account,
) -> Result<bool, &'static str> {
    let path = timer_path(storage, account)?;
    let db = database(&path).map_err(|_| STORAGE_ERROR)?;
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM active_timer)
             OR EXISTS(SELECT 1 FROM timer_outbox WHERE reviewed = 0 OR blocks_pending = 1)
             OR EXISTS(SELECT 1 FROM timer_conflicts)",
        [],
        |row| row.get(0),
    )
    .map_err(|_| STORAGE_ERROR)
}

#[tauri::command]
pub async fn timer_request<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AuthState>,
    storage: State<'_, TimerStorage>,
    workspace_id: String,
    mutation: Option<Value>,
    day: Option<TimerDay>,
    sync_status: Option<bool>,
    resolution: Option<Value>,
) -> Result<Value, &'static str> {
    // Hold the auth lock through the local operation so account changes cannot race a write.
    let auth = state.lock().await;
    let account = auth.local_account()?.ok_or("Sign in to track time.")?;
    if account.workspace_id != workspace_id {
        return Err("Workspace changed. Sign in again to continue.");
    }
    let path = timer_path(&storage, &account)?;
    if sync_status == Some(true) {
        let mut db = database(&path).map_err(|_| STORAGE_ERROR)?;
        let snapshot = db.transaction().map_err(|_| STORAGE_ERROR)?;
        let mut status = conflict::read(&snapshot).map_err(|_| STORAGE_ERROR)?;
        status["reachable"] = json!(storage.sync_health.lock().map_err(|_| STORAGE_ERROR)?
            .as_ref().filter(|(scope, _)| scope == &path).map(|(_, healthy)| *healthy));
        return Ok(status);
    }
    let resolution = resolution
        .map(serde_json::from_value)
        .transpose()
        .map_err(|_| "Invalid conflict resolution.")?;
    let mutation: Option<Mutation> = match mutation.map(serde_json::from_value).transpose() {
        Ok(mutation) => mutation,
        Err(_) => {
            return Ok(failure(
                "validation",
                "Invalid timer command or idempotency key.",
            ))
        }
    };
    if day.as_ref().is_some_and(|day| {
        mutation.is_some()
            || resolution.is_some()
            || day.start_ms < 0
            || day.end_ms <= day.start_ms
            || day.end_ms - day.start_ms > 33 * 86_400_000
    }) {
        return Ok(failure("validation", "Invalid entry range."));
    }
    let records = if mutation.as_ref().is_some_and(|mutation| {
        matches!(mutation.command, Command::Start(_) | Command::Switch { .. } | Command::AddEntry(_) | Command::EditEntry { .. })
    }) {
        fs::read(catalog_path(&storage.app_data, &account)?)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
            .and_then(|snapshot| {
                let historical = mutation.as_ref().is_some_and(|mutation| {
                    matches!(mutation.command, Command::AddEntry(_) | Command::EditEntry { .. })
                });
                snapshot.get(if historical { "revisions" } else { "records" })
                    .and_then(Value::as_array)
                    .or_else(|| snapshot.as_array())
                    .or_else(|| snapshot.get("records")?.as_array())
                    .cloned()
            })
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    let mut db = database(&path).map_err(|_| STORAGE_ERROR)?;
    let (result, changed) = run(&mut db, &records, mutation, day, resolution, || {
        storage.clock()
    })
    .map_err(|_| STORAGE_ERROR)?;
    if changed {
        let _ = app.emit("timer-changed", &workspace_id);
    }
    Ok(result)
}

#[cfg(test)]
mod tests;
