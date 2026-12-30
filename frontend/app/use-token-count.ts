import { getLocale, t } from "@/i18n";
import { useEffect, useState } from "react";
import { markdownBody } from "./skill-content-utils";

export function tokenHint() {
  return t("ws.tokenExplanation");
}

export type Counter = (text: string) => number;
export type TokenEstimate = { description: number; body: number };

export function estimateSkillTokens(count: Counter, description: string, text: string): TokenEstimate {
  return { description: count(description.trim()), body: count(markdownBody(text)) };
}

export function tokenEstimateHint(estimate: TokenEstimate) {
  return t("ws.tokenHint", { description: estimate.description.toLocaleString(getLocale()), body: estimate.body.toLocaleString(getLocale()) });
}

export function tokenEstimateTotal(estimate: TokenEstimate) {
  return estimate.description + estimate.body;
}

export function useTokenCount(enabled: boolean) {
  const [count, setCount] = useState<Counter | null>();
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void import("gpt-tokenizer/encoding/cl100k_base").then(({ countTokens }) => {
      const disallowedSpecial = new Set<string>();
      if (active) setCount(() => (text: string) => countTokens(text, { disallowedSpecial }));
    }).catch(() => {
      if (active) setCount(null);
    });
    return () => { active = false; };
  }, [enabled]);
  return enabled ? count : undefined;
}
