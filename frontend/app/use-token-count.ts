import { useEffect, useState } from "react";

export const tokenHint = "按 cl100k_base 在本地估算文本长度，实际占用取决于助手和模型。";

type Counter = (text: string) => number;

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
