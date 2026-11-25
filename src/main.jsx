import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/app.css";
import { App } from "./App.jsx";
import { useLang } from "./i18n/useLang.js";

// Re-mount the app when the language changes so every screen, map label and
// cached list is rebuilt in the new language. Session, route and data are kept.
function Root() {
  const lang = useLang();
  return <App key={lang} />;
}

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <Root />
  </StrictMode>
);
