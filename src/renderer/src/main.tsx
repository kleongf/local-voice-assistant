import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { listenForShortcuts } from "./shortcuts";
import { connect } from "./store";
import { loadSettings } from "./settings";
import { followSettings } from "./theme";
import "./styles.css";

listenForShortcuts();
void Promise.all([loadSettings(), connect()]).then(() => {
  followSettings();
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
