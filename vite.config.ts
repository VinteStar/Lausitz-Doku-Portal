import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// "./" sorgt dafür, dass die Seite auch unter https://name.github.io/repo-name/ läuft
export default defineConfig({
  plugins: [react()],
  base: "./",
});
