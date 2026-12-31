import { t } from "@/i18n";
import { useLayoutEffect, useRef, useState } from "react";

export default function SkillDescription({ description }: { description: string }) {
  const paragraph = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [truncated, setTruncated] = useState(false);

  useLayoutEffect(() => {
    const element = paragraph.current;
    if (!element || expanded) return;
    const measure = () => setTruncated(element.scrollHeight > element.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [description, expanded]);

  return (
    <>
      <p ref={paragraph} className={`detail-purpose${expanded ? "" : " is-collapsed"}`}>{description}</p>
      {(truncated || expanded) && (
        <button
          type="button"
          className="text-button skill-description-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? t("description.collapse") : t("description.expand")}
        </button>
      )}
    </>
  );
}
