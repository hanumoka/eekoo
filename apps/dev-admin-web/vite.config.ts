import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { devLibrary } from "./dev-library";
import { devChat } from "./dev-chat";
import { devGit } from "./dev-git";
import { devSidecarBridge } from "./dev-sidecar-bridge";

const server = {
  host: "127.0.0.1",
  port: 4303,
  strictPort: true,
  proxy: {
    "^/dev-admin/sidecar(?:[/?]|$)": { target: "http://127.0.0.1:4319", ws: true },
  },
};
export default defineConfig({
  base: "/dev-admin/",
  publicDir: "../../packages/design-system/public",
  plugins: [react(), devLibrary(), devChat(), devGit(), devSidecarBridge()],
  server,
  preview: { host: "127.0.0.1", port: 4303, strictPort: true },
});
