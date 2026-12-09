const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const uuid = { type: "string", format: "uuid" };
const token = { type: "string", description: "Opaque workspace change position." };
const active = { anyOf: [ref("TimerSession"), { type: "null" }] };
const array = (items: object) => ({ type: "array", items });
const object = (properties: Record<string, object>, required = Object.keys(properties)) =>
  ({ type: "object", properties, required });
const content = (schema: object) => ({ "application/json": { schema } });
const response = (description: string, schema: object) => ({ description, content: content(schema) });
const error = object({ error: object({ code: { type: "string" }, message: { type: "string" } }) });
const errors = {
  401: response("Authentication required.", error),
  404: response("Workspace unavailable.", error),
};
const parameters = [{ name: "workspaceId", in: "path", required: true, schema: uuid }];
const base = "/workspaces/{workspaceId}/sync";

export default {
  paths: {
    [`${base}/bootstrap`]: {
      parameters,
      get: { operationId: "bootstrapSync",
        responses: { 200: response("Timer and live entries from the same snapshot as the cursor.", ref("SyncSnapshot")), ...errors } },
    },
    [`${base}/push`]: {
      parameters,
      post: { operationId: "pushSyncMutation",
        description: "Send one mutation at a time in dependency order. Reuse its body and key after a lost response.",
        requestBody: { required: true, content: content(ref("SyncMutation")) },
        responses: {
          200: response("Mutation receipt, including any rejection.", { oneOf: [ref("TimerCommandResult"), error] }),
          403: response("Web origin is not allowed.", error),
          ...errors,
        } },
    },
    [`${base}/pull`]: {
      parameters,
      get: { operationId: "pullSyncChanges",
        parameters: [{ name: "cursor", in: "query", required: true, schema: token }],
        responses: {
          200: response("Ordered changes after the cursor, including entry tombstones.", ref("SyncPage")),
          409: response("Cursor expired. Recover with bootstrap.", error),
          ...errors,
        } },
    },
  },
  schemas: {
    SyncSnapshot: object({ cursor: token, active, entries: array(ref("TimerEntry")) }),
    SyncPage: object({ cursor: token, changes: array(ref("SyncChange")), hasMore: { type: "boolean" } }),
    SyncChange: { oneOf: [
      object({ kind: { const: "active" }, active }),
      object({ kind: { const: "entry" }, entry: ref("TimerEntry") }),
    ] },
    SyncMutation: object({
      key: uuid, occurredAtMs: { type: "integer", minimum: 0 },
      sessionId: { ...uuid, description: "Local ID of the new session for start or switch." },
      expectedRate: { anyOf: [object({ hourlyMinor: { type: "integer", minimum: 0 }, currency: { type: "string" } }), { type: "null" }],
        description: "Rate the Mac previewed for a new timer session or manual entry." },
      entryId: { ...uuid, description: "Local ID of the new entry for add, stop or switch." },
      command: { oneOf: [
        { allOf: [object({ action: { const: "start" } }), ref("TimerSelection")] },
        { allOf: [object({ action: { enum: ["pause", "resume"] } }), ref("TimerExpectedVersion")] },
        { allOf: [object({ action: { const: "stop" }, recoveryEndMs: { type: "integer" } }, ["action"]), ref("TimerExpectedVersion")] },
        { allOf: [object({ action: { const: "switch" } }), ref("TimerExpectedVersion"), ref("TimerSelection")] },
        { allOf: [object({ action: { const: "add_entry" } }), ref("EntryDetails")] },
        { allOf: [object({ action: { const: "edit_entry" }, entryId: uuid }), ref("EntryDetails"), ref("EntryExpectedVersion")] },
        { allOf: [object({ action: { const: "delete_entry" }, entryId: uuid }), ref("EntryExpectedVersion")] },
      ] },
    }, ["key", "occurredAtMs", "command"]),
  },
};
