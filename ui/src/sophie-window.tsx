import { createRoot } from "react-dom/client";
import { SophieAssistant } from "./sophie-assistant";
import { applyColors, colorsOf, readTheme } from "./theme";

type Bridge = {
  core: { invoke<T = void>(command: string, args?: object): Promise<T> };
  window: { getCurrentWindow(): { hide(): Promise<void>; startDragging(): Promise<void>; toggleMaximize(): Promise<void> } };
};
const bridge = (window as unknown as { __TAURI__: Bridge }).__TAURI__;
const win = bridge.window.getCurrentWindow();
const theme = () => applyColors(colorsOf(readTheme()));
theme();
addEventListener("storage", (event) => { if (event.key === "themeChoice") theme(); });

createRoot(document.getElementById("root")!).render(
  <SophieAssistant
    onClose={() => { void win.hide(); }}
    onDrag={() => { void win.startDragging(); }}
    onExpand={() => { void win.toggleMaximize(); }}
    onOpenTodo={(id) => bridge.core.invoke("open_pet_todos", { todoIds: [id] })}
    onReviewSuggestion={(draft) => bridge.core.invoke("review_sophie_suggestion", { draft })}
  />,
);
