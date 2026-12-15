import { Select } from "./select";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { CatalogFields, CatalogRecord } from "@minuform/contracts";
import { currencyPlaces, decimalSeparator, hourlyRateDecimal, parseHourlyMinor } from "@minuform/domain/catalog";

export function CatalogEditor({ fields, preferredCurrency, clients, busy, saveDisabled, error, close, save }: {
  fields: CatalogFields;
  preferredCurrency?: string;
  clients: CatalogRecord[];
  busy: boolean;
  saveDisabled: boolean;
  error: string | undefined;
  close: () => void;
  save: (fields: CatalogFields) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const amountField = useRef<HTMLInputElement>(null);
  const currencyField = useRef<HTMLInputElement>(null);
  const [validation, setValidation] = useState<{ field: "amount" | "currency"; message: string }>();
  const rate = "rate" in fields ? fields.rate : null;
  const separator = decimalSeparator();

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    if (validation) (validation.field === "amount" ? amountField : currencyField).current?.focus();
  }, [validation]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saveDisabled) return;
    const data = new FormData(event.currentTarget);
    const name = String(data.get("name") ?? "").trim();
    setValidation(undefined);
    if (fields.kind === "client" || fields.kind === "task") {
      save({ ...fields, name });
      return;
    }
    const amount = String(data.get("amount")).trim();
    const currency = String(data.get("currency")).trim().toUpperCase();
    if (amount && currencyPlaces(currency) === undefined) {
      setValidation({ field: "currency", message: "Enter a valid three-letter currency, such as USD." });
      return;
    }
    const hourlyMinor = amount ? parseHourlyMinor(amount, currency, separator) : undefined;
    if (amount && hourlyMinor === undefined) {
      setValidation({ field: "amount", message: "Enter a nonnegative hourly rate using the currency’s decimal precision. Leave out thousands separators." });
      return;
    }
    const newRate = hourlyMinor === undefined ? null : { hourlyMinor, currency };
    if (fields.kind === "workspace_rate") {
      save({ ...fields, rate: newRate });
      return;
    }
    save({ ...fields, name, rate: newRate, clientId: String(data.get("client") || "") || null,
      description: String(data.get("description")).trim(), billable: data.has("billable") });
  }

  return <dialog ref={dialog} className="catalog-dialog" aria-labelledby="catalog-editor-title"
    onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
    <form onSubmit={submit}>
      <h2 id="catalog-editor-title">{fields.kind === "workspace_rate" ? "Workspace rate"
        : `${fields.name ? "Edit" : "New"} ${fields.kind}`}</h2>
      <fieldset disabled={busy}>
        {"name" in fields && <label>Name <input name="name" required maxLength={120} defaultValue={fields.name} /></label>}
        {fields.kind === "project" && <>
          <label><span id="catalog-client-label">Client</span> <Select aria-labelledby="catalog-client-label" name="client" defaultValue={fields.clientId ?? ""}>
            <option value="">No client</option>
            {clients.map(client => client.kind === "client" && (!client.archived || client.id === fields.clientId)
              && <option key={client.id} value={client.id}>{client.name}{client.archived ? " (archived)" : ""}</option>)}
          </Select></label>
          <label>Description <textarea name="description" rows={3} maxLength={2000} defaultValue={fields.description} /></label>
          <label className="catalog-checkbox"><input type="checkbox" name="billable" defaultChecked={fields.billable} /> Billable by default</label>
        </>}
        {"rate" in fields && <>
          <div className="catalog-rate-fields">
            <label>Hourly rate <input ref={amountField} name="amount" inputMode="decimal" maxLength={24}
              aria-invalid={validation?.field === "amount" || undefined}
              aria-describedby={validation?.field === "amount" ? "catalog-rate-error" : undefined}
              defaultValue={rate ? hourlyRateDecimal(rate).replace(".", separator) : ""} /></label>
            <label>Currency <input ref={currencyField} name="currency" maxLength={3} placeholder="USD" defaultValue={rate?.currency ?? preferredCurrency}
              aria-invalid={validation?.field === "currency" || undefined}
              aria-describedby={validation?.field === "currency" ? "catalog-rate-error" : undefined} /></label>
          </div>
          {validation && <p id="catalog-rate-error" role="alert">{validation.message}</p>}
          <p className="catalog-meta">{fields.kind === "project" ? "Leave the rate blank to use the workspace rate." : "Used by projects without their own hourly rate."}</p>
        </>}
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="catalog-actions">
        <button type="button" disabled={busy} onClick={close}>Cancel</button>
        <button className="catalog-primary" disabled={busy || saveDisabled}>{busy ? "Saving…" : "Save"}</button>
      </div>
    </form>
  </dialog>;
}
