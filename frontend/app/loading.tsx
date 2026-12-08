import { LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";

export function Loading({ children }: { children: ReactNode }) {
  return (
    <span className="loading-indicator">
      <LoaderCircle size={15} strokeWidth={1.7} aria-hidden="true" />
      {children}
    </span>
  );
}
