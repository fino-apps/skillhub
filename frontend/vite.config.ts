import { fileURLToPath, URL } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

const DEMO_GTM_SNIPPET = `  <script async src="https://www.googletagmanager.com/gtm.js?id=GTM-N5XKN3SC"></script>
  <script>
    window.dataLayer = window.dataLayer || [];
    function gtag(){dataLayer.push(arguments);}
    gtag('js', new Date());
    dataLayer.push({'gtm.start': new Date().getTime(), event: 'gtm.js'});
  </script>`;

export default defineConfig(({ command, mode }) => {
  const frontendDir = fileURLToPath(new URL(".", import.meta.url));
  const frontendEnv = loadEnv(mode, frontendDir, "VITE_");
  const apiBase = frontendEnv.VITE_API_BASE?.trim() || "";
  const isDemo = (process.env.VITE_SKILLHUB_DEMO || frontendEnv.VITE_SKILLHUB_DEMO) === "true";
  const demoBase = process.env.VITE_DEMO_BASE || frontendEnv.VITE_DEMO_BASE || "/";
  let backendTarget = "";

  if (command === "serve" && !apiBase && !isDemo) {
    const backendDir = fileURLToPath(new URL("../backend/", import.meta.url));
    const port = process.env.SERVER_HTTP_PORT || loadEnv(mode, backendDir, "SERVER_HTTP_PORT").SERVER_HTTP_PORT || "31101";
    if (!port || !/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
      throw new Error("SERVER_HTTP_PORT must be within 1–65535");
    }
    backendTarget = `http://127.0.0.1:${port}`;
  }

  return {
    base: isDemo ? demoBase : "/",
    define: {
      "import.meta.env.VITE_API_BASE": JSON.stringify(apiBase),
    },
    plugins: [
      react(),
      ...(isDemo
        ? [{
          name: "inject-demo-analytics",
          transformIndexHtml(html: string) {
            return html.replace("<head>", `<head>\n${DEMO_GTM_SNIPPET}`);
          },
        }]
        : []),
    ],
    server: {
      proxy: {
        ...(backendTarget ? { "/skillhub/": { target: backendTarget } } : {}),
        "/monitor": {
          target: "http://127.0.0.1:3000",
          changeOrigin: true,
        },
      },
    },
    resolve: {
      alias: {
        "@": fileURLToPath(new URL(".", import.meta.url)),
      },
    },
    build: {
      outDir: fileURLToPath(new URL("../.fino/frontend/", import.meta.url)),
      emptyOutDir: true,
    },
  };
});
