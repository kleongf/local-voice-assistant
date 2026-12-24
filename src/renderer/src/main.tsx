import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { listenForShortcuts } from "./shortcuts";
import { connect } from "./store";
import "./styles.css";

const dark = matchMedia("(prefers-color-scheme: dark)");
const applyTheme = () => document.documentElement.classList.toggle("dark", dark.matches);
dark.addEventListener("change", applyTheme);
applyTheme();

listenForShortcuts();
void connect().then(() => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
