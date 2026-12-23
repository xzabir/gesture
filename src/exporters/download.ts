// Save generated text (an export) as a file download in the browser.

/**
 * Trigger a download of `content` as `filename`.
 * `mime` defaults to plain text; pass e.g. "application/json",
 * "text/css", "text/javascript", or "text/x-python" for the exporters.
 * Throws outside a browser environment instead of failing silently.
 */
export function downloadText(
  filename: string,
  content: string,
  mime = 'text/plain;charset=utf-8',
): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    throw new Error('downloadText needs a browser environment.');
  }

  // Keep the name a plain file name: no path segments, no leading dots.
  const safeName =
    filename.split(/[\\/]/).pop()?.replace(/^\.+/, '').trim() || 'gesture.txt';

  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give the browser a tick to start the download before revoking.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
