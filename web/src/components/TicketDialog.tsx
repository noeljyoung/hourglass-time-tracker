import { createSignal, For, Show, useContext } from "solid-js";
import { Portal } from "@solidjs/web";
import { api, type Ticket, type TicketInput } from "../api";
import { AppContext } from "../state";

interface Props {
  /** The ticket to edit; omit to create a new one. */
  ticket?: Ticket;
  /** Key prefilled when creating. */
  initialKey?: string;
  onClose: () => void;
  /** Called after each successful save; may run more than once for one dialog. */
  onSaved: (t: Ticket) => void;
}

/** Creates a ticket, or edits one when `ticket` is given. */
export function TicketDialog(props: Props) {
  const [state] = useContext(AppContext);
  const [error, setError] = createSignal<string | null>(null);
  const [saving, setSaving] = createSignal(false);
  // The ticket once it exists, so a second submit (e.g. to fix the URL) updates instead of creating again.
  const [saved, setSaved] = createSignal<Ticket | undefined>(props.ticket);
  const editing = () => props.ticket !== undefined;

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    const form = new FormData(e.currentTarget as HTMLFormElement);
    const str = (k: string) => String(form.get(k) ?? "").trim();
    const input: TicketInput = {
      key: str("key"),
      title: str("title"),
      notionUrl: str("notionUrl") || null,
      defaultBillingType: str("defaultBillingType") || null,
      defaultProject: str("defaultProject") || null,
    };
    setSaving(true);
    setError(null);
    try {
      const current = saved();
      const t = current ? await api.updateTicket(current.id, input) : await api.createTicket(input);
      setSaved(t);
      props.onSaved(t);
      if (t.notionUrl && !t.notionPageId) {
        // Saved, but posting would skip this ticket: keep the dialog open so the URL can be fixed.
        setError("Saved, but no Notion page ID was found in that URL. Paste the link to the ticket's Notion page.");
        return;
      }
      props.onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Portal mount={document.body}>
      <div
        class="modal-backdrop"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) props.onClose();
        }}
      >
        <form
          class="modal"
          onSubmit={submit}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.stopPropagation();
              props.onClose();
            }
          }}
        >
          <h2>{editing() ? `Edit ${props.ticket!.key}` : "New ticket"}</h2>
          <label>
            Key
            <input
              name="key"
              required
              placeholder="REQ-123"
              defaultValue={props.ticket?.key ?? props.initialKey ?? ""}
              ref={(el) => {
                if (!editing()) queueMicrotask(() => el.focus());
              }}
            />
          </label>
          <label>
            Title
            <input name="title" required defaultValue={props.ticket?.title ?? ""} />
          </label>
          <label>
            Notion URL (optional)
            <input
              name="notionUrl"
              type="url"
              placeholder="https://www.notion.so/…"
              defaultValue={props.ticket?.notionUrl ?? ""}
              ref={(el) => {
                if (editing()) queueMicrotask(() => el.focus());
              }}
            />
          </label>
          <div class="row">
            <label>
              Default billing type
              <OptionInput
                name="defaultBillingType"
                options={state.settings.billingTypeOptions}
                value={props.ticket?.defaultBillingType}
              />
            </label>
            <label>
              Default project
              <OptionInput
                name="defaultProject"
                options={state.settings.projectOptions}
                value={props.ticket?.defaultProject}
              />
            </label>
          </div>
          <Show when={error()}>
            <p class="form-error">{error()}</p>
          </Show>
          <div class="actions">
            <button type="button" onClick={() => props.onClose()}>
              Cancel
            </button>
            <button type="submit" class="primary" disabled={saving()}>
              {editing() ? "Save" : "Create"}
            </button>
          </div>
        </form>
      </div>
    </Portal>
  );
}

/** A select when options are configured, otherwise free text. */
export function OptionInput(props: {
  name?: string;
  options: string[];
  value?: string | null;
  emptyLabel?: string;
  onChange?: (v: string) => void;
}) {
  return (
    <Show
      when={props.options.length > 0}
      fallback={
        <input
          name={props.name}
          defaultValue={props.value ?? ""}
          placeholder={props.emptyLabel ?? ""}
          onChange={(e) => props.onChange?.(e.currentTarget.value)}
        />
      }
    >
      <select name={props.name} onChange={(e) => props.onChange?.(e.currentTarget.value)}>
        <option value="" selected={!props.value}>
          {props.emptyLabel ?? "—"}
        </option>
        <For each={withCurrent(props.options, props.value)}>
          {(o) => (
            <option value={o} selected={o === props.value}>
              {o}
            </option>
          )}
        </For>
      </select>
    </Show>
  );
}

function withCurrent(options: string[], value: string | null | undefined): string[] {
  return value && !options.includes(value) ? [...options, value] : options;
}
