import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { listFacets } from "@/generated/api-client";
import GitHubIntake from "./github-intake";
import { libraryNavigation, type Facets } from "./library-api";
import "./skillhub.css";

export default function DiscoverPage() {
  const [facets, setFacets] = useState<Facets>({});
  const [formKey, setFormKey] = useState(0);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void listFacets<Facets>({}, { signal: controller.signal }).then(setFacets, () => {});
    return () => controller.abort();
  }, [formKey]);

  return <main className="skillhub-shell discover-shell">
    <div className="skillhub-heading"><h1>发现</h1></div>
    <section className="discover-section" aria-labelledby="discover-github-heading">
      <h2 id="discover-github-heading">从 GitHub 发现技能</h2>
      <p>输入仓库或技能目录链接，扫描并预览内容后收录到技能库。</p>
      {notice && <p role="status">{notice} <Link to="/">查看技能库</Link></p>}
      <GitHubIntake key={formKey} categories={facets.categories ?? []} existingTags={facets.tags ?? []} onComplete={(result) => {
        libraryNavigation.revision += 1;
        setNotice(`新增 ${result.addedCount ?? 0} 项，已有 ${result.existingCount ?? 0} 项。`);
        if (!result.failures?.length) setFormKey((value) => value + 1);
      }} />
    </section>
  </main>;
}
