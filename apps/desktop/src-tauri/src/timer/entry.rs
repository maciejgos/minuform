use super::{
    category, failure, params, Journal, OptionalExtension, Segment, StoreResult, Target,
    Transaction, Uuid, Value,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashMap;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct EntryVersion {
    entry_id: Uuid,
    expected_version: u32,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Details {
    #[serde(flatten)]
    target: Target,
    start_ms: i64,
    end_ms: i64,
    billable: bool,
    #[serde(
        default,
        deserialize_with = "present_value",
        skip_serializing_if = "Option::is_none"
    )]
    reprice: Option<Value>,
}

fn present_value<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<Value>, D::Error> {
    Value::deserialize(deserializer).map(Some)
}

fn revisions_at(records: &[Value], start_ms: i64) -> Vec<Value> {
    let mut latest = HashMap::<&str, &Value>::new();
    for record in records {
        let (Some(id), Some(effective_at)) =
            (record["id"].as_str(), record["effectiveAt"].as_str())
        else {
            continue;
        };
        if chrono::DateTime::parse_from_rfc3339(effective_at)
            .is_ok_and(|at| at.timestamp_millis() <= start_ms)
            && record["version"].as_u64()
                > latest.get(id).and_then(|prior| prior["version"].as_u64())
        {
            latest.insert(id, record);
        }
    }
    latest.into_values().cloned().collect()
}

fn corrected_segments(prior: &[Segment], start_ms: i64, end_ms: i64) -> Option<Vec<Segment>> {
    if start_ms < 0 || !(start_ms..=8_640_000_000_000_000).contains(&end_ms) {
        return None;
    }
    if prior
        .first()
        .is_some_and(|first| first.start_ms == start_ms)
        && prior.last().is_some_and(|last| last.end_ms == end_ms)
    {
        return Some(prior.to_vec());
    }
    let mut segments = if prior.is_empty() {
        vec![Segment { start_ms, end_ms }]
    } else {
        prior.to_vec()
    };
    segments.first_mut()?.start_ms = start_ms;
    segments.last_mut()?.end_ms = end_ms;
    if end_ms == start_ms
        || (prior.first().map(|first| first.start_ms) != Some(start_ms)
            && segments
                .first()
                .is_some_and(|first| first.end_ms <= start_ms))
        || (prior.last().map(|last| last.end_ms) != Some(end_ms)
            && segments.last().is_some_and(|last| end_ms <= last.start_ms))
    {
        return None;
    }
    Some(segments)
}

pub(super) fn mutate(
    tx: &Transaction<'_>,
    version: Option<&EntryVersion>,
    details: Option<&Details>,
    records: &[Value],
    active: Option<&Journal>,
    now: i64,
) -> StoreResult<Value> {
    let error = |code, message| Ok(failure(code, message));
    let mut entry = if let Some(version) = version {
        let row: Option<String> = tx
            .query_row(
                "SELECT entry FROM timer_entries WHERE json_extract(entry, '$.id') = ?1",
                [version.entry_id.to_string()],
                |row| row.get(0),
            )
            .optional()?;
        let Some(row) = row else {
            return error("not_found", "This entry is no longer available.");
        };
        let mut entry: Value = serde_json::from_str(&row)?;
        if entry["deleted"] == true {
            return error("not_found", "This entry is no longer available.");
        }
        if entry["finalized"] == true {
            return error("finalized", "This entry is finalized.");
        }
        if entry["version"] != version.expected_version
            || !(1..i32::MAX as u32).contains(&version.expected_version)
        {
            return Ok(
                json!({ "error": { "code": "stale_version", "message": "This entry changed. Review the current version.", "current": entry } }),
            );
        }
        entry["version"] = json!(version.expected_version + 1);
        entry
    } else {
        let id = Uuid::new_v4();
        json!({ "id": id, "sessionId": id, "version": 1 })
    };

    if let Some(details) = details {
        let target = &details.target;
        let prior: Vec<Segment> = entry
            .get("segments")
            .cloned()
            .map(serde_json::from_value)
            .transpose()?
            .unwrap_or_default();
        let Some(segments) = corrected_segments(&prior, details.start_ms, details.end_ms) else {
            return error(
                "validation",
                "Choose a valid interval that preserves the recorded work segments.",
            );
        };
        if details.end_ms > now
            && !prior
                .last()
                .is_some_and(|last| last.end_ms == details.end_ms)
        {
            return error("validation", "End can’t be in the future.");
        }
        if target.description.encode_utf16().count() > 4000 {
            return error("validation", "Use 4,000 characters or fewer.");
        }
        if active.is_some_and(|journal| {
            segments.iter().any(|segment| {
                segment.start_ms < segment.end_ms
                    && (journal
                        .open_since_ms
                        .is_some_and(|open| segment.end_ms > open)
                        || journal.segments.iter().any(|other| {
                            segment.start_ms.max(other.start_ms) < segment.end_ms.min(other.end_ms)
                        }))
            })
        }) {
            return error("overlap", "This entry overlaps the active timer.");
        }
        let conflict: bool = tx.query_row(
            "SELECT EXISTS (
                SELECT 1 FROM timer_entries, json_each(entry, '$.segments') AS prior
                WHERE session_id <> ?1 AND json_extract(entry, '$.deleted') IS NOT 1
                AND EXISTS (
                    SELECT 1 FROM json_each(?2) AS proposed
                    WHERE max(json_extract(prior.value, '$.startMs'), json_extract(proposed.value, '$.startMs'))
                        < min(json_extract(prior.value, '$.endMs'), json_extract(proposed.value, '$.endMs'))
                )
            )",
            params![entry["sessionId"].as_str(), serde_json::to_string(&segments)?],
            |row| row.get(0),
        )?;
        if conflict {
            return error("overlap", "This entry overlaps completed work.");
        }
        let same_project = entry["category"]["projectId"] == target.project_id.to_string();
        let same_task = entry["category"]["taskId"] == json!(target.task_id);
        if !same_project
            || !same_task
            || !prior
                .first()
                .is_some_and(|first| first.start_ms == details.start_ms)
        {
            let Some(mut selected) = category(&revisions_at(records, details.start_ms), target)
            else {
                return error(
                    "validation",
                    "The project or task was unavailable at the start time. Choose a different project, task, or start time.",
                );
            };
            if version.is_some() {
                selected["rate"] = entry["category"]["rate"].clone();
            }
            entry["category"] = selected;
        }
        if let (Some(_), Some(preview)) = (version, &details.reprice) {
            let revisions = revisions_at(records, details.start_ms);
            let Some(project) = revisions.iter().find(|record| {
                record["kind"] == "project" && record["id"] == target.project_id.to_string()
            }) else {
                return error("validation", "The historical rate is unavailable.");
            };
            let rate = super::effective_rate(&revisions, project);
            if &rate != preview {
                return error(
                    "validation",
                    "The historical rate changed. Reopen the entry to review the rate.",
                );
            }
            entry["category"]["rate"] = rate;
        }
        entry["category"]["billable"] = json!(details.billable);
        entry["category"]["description"] = json!(target.description);
        entry["durationMs"] = json!(segments
            .iter()
            .map(|segment| segment.end_ms - segment.start_ms)
            .sum::<i64>());
        entry["segments"] = json!(segments);
    } else {
        entry["deleted"] = json!(true);
    }
    tx.execute(
        "INSERT INTO timer_entries VALUES (?1, ?2)
         ON CONFLICT(session_id) DO UPDATE SET entry = excluded.entry",
        params![entry["sessionId"].as_str(), entry.to_string()],
    )?;
    Ok(entry)
}
