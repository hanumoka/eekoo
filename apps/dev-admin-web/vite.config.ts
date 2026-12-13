import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { devLibrary } from "./dev-library";
import { devChat } from "./dev-chat";

const server = { host: "127.0.0.1", port: 4303, strictPort: true };
export default defineConfig({
  base: "/dev-admin/",
  publicDir: "../../packages/design-system/public",
  plugins: [react(), devLibrary(), devChat()],
  server,
  preview: server,
});
