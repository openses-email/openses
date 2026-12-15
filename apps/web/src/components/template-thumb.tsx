/**
 * A small square picture of an email: the HTML drawn at 600px wide and scaled down. The frame
 * loads lazily, runs no scripts and ignores the mouse, so a list of them stays light.
 */
export function TemplateThumb({ html, size = 56 }: { html: string; size?: number }) {
  const scale = size / 600;
  return (
    <span className="relative block shrink-0 overflow-hidden rounded-lg border bg-white" style={{ width: size, height: size }} aria-hidden>
      {html ? (
        <iframe
          title=""
          srcDoc={html}
          sandbox=""
          loading="lazy"
          tabIndex={-1}
          className="pointer-events-none absolute top-0 left-0 origin-top-left border-0"
          style={{ width: 600, height: 600, transform: `scale(${scale})` }}
        />
      ) : null}
    </span>
  );
}
