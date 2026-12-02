import { createSignal, For, Show, useContext } from "solid-js";
import { Portal } from "@solidjs/web";
import { api, type Ticket } from "../api";
import { AppContext } from "../state";

interface Props {
  initialKey: string;
  onClose: () => void;
  onCreated: (t: Ticket) => void;
}

export function NewTicketDialog(props: Props) {
  const [state] = useContext(AppContext);
  const [error, setError] = createSignal<string | null>(null);
  const [saving, setSaving] = createSignal(false);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    const form = new FormData(e.currentTarget as HTMLFormElement);
    const str = (k: string) => String(form.get(k) ?? "").trim();
    setSaving(true);
    setError(null);
    try {
      const t = await api.createTicket({
        key: str("key"),
        title: str("title"),
        notionUrl: str("notionUrl") || null,
        defaultBillingType: str("defaultBillingType") || null,
        defaultProject: str("defaultProject") || null,
      });
      props.onCreated(t);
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
          <h2>New ticket</h2>
          <label>
            Key
            <input
              name="key"
              required
              placeholder="REQ-123"
              defaultValue={props.initialKey}
              ref={(el) => queueMicrotask(() => el.focus())}
            />
          </label>
          <label>
            Title
            <input name="title" required />
          </label>
          <label>
            Notion URL (optional)
            <input name="notionUrl" type="url" placeholder="https://www.notion.so/…" />
          </label>
          <div class="row">
            <label>
              Default billing type
              <OptionInput name="defaultBillingType" options={state.settings.billingTypeOptions} />
            </label>
            <label>
              Default project
              <OptionInput name="defaultProject" options={state.settings.projectOptions} />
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
              Create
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
