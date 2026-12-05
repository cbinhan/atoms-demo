/**
 * Copies text to the clipboard from a click handler.
 *
 * The async Clipboard API exists only in secure contexts (https, localhost).
 * Over plain http, such as a phone opening the dev server by its LAN
 * address, it is missing, and some in-app browsers refuse it. Then the text
 * is selected in the given input and copied with `document.execCommand`,
 * deprecated but still supported for exactly this.
 *
 * When the API is missing, the fallback runs before anything is awaited, so
 * still inside the user's gesture, which the command requires (Safari is
 * strict about it). After a refusal it runs once the promise has settled,
 * where browsers may or may not still count the gesture.
 */

export type CopyEnv = {
  /** `navigator.clipboard`, which is undefined outside secure contexts. */
  clipboard: Pick<Clipboard, "writeText"> | undefined;
  /** Copies the current selection; true if the browser did. */
  execCopy: () => boolean;
};

/** The field the fallback selects and copies from; its value is the text. */
export type CopySource = Pick<HTMLInputElement, "value" | "focus" | "select" | "setSelectionRange">;

export function browserCopyEnv(): CopyEnv {
  return {
    clipboard: navigator.clipboard as Clipboard | undefined,
    // Deprecated, but the only way to copy without the Clipboard API.
    execCopy: () => document.execCommand("copy"),
  };
}

/** Whether the text is now on the clipboard. */
export async function copyText(text: string, source: CopySource | null, env: CopyEnv = browserCopyEnv()): Promise<boolean> {
  if (env.clipboard) {
    try {
      await env.clipboard.writeText(text);
      return true;
    } catch {
      // Refused: try the old way.
    }
  }
  return copyBySelection(text, source, env);
}

function copyBySelection(text: string, source: CopySource | null, env: CopyEnv): boolean {
  if (!source || source.value !== text) return false;
  source.focus();
  source.select();
  // iOS ignores select() on its own.
  source.setSelectionRange(0, text.length);
  try {
    return env.execCopy();
  } catch {
    return false;
  }
}
