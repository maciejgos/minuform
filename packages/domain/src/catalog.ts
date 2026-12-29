export const supportedCurrencies: readonly string[] = Intl.supportedValuesOf("currency");
const currencies = new Set(supportedCurrencies);

function currencyFractionDigits(currency: string) {
  return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits;
}

export function currencyPlaces(currency: string) {
  if (!currencies.has(currency)) return undefined;
  return currencyFractionDigits(currency);
}

export function decimalSeparator(locale?: string) {
  return new Intl.NumberFormat(locale).formatToParts(1.1).find(part => part.type === "decimal")?.value ?? ".";
}

export function parseHourlyMinor(value: string, currency: string, separator = ".") {
  const places = currencyPlaces(currency);
  const normalized = value.trim();
  if (separator !== "." && normalized.includes(separator) && normalized.includes(".")) return undefined;
  const match = /^(\d+)(?:\.(\d+))?$/.exec(normalized.replace(separator, "."));
  if (places === undefined || !match || (match[2]?.length ?? 0) > places) return undefined;
  const minor = Number(match[1] + (match[2] ?? "").padEnd(places, "0"));
  return Number.isSafeInteger(minor) ? minor : undefined;
}

type Rate = { hourlyMinor: number; currency: string };

export function sameRate(left: Rate | null, right: Rate | null) {
  return left?.hourlyMinor === right?.hourlyMinor && left?.currency === right?.currency;
}

export function hourlyRateDecimal(rate: Rate) {
  // A saved currency can be missing from the runtime's list of choices.
  const places = /^[A-Z]{3}$/.test(rate.currency) ? currencyFractionDigits(rate.currency) ?? 2 : 2;
  const digits = String(rate.hourlyMinor).padStart(places + 1, "0");
  if (places === 0) return digits;
  return `${digits.slice(0, -places)}.${digits.slice(-places)}`;
}
type Revision = { id: string; version: number; effectiveAt: string } & (
  | { kind: "client"; archived: boolean }
  | { kind: "task"; projectId: string; archived: boolean }
  | { kind: "project"; clientId: string | null; archived: boolean; billable: boolean; rate: Rate | null }
  | { kind: "workspace_rate"; rate: Rate | null }
);

export function catalogAt<T extends Revision>(revisions: readonly T[], at = Infinity) {
  const records = new Map<string, T>();
  for (const revision of revisions) {
    if (Date.parse(revision.effectiveAt) <= at && revision.version > (records.get(revision.id)?.version ?? 0)) {
      records.set(revision.id, revision);
    }
  }
  return records;
}

function effectiveRate(records: ReadonlyMap<string, Revision>, project: Extract<Revision, { kind: "project" }>) {
  const workspaceRate = [...records.values()].find(record => record.kind === "workspace_rate");
  return project.rate ?? workspaceRate?.rate ?? null;
}

export function resolveHistoricalRate(revisions: readonly Revision[], startMs: number, projectId: string) {
  const records = catalogAt(revisions, startMs);
  const project = records.get(projectId);
  return project?.kind === "project" ? effectiveRate(records, project) : undefined;
}

export function trackableProject(records: ReadonlyMap<string, Revision>, projectId: string) {
  const project = records.get(projectId);
  if (project?.kind !== "project" || project.archived) return undefined;
  const client = project.clientId === null ? null : records.get(project.clientId);
  if (client !== null && (client?.kind !== "client" || client.archived)) return undefined;
  return project;
}

export function resolveWorkCategory(revisions: readonly Revision[], startMs: number, projectId: string, taskId: string | null) {
  const records = catalogAt(revisions, startMs);
  const project = trackableProject(records, projectId);
  if (!project) return undefined;
  const task = taskId === null ? null : records.get(taskId);
  if (task !== null && (task?.kind !== "task" || task.archived || task.projectId !== projectId)) return undefined;
  return { projectId, taskId, clientId: project.clientId, billable: project.billable,
    rate: effectiveRate(records, project) };
}
