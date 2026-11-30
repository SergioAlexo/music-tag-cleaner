import { Channel, invoke } from "@tauri-apps/api/core";

/**
 * Drags real files out of the app (e.g. YouTube-import matches straight into
 * a Rekordbox playlist), through `tauri-plugin-drag`, which starts the OS's own
 * drag session (DoDragDrop on Windows, NSDraggingSession on macOS).
 *
 * Why not HTML5 drag: a drag the webview starts itself runs a modal loop that
 * froze the renderer (see CLAUDE.md, "No drag gestures in the YouTube-import
 * search dock"), and it can't carry files to another app anyway. So the
 * handle never sets `draggable`; it calls this on pointerdown.
 *
 * The plugin's JS package isn't installed (the lockfile is kept as is on
 * purpose); its single command is invoked directly with the same arguments.
 */

// 1x1 transparent PNG: the OS shows its own file-drag cursor with the count.
const DRAG_IMAGE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

export type DragOutcome = "Dropped" | "Cancelled";

export async function startFileDrag(paths: string[]): Promise<DragOutcome | null> {
  const files = [...new Set(paths.filter(Boolean))];
  if (!files.length) return null;
  return new Promise((resolve, reject) => {
    const onEvent = new Channel<{ result: DragOutcome }>();
    onEvent.onmessage = (e) => resolve(e.result);
    invoke("plugin:drag|start_drag", { item: files, image: DRAG_IMAGE, options: { mode: "copy" }, onEvent }).catch(reject);
  });
}

/** Pointer-down handler for a drag handle: no webview drag, no text selection, no row click. */
export function dragHandleDown(getPaths: () => string[], onError?: (e: unknown) => void) {
  return (e: { button: number; preventDefault(): void; stopPropagation(): void }) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    startFileDrag(getPaths()).catch((err) => onError?.(err));
  };
}
