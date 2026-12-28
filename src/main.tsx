import React from "react";
import ReactDOM from "react-dom/client";
import { HashRouter } from "react-router-dom";
import App from "./App";
import { AuthProvider } from "./lib/auth";
import { AKZENTFARBE, FIRMENNAME } from "./config";
import "@fontsource-variable/inter";
import "@fontsource-variable/space-grotesk";
import "./styles.css";

document.documentElement.style.setProperty("--akzent", AKZENTFARBE);
document.title = FIRMENNAME;

// HashRouter, weil GitHub Pages keine Unterseiten kennt (Adressen sehen aus wie .../#/videos)
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <HashRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </HashRouter>
  </React.StrictMode>,
);
