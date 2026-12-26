import { Fragment, useState, type ReactNode } from "react";
import { Modal } from "./Dialogs";
import { releases, type Release } from "./releaseNotes";

// **bold** and `code` are the only inline styles the changelog uses.
function inline(text: string): ReactNode {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong>
    : part.startsWith("`") && part.endsWith("`") ? <code key={i}>{part.slice(1, -1)}</code>
    : <Fragment key={i}>{part}</Fragment>);
}

const PAGE_SIZE = 5;

function ChangeList({ release }: { release: Release }) {
  return <ul>{release.items.map((item, i) => <li key={i}>{inline(item)}</li>)}</ul>;
}

export function ChangelogDialog({ upgradeNotes, onClose }: { upgradeNotes?: Release[]; onClose: () => void }) {
  const [page, setPage] = useState(0);
  const pages = Math.ceil(releases.length / PAGE_SIZE);
  return (
    <Modal title="最新更新" onClose={onClose}>
      <div className="changelog">
        {upgradeNotes ? upgradeNotes.map((r) => (
          <section key={r.version}>
            <h3>Folio {r.version}</h3>
            <ChangeList release={r} />
          </section>
        )) : releases.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((r, i) => (
          <details key={r.version} open={i === 0}>
            <summary>Folio {r.version}</summary>
            <ChangeList release={r} />
          </details>
        ))}
      </div>
      {upgradeNotes ? <div className="upgrade-footer">
        <span>在“设置 → 关于”中查看以往变更。</span>
        <button className="btn primary" autoFocus onClick={onClose}>完成</button>
      </div> : <footer className="history-footer">
        <nav aria-label="更新日志分页">
          <button className="btn ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>较新版本</button>
          <span aria-live="polite">第 {page + 1} 页，共 {pages} 页</span>
          <button className="btn ghost" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>较旧版本</button>
        </nav>
        <a href="https://github.com/Forward-Future/folio-releases/releases" target="_blank" rel="noreferrer">在 GitHub 上查看发布版本</a>
      </footer>}
    </Modal>
  );
}
