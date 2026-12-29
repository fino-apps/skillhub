import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router-dom";
import { isDemo } from "@/lib/config";
import { router } from "@/router";
import "@/app/globals.css";
import "@/app/ui.css";
import "@/app/pages.css";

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

  createRoot(root).render(<RouterProvider router={router} />);
}

void bootstrap();
