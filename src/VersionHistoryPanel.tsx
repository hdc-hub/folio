import { useEffect, useState } from "react";
import { Icon } from "./icons";
import { clearVersions, HISTORY_CHANNEL, listVersions, readVersion, type PdfChange, type PdfVersion } from "./versionHistory";

// Runs of consecutive pages read as ranges (1–4, 7, 9–12), so a long list stays short.
function pageRanges(pages: number[]) {
  const parts: string[] = [];
  for (let i = 0; i < pages.length; i++) {
    const start = pages[i];
    while (pages[i + 1] === pages[i] + 1) i++;
    parts.push(pages[i] === start ? String(start) : `${start}–${pages[i]}`);
  }
  return parts.join(", ");
}
const pageList = (pages: number[]) => "第 " + pageRanges(pages) + " 页";
const reordered = (order: number[]) => order.some((n, i) => i > 0 && n < order[i - 1]);

function Changes({ changes }: { changes: PdfChange[] }) {
  return <ul className="version-changes">{changes.map((change, i) =>
    <li key={i}>
      <div className="version-change-heading"><Icon size={14} name={change.kind === "text" ? "text" : change.kind === "image" ? "camera" : change.kind === "pages" ? "grid" : "pen"} />
        {change.kind === "text" ? change.after ? "已编辑文字" : "已删除文字" : change.kind === "image" ? change.inserted ? "已插入图片" : "已替换图片" :
          change.kind === "pages" ? "已整理页面" : "已更新注释或表单字段"}
        {"page" in change && <span>第 {change.page} 页</span>}
      </div>
      {change.kind === "text" && <div className="version-words">
        <del aria-label="原文">{change.before}</del>
        {change.after && <ins aria-label="新文字">{change.after}</ins>}
      </div>}
      {change.kind === "image" && <p>{change.fileName}</p>}
      {change.kind === "pages" && reordered(change.order) && <p>新顺序：{pageRanges(change.order)}</p>}
      {change.kind === "pages" && !!change.inserted && <p>插入了 {change.inserted} 页</p>}
      {change.kind === "pages" && change.rotated && <p>旋转了{pageList(change.rotated)}</p>}
      {change.kind === "pages" && change.deleted && <p>删除了{pageList(change.deleted)}</p>}
    </li>)}</ul>;
}

export function VersionHistoryPanel({ id, allowed, pending, active, canOpen, onOpen, onDownload, onClose }: {
  id: string; allowed: boolean; pending: PdfChange[]; active: boolean;
  canOpen: (id: string) => boolean;
  onOpen: (version: PdfVersion, data: Blob) => void; onDownload: (version: PdfVersion, data: Blob) => void; onClose: () => void;
}) {
  const [versions, setVersions] = useState<PdfVersion[] | null>(null);
  const [error, setError] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  useEffect(() => {
    if (!allowed || !active) return;
    let generation = 0;
    const refresh = async () => {
      const request = ++generation;
      try { const rows = await listVersions(id); if (request === generation) { setVersions(rows); setError(""); } }
      catch { if (request === generation) setError("无法读取此设备上的版本历史。"); }
    };
    const channel = new BroadcastChannel(HISTORY_CHANNEL);
    channel.onmessage = refresh;
    void refresh();
    return () => { generation++; channel.close(); };
  }, [id, allowed, active]);

  const recover = async (row: PdfVersion, download = false) => {
    try {
      const data = await readVersion(row.id);
      if (!data) throw new Error();
      (download ? onDownload : onOpen)(row, data);
    } catch { setError("无法打开此版本。"); }
  };
  return <aside className="version-panel" aria-label="版本历史">
    <header><div><h2>版本历史</h2><p>保存在此设备上</p></div>
      <button className="icon-btn" aria-label="关闭版本历史" onClick={onClose}><Icon name="close" /></button></header>
    <div className="version-list">
      {error && <p role="alert">{error}</p>}
      {!allowed ? <p>版本历史适用于未加密且不超过 50 MB 的 PDF。</p> : <>
        {pending.length > 0 && <section className="version-draft"><h3>未保存的更改</h3><Changes changes={pending} /></section>}
        {versions === null && !error && <p role="status">正在加载版本…</p>}
        {versions?.length === 0 && <div className="version-empty"><Icon name="history" size={22} />
          <h3>暂无已保存版本</h3><p>编辑后保存副本。原始 PDF 和编辑后的版本将显示在此处。</p></div>}
        {versions?.map(v => <section className="version-entry" key={v.id}>
          <h3>版本 {v.number} {v.id === id && <small>{pending.length ? "编辑源自" : "此 PDF"}</small>}</h3>
          <p className="version-date">{new Date(v.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</p>
          {v.number === 1 ? <p>原始 PDF</p> : <>
            {v.parent !== v.number - 1 && <p>由版本 {v.parent} 编辑而来</p>}
            <Changes changes={v.changes} />
          </>}
          <div className="version-actions">
            {v.id !== id && canOpen(v.id) && <button className="link small" onClick={() => void recover(v)}>打开版本 {v.number}</button>}
            <button className="link small" aria-label={`下载版本 ${v.number}`} onClick={() => void recover(v, true)}>下载</button>
          </div>
        </section>)}
      </>}
    </div>
    {allowed && !!versions?.length && <footer>{confirmClear ? <>
      <p>删除此 PDF 的所有本地版本？</p>
      <button className="link small" onClick={() => setConfirmClear(false)}>取消</button>
      <button className="link small" onClick={async () => {
        try { await clearVersions(id); setConfirmClear(false); } catch { setError("无法清除版本历史。"); }
      }}>删除历史记录</button>
    </> : <button className="link small" onClick={() => setConfirmClear(true)}>清除历史记录…</button>}</footer>}
  </aside>;
}
