import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router-dom";
import { configureApiClient } from "@/generated/api-client";
import { I18nProvider } from "@/i18n/context";
import { isDemo } from "@/lib/config";
import { router } from "@/router";
import "@/app/globals.css";
import "@/app/ui.css";
import "@/app/pages.css";

configureApiClient({
  getHeaders: () => {
    const lang = document.documentElement.lang;
    return lang ? { "X-Locale": lang } : undefined;
  },
});

async function bootstrap() {
  if (isDemo) {
    const [{ installDemo }] = await Promise.all([
      import("@/demo/install-demo"),
      import("@/demo/demo.css"),
    ]);
    installDemo();
  }

  const root = document.getElementById("root");
  if (!root) {
    throw new Error("Missing #root element");
  }

  createRoot(root).render(
    <I18nProvider>
      <RouterProvider router={router} />
    </I18nProvider>,
  );
}

void bootstrap();
