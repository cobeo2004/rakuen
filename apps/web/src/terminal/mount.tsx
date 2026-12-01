import { createRoot, type Root } from "react-dom/client";
import { TerminalPane, type TerminalPaneProps } from "./TerminalPane";

/** Element id the workspace layout uses when it mounts the terminal itself. */
export const TERMINAL_PANE_MOUNT = "rakuen-terminal-pane";

/**
 * Mount the terminal into a layout-owned node. Returns an unmount function.
 * The layout does not need to import the pane's internals beyond this call.
 */
export function mountTerminalPane(target: HTMLElement, props: TerminalPaneProps): () => void {
  target.dataset.rakuenMount = TERMINAL_PANE_MOUNT;
  const root: Root = createRoot(target);
  root.render(<TerminalPane {...props} />);
  return () => {
    root.unmount();
    delete target.dataset.rakuenMount;
  };
}
