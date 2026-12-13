import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The local entry point preserves one browser origin for cookies, CSRF and login redirects.
function localServer(isolated: boolean) {
  const proxy = {
    "/v1": "http://127.0.0.1:4310",
    ...(!isolated && {
      "^/admin(?:[/?]|$)": { target: "http://127.0.0.1:4302", ws: true },
      "^/dev-admin/sidecar(?:[/?]|$)": { target: "http://127.0.0.1:4319", ws: true },
      "^/dev-admin(?:[/?]|$)": { target: "http://127.0.0.1:4303", ws: true },
    }),
  };
  return { host: "127.0.0.1", port: 4300, strictPort: true, proxy };
}

export default defineConfig(({ mode }) => ({
  plugins: [react()],
  publicDir: "../../packages/design-system/public",
  server: localServer(mode === "test"),
  preview: localServer(false),
}));
