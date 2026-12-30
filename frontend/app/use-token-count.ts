import { useEffect, useState } from "react";
import { markdownBody } from "./skill-content-utils";

export const tokenHint = "按 cl100k_base 在本地估算文本长度，实际占用取决于助手和模型。";

export type Counter = (text: string) => number;
export type TokenEstimate = { description: number; body: number };

export function estimateSkillTokens(count: Counter, description: string, text: string): TokenEstimate {
  return { description: count(description.trim()), body: count(markdownBody(text)) };
}

export function tokenEstimateHint(estimate: TokenEstimate) {
  return `描述 ${estimate.description.toLocaleString("zh-CN")} + 正文 ${estimate.body.toLocaleString("zh-CN")}`;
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
