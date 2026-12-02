const HEX32 = /([0-9a-f]{32})$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Extracts the page ID from a Notion URL (or a bare ID) and returns it as a
 * dashed lowercase UUID. Handles `…/Title-<id>`, `…/<id>`, and peek URLs
 * (`…?p=<id>`). Returns null when no ID is found.
 */
export function parseNotionPageId(input: string): string | null {
  const s = input.trim();
  if (UUID.test(s)) return s.toLowerCase();
  if (/^[0-9a-f]{32}$/i.test(s)) return dash(s);

  let url: URL;
  try {
    url = new URL(s);
  } catch {
    return null;
  }
  if (!/(^|\.)notion\.(so|site|com)$/i.test(url.hostname)) return null;

  const peek = url.searchParams.get("p");
  if (peek && /^[0-9a-f]{32}$/i.test(peek)) return dash(peek);

  const last = url.pathname.split("/").filter(Boolean).pop() ?? "";
  const compact = last.replace(/-/g, "");
  const match = UUID.test(last) ? last.replace(/-/g, "") : HEX32.exec(compact)?.[1];
  return match ? dash(match) : null;
}

function dash(hex: string): string {
  const h = hex.toLowerCase();
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
