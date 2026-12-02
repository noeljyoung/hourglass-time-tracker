/** Hourglass mark, drawn on a 24×24 grid. Shared by the top bar logo and the favicon. */
const FRAME = "M5 3h14M5 21h14";
const GLASS = "M7 3v3.5c0 2.2 1.8 3.8 4 5.5-2.2 1.7-4 3.3-4 5.5V21M17 3v3.5c0 2.2-1.8 3.8-4 5.5 2.2 1.7 4 3.3 4 5.5V21";
const SAND = "M9.3 8h5.4c-.5 1-1.4 1.8-2.7 2.7C10.7 9.8 9.8 9 9.3 8zM8.6 19.5c.3-1.6 1.7-2.8 3.4-3.6 1.7.8 3.1 2 3.4 3.6z";

/** Orange while a timer runs, grey otherwise. Matches --tracking / --muted in styles.css (light theme). */
export const LOGO_TRACKING = "#ea580c";
export const LOGO_IDLE = "#8a8580";

export function Logo(props: { tracking: boolean }) {
  return (
    <svg
      class={["logo", { tracking: props.tracking }]}
      viewBox="0 0 24 24"
      width="22"
      height="22"
      aria-hidden="true"
    >
      <path d={FRAME} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
      <path d={GLASS} fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
      <path d={SAND} fill="currentColor" />
    </svg>
  );
}

/** The same mark as a standalone SVG data URL, for the favicon. */
export function logoDataUrl(color: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">` +
    `<path d="${FRAME}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linecap="round"/>` +
    `<path d="${GLASS}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>` +
    `<path d="${SAND}" fill="${color}"/>` +
    `</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
