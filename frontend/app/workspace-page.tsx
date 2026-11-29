import { Link } from "react-router-dom";
import "./skillhub.css";

export default function WorkspacePage() {
  return <main className="skillhub-shell workspace-shell">
    <div className="skillhub-heading"><h1>工作区</h1></div>
    <section className="workspace-placeholder" aria-labelledby="workspace-heading">
      <h2 id="workspace-heading">工作区功能尚未接入</h2>
      <p>后续可在这里查看 Agent 和项目目录中的技能，并管理部署版本。</p>
      <Link to="/">返回技能库</Link>
    </section>
  </main>;
}
