import { useEffect, useState } from "react";
import { clearRecent, listRecent, removeRecent, type RecentFile } from "./recent";
import { Icon } from "./icons";
import { keys } from "./platform";
import { formatBytes } from "./Dialogs";
import { updateSummary } from "./updates";

function timeAgo(t: number) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return "刚刚";
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)} 天前`;
  return new Date(t).toLocaleDateString("zh-CN", { month: "short", day: "numeric" });
}

function UpdateLine({ status }: { status: UpdateStatus }) {
  const desktop = window.folioDesktop!;
  const check = (
    <button className="link version-action" onClick={() => desktop.checkForUpdates()}>
      检查更新
    </button>
  );
  switch (status.state) {
    case "ready":
      return (
        <>
          {" · "}
          <button className="link version-action" onClick={() => desktop.installUpdate()}>
            重启并更新到 {status.version}
          </button>
        </>
      );
    case "latest":
      return <> · 已是最新版本 · {check}</>;
    case "error":
      return (
        <>
          <span title={status.message}> · 无法检查更新</span> · {check}
        </>
      );
    case "available":
      return (
        <>
          {" · "}
          <button className="link version-action" onClick={() => void desktop.openDownload()}>
            下载 Folio {status.version}
          </button>
        </>
      );
    case "idle":
      return <> · {check}</>;
    default:
      return <> · {updateSummary(status)}</>;
  }
}

interface Props {
  active: boolean;
  onPick: () => void;
  onOpenUrl: () => void;
  onOpenRecent: (file: RecentFile) => void;
  onSample: () => void;
  loading: boolean;
}

export function Welcome({ active, onPick, onOpenUrl, onOpenRecent, onSample, loading }: Props) {
  const [recent, setRecent] = useState<RecentFile[]>([]);
  const [recentError, setRecentError] = useState<string | null>(null);
  const [version, setVersion] = useState<string | null>(null);

  const [update, setUpdate] = useState<UpdateStatus | null>(null);

  useEffect(() => {
    window.folioDesktop?.getAppInfo().then((info) => setVersion(info.version)).catch(() => {});
    return window.folioDesktop?.onUpdateStatus?.(setUpdate);
  }, []);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    void listRecent().then(files => { if (!cancelled) setRecent(files); });
    return () => { cancelled = true; };
  }, [active]);

  const forget = async (id: string) => {
    try { await removeRecent(id); setRecent((r) => r.filter((f) => f.id !== id)); setRecentError(null); }
    catch { setRecentError("无法移除最近打开的文件及其已识别文本。请重试。"); }
  };

  return (
    <div className="welcome">
      <div className="welcome-inner">
        <div className="hero">
          <h1>优雅阅读。</h1>
          <p>安静快速的 PDF 阅读器。您的文件不会离开此设备。</p>
        </div>

        <button className="dropzone" onClick={onPick} disabled={loading}>
          <div className="dropzone-icon">
            <Icon name={loading ? "file" : "upload"} size={26} />
          </div>
          <div className="dropzone-text">
            <strong>{loading ? "正在打开…" : "打开 PDF"}</strong>
            <span>{window.folioDesktop ? "将 PDF、Word 文档、链接或网页拖放到任意位置，或点击浏览"
              : "将 PDF、链接或网页拖放到任意位置，或点击浏览"}</span>
          </div>
          <kbd>{keys("Ctrl O")}</kbd>
        </button>

        <div className="welcome-links">
          <button className="link" onClick={onOpenUrl} disabled={loading}>
            <Icon name="link" size={15} /> 通过 URL 打开
          </button>
          <button className="link" onClick={onSample}>
            <Icon name="book" size={15} /> 试用示例文档
          </button>
        </div>

        {recent.length > 0 && (
          <section className="recent">
            <div className="recent-head">
              <h3>最近打开</h3>
              <button
                className="link"
                onClick={async () => {
                  if (!confirm("要从此设备移除所有最近打开的文件及所有已保存的已识别文本吗？")) return;
                  try { await clearRecent(); setRecent([]); setRecentError(null); }
                  catch { setRecentError("无法清除最近打开的文件和已识别文本。请重试。"); }
                }}
              >
                全部清除
              </button>
            </div>
            {recentError && <p role="alert">{recentError}</p>}
            <div className="recent-grid">
              {recent.map((f) => (
                <div key={f.id} className="recent-card" onClick={() => onOpenRecent(f)} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && onOpenRecent(f)}>
                  <div className="recent-thumb">
                    {f.thumb ? <img src={f.thumb} alt="" /> : <Icon name="file" size={28} />}
                    {f.lastPage > 1 && (
                      <span className="recent-progress" style={{ width: `${(f.lastPage / f.pages) * 100}%` }} />
                    )}
                  </div>
                  <div className="recent-meta">
                    <strong title={f.name}>{f.name.replace(/\.pdf$/i, "")}</strong>
                    <span>
                      {timeAgo(f.openedAt)} · {f.pages} 页 · {formatBytes(f.size)}
                    </span>
                  </div>
                  <button
                    className="recent-remove"
                    title="从最近打开中移除"
                    onClick={(e) => {
                      e.stopPropagation();
                      forget(f.id);
                    }}
                  >
                    <Icon name="close" size={13} />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {version && (
          <p className="version">
            Folio {version}
            {update && <UpdateLine status={update} />}
          </p>
        )}
      </div>
    </div>
  );
}
