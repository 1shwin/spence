export type ShareResult = 'shared' | 'copied' | 'cancelled' | 'failed';

/** Opens the share menu, or copies the text where there is none. Call from a tap. */
export async function share(data: { title: string; text?: string; url?: string }): Promise<ShareResult> {
  if (navigator.share) {
    try {
      await navigator.share(data);
      return 'shared';
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
    }
  }
  return copy(data.url ?? data.text ?? '');
}

export async function copy(text: string): Promise<ShareResult> {
  try {
    await navigator.clipboard.writeText(text);
    return 'copied';
  } catch {
    // The clipboard needs HTTPS, but this older way also works without it.
    const area = document.createElement('textarea');
    area.value = text;
    (document.querySelector('dialog[open]') ?? document.body).append(area);
    area.select();
    const done = document.execCommand('copy');
    area.remove();
    return done ? 'copied' : 'failed';
  }
}
