import { createMemo, createSignal, For, Show, useContext } from "solid-js";
import type { Ticket } from "../api";
import { AppContext } from "../state";
import { NewTicketDialog } from "./NewTicketDialog";

interface Props {
  value: Ticket | null;
  onSelect: (t: Ticket) => void;
  placeholder?: string;
  /** Keep the list open (used inside the create popover). */
  inline?: boolean;
  autofocus?: boolean;
  onCancel?: () => void;
}

/** Searchable ticket combobox with an inline "+ New ticket" action. */
export function TicketPicker(props: Props) {
  const [state, actions] = useContext(AppContext);
  const [query, setQuery] = createSignal("");
  const [open, setOpen] = createSignal(false);
  const [active, setActive] = createSignal(0);
  const [creating, setCreating] = createSignal<string | null>(null);

  const matches = createMemo(() => {
    const q = query().trim().toLowerCase();
    const list = q
      ? state.tickets.filter((t) => t.key.toLowerCase().includes(q) || t.title.toLowerCase().includes(q))
      : state.tickets;
    return list.slice(0, 50);
  });
  const showList = () => props.inline || open();
  // Index === matches().length is the "+ New ticket" row.
  const rowCount = () => matches().length + 1;

  function choose(i: number) {
    const t = matches()[i];
    if (t) {
      props.onSelect(t);
      setQuery("");
      setOpen(false);
    } else {
      const q = query().trim();
      setCreating(/^[a-z]+-\d+$/i.test(q) ? q.toUpperCase() : "");
    }
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(i + 1, rowCount() - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (showList()) choose(active());
    } else if (e.key === "Escape") {
      e.stopPropagation();
      if (open() && !props.inline) setOpen(false);
      else props.onCancel?.();
    }
  }

  return (
    <div class={["ticket-picker", { inline: !!props.inline }]}>
      <input
        type="text"
        class="picker-input"
        placeholder={
          props.value ? `${props.value.key} · ${props.value.title}` : (props.placeholder ?? "Search tickets…")
        }
        value={query()}
        ref={(el) => {
          if (props.autofocus) queueMicrotask(() => el.focus());
        }}
        onInput={(e) => {
          setQuery(e.currentTarget.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={onKeyDown}
      />
      <Show when={showList()}>
        <ul class="picker-list" role="listbox">
          <For each={matches()}>
            {(t, i) => (
              <li
                role="option"
                class={{ active: active() === i(), selected: props.value?.id === t.id }}
                onMouseEnter={() => setActive(i())}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(i());
                }}
              >
                <span class="ticket-swatch" style={{ "--h": ticketHue(t.id) }} />
                <span class="ticket-key">{t.key}</span>
                <span class="ticket-title">{t.title}</span>
              </li>
            )}
          </For>
          <li
            role="option"
            class={["new-ticket-row", { active: active() === matches().length }]}
            onMouseEnter={() => setActive(matches().length)}
            onMouseDown={(e) => {
              e.preventDefault();
              choose(matches().length);
            }}
          >
            + New ticket{query().trim() ? ` "${query().trim()}"` : ""}
          </li>
        </ul>
      </Show>
      <Show when={creating() !== null}>
        <NewTicketDialog
          initialKey={creating() ?? ""}
          onClose={() => setCreating(null)}
          onCreated={(t) => {
            actions.addTicket(t);
            setCreating(null);
            setQuery("");
            setOpen(false);
            props.onSelect(t);
          }}
        />
      </Show>
    </div>
  );
}

/** Stable hue per ticket (golden-angle spacing). */
export function ticketHue(id: number): number {
  return Math.round((id * 137.508) % 360);
}
