use super::{
    params, ClockReading, Command, Journal, OptionalExtension, Segment, StoreResult, Transaction,
    Value,
};
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::json;
use std::collections::BTreeMap;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Resolution {
    pub id: String,
    pub segment: Option<usize>,
}

// Capture the last optimistic version for each affected record before bootstrap replaces
// the local projection. The journal and rejected operations live in the same transaction.
pub(super) fn capture(tx: &Transaction<'_>, clock: ClockReading) -> StoreResult<()> {
    let mut statement = tx.prepare(
        "SELECT key, command, result, rejection FROM timer_outbox
         WHERE rejection IS NOT NULL AND reviewed = 0 ORDER BY sequence",
    )?;
    let rows = statement.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
            row.get::<_, String>(3)?,
        ))
    })?;
    let active: Option<(String, i64, bool, Option<String>)> = tx.query_row(
        "SELECT session, observed_ms, recovery, clock_reference FROM active_timer WHERE slot = 1", [],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
    ).optional()?;
    let observed = active
        .map(
            |(session, observed, recovery, reference)| -> StoreResult<_> {
                let predicted = reference
                    .as_deref()
                    .map(serde_json::from_str)
                    .transpose()?
                    .and_then(|reference| clock.predicted_wall(reference));
                let end = if recovery
                    || clock.wall_ms < observed
                    || predicted.is_some_and(|ms| ms.abs_diff(clock.wall_ms) > 2_000)
                {
                    observed
                } else {
                    predicted.unwrap_or(clock.wall_ms).max(observed)
                };
                Ok((serde_json::from_str::<Value>(&session)?, end))
            },
        )
        .transpose()?;
    let mut drafts: BTreeMap<String, (String, Value)> = BTreeMap::new();
    for row in rows {
        let (key, command, result, error) = row?;
        let command: Value = serde_json::from_str(&command)?;
        let result: Value = serde_json::from_str(&result)?;
        let error: Value = serde_json::from_str(&error)?;
        if tx.execute(
            "UPDATE timer_conflicts SET pending_key = NULL, pending_segment = NULL, retry_error = ?1
             WHERE pending_key = ?2",
            params![error.to_string(), key],
        )? != 0 {
            continue;
        }
        if let Some(session_id) = result["active"]["id"].as_str().filter(|id| {
            matches!(command["action"].as_str(), Some("start" | "switch"))
                || command["sessionId"].as_str() == Some(*id)
        }) {
            let (session, observed_ms) = observed
                .as_ref()
                .filter(|(session, _)| session["id"] == session_id)
                .map_or((&result["active"], None), |(session, observed_ms)| {
                    (session, Some(*observed_ms))
                });
            let journal: Journal = serde_json::from_value(session["journal"].clone())?;
            let mut segments = journal.segments;
            if let Some(start_ms) = journal.open_since_ms {
                segments.push(Segment {
                    start_ms,
                    end_ms: observed_ms.unwrap_or(start_ms).max(start_ms),
                });
            }
            let error = conflict_reason(&drafts, session_id, &error);
            drafts.insert(
                session_id.to_owned(),
                (
                    format!("{key}:timer"),
                    json!({
                        "local": { "category": session["category"], "segments": segments },
                        "error": error, "action": command["action"], "entryId": null,
                    }),
                ),
            );
        }
        if let Some(session_id) = result["entry"]["sessionId"].as_str() {
            let error = conflict_reason(&drafts, session_id, &error);
            drafts.insert(
                session_id.to_owned(),
                (
                    format!("{key}:entry"),
                    json!({
                        "local": result["entry"], "error": error, "action": command["action"],
                        "entryId": command["entryId"],
                    }),
                ),
            );
        }
    }
    for (session, (id, draft)) in drafts {
        tx.execute(
            "INSERT OR IGNORE INTO timer_conflicts (id, session_id, draft) VALUES (?1, ?2, ?3)",
            params![id, session, draft.to_string()],
        )?;
    }
    tx.execute(
        "UPDATE timer_outbox SET reviewed = 1 WHERE rejection IS NOT NULL AND reviewed = 0",
        [],
    )?;
    Ok(())
}

fn conflict_reason(
    drafts: &BTreeMap<String, (String, Value)>,
    session: &str,
    error: &Value,
) -> Value {
    if error["code"] == "dependency_conflict" {
        if let Some((_, prior)) = drafts.get(session) {
            return prior["error"].clone();
        }
    }
    error.clone()
}

pub(super) fn apply_server_versions(tx: &Transaction<'_>) -> StoreResult<()> {
    tx.execute(
        "UPDATE timer_conflicts SET server_entry =
            (SELECT entry FROM timer_entries WHERE session_id = timer_conflicts.session_id)",
        [],
    )?;
    Ok(())
}

pub(super) fn read(db: &Connection) -> StoreResult<Value> {
    let mut query = db.prepare(
        "SELECT c.id, c.draft, c.pending_key, c.resolved_segments, c.retry_error, c.server_entry
         FROM timer_conflicts c
         ORDER BY c.rowid",
    )?;
    let rows = query.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, Option<String>>(2)?,
            row.get::<_, String>(3)?,
            row.get::<_, Option<String>>(4)?,
            row.get::<_, Option<String>>(5)?,
        ))
    })?;
    let drafts = rows
        .map(|row| -> StoreResult<Value> {
            let (id, draft, pending, segments, error, current) = row?;
            let mut draft: Value = serde_json::from_str(&draft)?;
            draft["id"] = json!(id);
            draft["pending"] = json!(pending.is_some());
            draft["resolvedSegments"] = serde_json::from_str(&segments)?;
            draft["retryError"] = serde_json::from_str(error.as_deref().unwrap_or("null"))?;
            draft["current"] = match current {
                Some(current) => serde_json::from_str(&current)?,
                None if draft["error"]["current"]["deleted"] == true => {
                    draft["error"]["current"].clone()
                }
                None => Value::Null,
            };
            Ok(draft)
        })
        .collect::<StoreResult<Vec<_>>>()?;
    let pending: u32 = db.query_row(
        "SELECT count(*) FROM timer_outbox WHERE rejection IS NULL OR blocks_pending = 1",
        [],
        |row| row.get(0),
    )?;
    let initialized: bool =
        db.query_row("SELECT EXISTS(SELECT 1 FROM sync_cursor)", [], |row| {
            row.get(0)
        })?;
    let active: Option<String> = db
        .query_row(
            "SELECT session FROM active_timer WHERE slot = 1",
            [],
            |row| row.get(0),
        )
        .optional()?;
    let active: Value = serde_json::from_str(active.as_deref().unwrap_or("null"))?;
    Ok(
        json!({ "drafts": drafts, "pending": pending, "initialized": initialized, "active": active }),
    )
}

pub(super) fn permits(
    tx: &Transaction<'_>,
    resolution: &Resolution,
    command: Option<&Command>,
) -> StoreResult<bool> {
    let row = tx
        .query_row(
            "SELECT c.draft, c.resolved_segments, json_extract(e.entry, '$.id')
         FROM timer_conflicts c LEFT JOIN timer_entries e ON e.session_id = c.session_id
         WHERE c.id = ?1 AND c.pending_key IS NULL",
            [&resolution.id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, Option<String>>(2)?,
                ))
            },
        )
        .optional()?;
    let Some((draft, resolved, current_id)) = row else {
        return Ok(false);
    };
    let draft: Value = serde_json::from_str(&draft)?;
    let resolved: Vec<usize> = serde_json::from_str(&resolved)?;
    let command = command.map(serde_json::to_value).transpose()?;
    let action = command.as_ref().and_then(|value| value["action"].as_str());
    Ok(match (resolution.segment, action) {
        (None, None) => true,
        (None, Some("edit_entry" | "delete_entry")) => {
            command.as_ref().is_some_and(|command| {
                command["entryId"]
                    .as_str()
                    .is_some_and(|id| Some(id) == current_id.as_deref())
            }) && (action != Some("delete_entry") || draft["action"] == "delete_entry")
        }
        (Some(index), None | Some("add_entry")) => {
            let segment = &draft["local"]["segments"][index];
            !resolved.contains(&index)
                && segment.is_object()
                && command.as_ref().is_none_or(|command| {
                    let (Some(start), Some(end)) =
                        (command["startMs"].as_i64(), command["endMs"].as_i64())
                    else {
                        return false;
                    };
                    segment["startMs"]
                        .as_i64()
                        .is_some_and(|limit| start >= limit)
                        && segment["endMs"].as_i64().is_some_and(|limit| end <= limit)
                        && start < end
                })
        }
        _ => false,
    })
}

pub(super) fn finish(tx: &Transaction<'_>, id: &str, segment: Option<usize>) -> StoreResult<()> {
    if let Some(segment) = segment {
        tx.execute(
            "UPDATE timer_conflicts SET resolved_segments = json_insert(resolved_segments, '$[#]', ?1),
                pending_key = NULL, pending_segment = NULL, retry_error = NULL WHERE id = ?2",
            params![segment, id],
        )?;
        tx.execute(
            "DELETE FROM timer_conflicts WHERE id = ?1
             AND json_array_length(resolved_segments) = json_array_length(draft, '$.local.segments')",
            [id],
        )?;
    } else {
        tx.execute("DELETE FROM timer_conflicts WHERE id = ?1", [id])?;
    }
    Ok(())
}

pub(super) fn confirmed(tx: &Transaction<'_>, key: &str) -> StoreResult<()> {
    if let Some((id, segment)) = tx
        .query_row(
            "SELECT id, pending_segment FROM timer_conflicts WHERE pending_key = ?1",
            [key],
            |row| Ok((row.get::<_, String>(0)?, row.get(1)?)),
        )
        .optional()?
    {
        finish(tx, &id, segment)?;
    }
    Ok(())
}
