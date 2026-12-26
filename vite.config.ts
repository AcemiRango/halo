import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

// `npm run build` makes the Netlify bundle in dist/.
// `npm run build:preview` makes one self-contained HTML file for quick sharing.
export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === "singlefile" ? [viteSingleFile()] : [])],
  build: { outDir: mode === "singlefile" ? "dist-preview" : "dist" },
}));
