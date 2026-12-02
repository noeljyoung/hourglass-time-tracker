import { createMemo, createSignal, For, Show, useContext } from "solid-js";
import { AppContext } from "../state";

const ROUNDING_CHOICES = [1, 5, 6, 10, 15, 30, 60];

/** One option per line → trimmed, de-duplicated list. */
const parseLines = (text: string) => [...new Set(text.split("\n").map((l) => l.trim()).filter(Boolean))];

export function SettingsView() {
  const [state, actions] = useContext(AppContext);

  const [rounding, setRounding] = createSignal(() => state.settings.roundingMinutes);
  const [billing, setBilling] = createSignal(() => state.settings.billingTypeOptions.join("\n"));
  const [projects, setProjects] = createSignal(() => state.settings.projectOptions.join("\n"));
  const [posting, setPosting] = createSignal(() => state.settings.postingInstructions);
  const [saving, setSaving] = createSignal(false);
  const [saved, setSaved] = createSignal(false);

  const roundingChoices = createMemo(() =>
    [...new Set([...ROUNDING_CHOICES, state.settings.roundingMinutes])].sort((a, b) => a - b),
  );

  const patch = createMemo(() => {
    const p: {
      roundingMinutes?: number;
      billingTypeOptions?: string[];
      projectOptions?: string[];
      postingInstructions?: string;
    } = {};
    if (rounding() !== state.settings.roundingMinutes) p.roundingMinutes = rounding();
    const b = parseLines(billing());
    if (b.join("\n") !== state.settings.billingTypeOptions.join("\n")) p.billingTypeOptions = b;
    const pr = parseLines(projects());
    if (pr.join("\n") !== state.settings.projectOptions.join("\n")) p.projectOptions = pr;
    if (posting().trim() !== state.settings.postingInstructions.trim()) p.postingInstructions = posting().trim();
    return p;
  });
  const dirty = () => Object.keys(patch()).length > 0;

  async function save(e: SubmitEvent) {
    e.preventDefault();
    if (!dirty()) return;
    setSaving(true);
    const ok = await actions.updateSettings(patch());
    setSaving(false);
    if (ok) {
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    }
  }

  const mcpUrl = `${location.protocol}//${location.host}/mcp`;

  return (
    <div class="settings">
      <form class="settings-card" onSubmit={save}>
        <h2>Settings</h2>

        <label>
          Rounding
          <select value={String(rounding())} onChange={(e) => setRounding(Number(e.currentTarget.value))}>
            <For each={roundingChoices()}>
              {(m) => (
                <option value={String(m)} selected={m === rounding()}>
                  {m === 1 ? "1 minute (no rounding)" : `${m} minutes`}
                </option>
              )}
            </For>
          </select>
          <span class="hint">
            Aggregated hours are rounded up to this step per ticket per day. Raw entries are never rounded.
          </span>
        </label>

        <div class="row">
          <label>
            Billing types
            <textarea
              rows={8}
              placeholder={"Development\nSupport\nMeeting"}
              value={billing()}
              onInput={(e) => setBilling(e.currentTarget.value)}
            />
            <span class="hint">One per line, as named in Notion.</span>
          </label>
          <label>
            Projects
            <textarea
              rows={8}
              placeholder={"Performance\nPlatform"}
              value={projects()}
              onInput={(e) => setProjects(e.currentTarget.value)}
            />
            <span class="hint">One per line, as named in Notion.</span>
          </label>
        </div>

        <label>
          Notion posting instructions
          <textarea
            class="mono"
            rows={16}
            value={posting()}
            onInput={(e) => setPosting(e.currentTarget.value)}
          />
          <span class="hint">
            Sent to Claude with the MCP server instructions. Name your worklog database and map each field to
            its Notion property. Clear the text and save to restore the default.
          </span>
        </label>

        <div class="actions">
          <Show when={saved()}>
            <span class="saved">Saved</span>
          </Show>
          <button type="submit" class="primary" disabled={!dirty() || saving()}>
            Save
          </button>
        </div>
      </form>

      <section class="settings-card">
        <h3>Keyboard shortcuts</h3>
        <dl class="shortcuts">
          <dt>
            <kbd>Alt</kbd> + <kbd>T</kbd>
          </dt>
          <dd>Start or stop the timer (starts the chosen ticket, else the last one tracked)</dd>
          <dt>
            <kbd>Ctrl</kbd> + <kbd>Z</kbd>
          </dt>
          <dd>Undo the last move, resize, edit or delete on the calendar</dd>
          <dt>
            <kbd>Delete</kbd>
          </dt>
          <dd>Delete the selected calendar entry</dd>
          <dt>
            <kbd>Esc</kbd>
          </dt>
          <dd>Close the panel or cancel a drag</dd>
          <dt>
            <kbd>Shift</kbd> while dragging
          </dt>
          <dd>Free positioning (no 15-minute snapping)</dd>
        </dl>
      </section>

      <section class="settings-card">
        <h3>MCP</h3>
        <p class="hint">Add Hourglass to Claude Code:</p>
        <pre class="code">claude mcp add --transport http hourglass {mcpUrl}</pre>
      </section>
    </div>
  );
}
