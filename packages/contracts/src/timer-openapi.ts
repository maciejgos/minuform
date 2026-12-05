const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const uuid = { type: "string", format: "uuid" };
const milliseconds = { type: "integer", minimum: 0, maximum: 8_640_000_000_000_000 };
const version = { type: "integer", minimum: 1, maximum: 2_147_483_647 };
const nullable = (schema: object) => ({ anyOf: [schema, { type: "null" }] });
const array = (items: object) => ({ type: "array", items });
const object = (properties: Record<string, object>, required = Object.keys(properties)) =>
  ({ type: "object", properties, required });
const content = (schema: object) => ({ "application/json": { schema } });

const schemas = {
  TimerSelection: object({
    projectId: uuid, taskId: nullable(uuid), description: { type: "string", maxLength: 4000 },
  }),
  TimerExpectedVersion: object({ sessionId: uuid, expectedVersion: version }),
  TimerCategory: {
    allOf: [ref("TimerSelection"), object({
      clientId: nullable(uuid), billable: { type: "boolean" }, rate: ref("OptionalHourlyRate"),
    })],
  },
  TimerSegment: object({ startMs: milliseconds, endMs: milliseconds }),
  TimerJournal: object({ segments: array(ref("TimerSegment")), openSinceMs: nullable(milliseconds) }),
  TimerSession: object({
    id: uuid, version, category: ref("TimerCategory"), journal: ref("TimerJournal"),
  }),
  TimerEntry: object({
    id: uuid, sessionId: uuid, version, category: ref("TimerCategory"),
    segments: array(ref("TimerSegment")), durationMs: milliseconds, finalized: { type: "boolean" }, deleted: { type: "boolean" },
  }, ["id", "sessionId", "version", "category", "segments", "durationMs"]),
  EntryDetails: { allOf: [ref("TimerSelection"), object({ startMs: milliseconds, endMs: milliseconds, billable: { type: "boolean" } })] },
  EntryExpectedVersion: object({ expectedVersion: version }),
  TimerState: object({
    active: nullable(ref("TimerSession")), elapsedMs: milliseconds,
    recovery: nullable(object({ minimumEndMs: milliseconds })),
  }),
  TimerDayResult: { allOf: [ref("TimerState"), object({
    entries: array(ref("TimerEntry")), recentProjectIds: array(uuid),
  })] },
  TimerCommandResult: { allOf: [ref("TimerState"), object({ entry: ref("TimerEntry") }, [])] },
};

const responses = {
  TimerError: {
    description: "Timer validation, access, or concurrency error.",
    content: content(object({ error: object({
      code: { enum: ["validation", "unauthenticated", "forbidden", "not_found", "stale_version",
        "idempotency_conflict", "active_timer", "invalid_transition", "clock_recovery", "overlap", "finalized"] },
      message: { type: "string" }, current: ref("TimerEntry"),
    }, ["code", "message"]) })),
  },
};

const base = "/workspaces/{workspaceId}/timer";
const parameters = [{ name: "workspaceId", in: "path", required: true, schema: uuid }];
const error = { $ref: "#/components/responses/TimerError" };

function command(action: string, schema: object) {
  return [`${base}/${action}`, {
    parameters,
    post: {
      operationId: `${action}Timer`,
      parameters: [{ name: "Idempotency-Key", in: "header", required: true, schema: uuid }],
      requestBody: { required: true, content: content(schema) },
      responses: {
        200: {
          description: "Timer state with the completed entry for stop or switch. Retrying a successful key returns its original result.",
          content: content(ref("TimerCommandResult")),
        },
        400: error, 401: error, 403: error, 404: error, 409: error,
      },
    },
  }] as const;
}

function entryMutation(operationId: string, schema: object) {
  return {
    operationId,
    parameters: [{ name: "Idempotency-Key", in: "header", required: true, schema: uuid }],
    requestBody: { required: true, content: content(schema) },
    responses: {
      200: { description: "Saved entry and current timer state. A successful retry returns its original result.",
        content: content(ref("TimerCommandResult")) },
      400: error, 401: error, 403: error, 404: error, 409: error,
    },
  };
}

const paths = {
  "/workspaces/{workspaceId}/entries": {
    parameters,
    post: entryMutation("addEntry", ref("EntryDetails")),
  },
  "/workspaces/{workspaceId}/entries/{entryId}": {
    parameters: [...parameters, { name: "entryId", in: "path", required: true, schema: uuid }],
    patch: entryMutation("editEntry", { allOf: [ref("EntryDetails"), ref("EntryExpectedVersion"), object({ reprice: ref("OptionalHourlyRate") }, [])] }),
    delete: entryMutation("deleteEntry", ref("EntryExpectedVersion")),
  },
  [base]: {
    parameters,
    get: {
      operationId: "getTimer",
      parameters: ["startMs", "endMs"].map(name => ({
        name, in: "query", required: false, schema: milliseconds,
        description: "Supply both bounds for a half-open entry interval up to 33 days.",
      })),
      responses: {
        200: { description: "Current timer state. An entry range also returns overlapping completed entries and recent project IDs.",
          content: content({ anyOf: [ref("TimerDayResult"), ref("TimerState")] }) },
        400: error, 401: error, 404: error,
      },
    },
  },
  ...Object.fromEntries([
    command("start", ref("TimerSelection")),
    command("pause", ref("TimerExpectedVersion")),
    command("resume", ref("TimerExpectedVersion")),
    command("stop", { allOf: [ref("TimerExpectedVersion"), object({ recoveryEndMs: milliseconds }, [])] }),
    command("switch", { allOf: [ref("TimerExpectedVersion"), ref("TimerSelection")] }),
  ]),
};

export default { paths, responses, schemas };
