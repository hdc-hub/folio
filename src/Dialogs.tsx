import { useEffect, useState, type ReactNode } from "react";
import type { PDFDocumentProxy } from "./pdf";
import { Icon } from "./icons";
import { keys } from "./platform";

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="pill-btn" onClick={onClose} aria-label="关闭">
            <Icon name="close" size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}

const EDITIONS: Record<string, string> = {
  installed: "已安装",
  portable: "便携版 - 手动更新",
  appimage: "AppImage",
  package: "Linux 软件包（通过 apt 更新）",
};

export function AboutDialog({ onClose }: { onClose: () => void }) {
  const desktop = window.folioDesktop;
  const [info, setInfo] = useState<Awaited<ReturnType<FolioDesktop["getAppInfo"]>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    desktop?.getAppInfo().then(info => { if (!cancelled) setInfo(info); }).catch(() => {
      if (!cancelled) setError("无法读取应用详情。");
    });
    return () => { cancelled = true; };
  }, [desktop]);
  return <Modal title="关于 Folio" onClose={onClose}>
    <dl className="info-list">
      <div><dt>版本</dt><dd>{info?.version ?? (desktop ? "加载中..." : "浏览器版本")}</dd></div>
      <div><dt>版本类型</dt><dd>{EDITIONS[info?.mode ?? ""] ?? (desktop ? "开发版" : "网页版")}</dd></div>
      {info && <div><dt>位置</dt><dd className="installation-path">{info.location}</dd></div>}
    </dl>
    <div className="about-update">
      {!desktop && <p>文档和阅读偏好保存在此设备上。</p>}
      {info?.mode === "portable" && <p className="search-hint">使用安装程序以启用自动更新，并只保留一份已安装副本。</p>}
      {info?.mode === "package" && <p className="search-hint">新版本会随系统的软件更新（apt）一同提供。</p>}
      <div className="form-actions">
        {desktop && <button className="btn ghost" onClick={() => {
          void desktop.openInstallation().then(message => setError(message || null)).catch(() => setError("无法打开安装文件夹。"));
        }}>打开安装文件夹</button>}
      </div>
      {error && <p className="form-error">{error}</p>}
    </div>
  </Modal>;
}

function parsePdfDate(s?: string) {
  const m = s?.match(/D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?/);
  if (!m) return null;
  const d = new Date(+m[1], +(m[2] ?? 1) - 1, +(m[3] ?? 1), +(m[4] ?? 0), +(m[5] ?? 0));
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function InfoDialog({ pdf, name, size, onClose }: { pdf: PDFDocumentProxy; name: string; size: number; onClose: () => void }) {
  const [rows, setRows] = useState<[string, string][]>([]);

  useEffect(() => {
    (async () => {
      const { info } = (await pdf.getMetadata()) as { info: Record<string, string> };
      const first = await pdf.getPage(1);
      const [, , w, h] = first.view;
      const inches = (pt: number) => (pt / 72).toFixed(2);
      setRows(
        [
          ["文件", name],
          ["标题", info.Title],
          ["作者", info.Author],
          ["主题", info.Subject],
          ["页数", String(pdf.numPages)],
          ["页面大小", `${inches(w)} × ${inches(h)} 英寸`],
          ["文件大小", formatBytes(size)],
          ["创建时间", parsePdfDate(info.CreationDate)],
          ["修改时间", parsePdfDate(info.ModDate)],
          ["应用程序", info.Creator],
          ["制作方", info.Producer],
          ["PDF 版本", info.PDFFormatVersion],
        ].filter((r): r is [string, string] => !!r[1]),
      );
    })();
  }, [pdf, name, size]);

  return (
    <Modal title="文档信息" onClose={onClose}>
      <dl className="info-list">
        {rows.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}

const SHORTCUTS: [string, string][] = [
  ["打开文件", "Ctrl O"],
  ["新建标签页", "Ctrl T"],
  ["关闭标签页", "Ctrl W"],
  ["下一个标签页", "Control Tab"],
  ["上一个标签页", "Control Shift Tab"],
  ["从网址打开", "Ctrl Shift O"],
  ["在链接间后退 / 前进", "Alt ← / Alt →"],
  ["高亮选区或进入高亮模式", "H"],
  ["为选区添加备注", "N"],
  ["移除点击的高亮", "Delete"],
  ["查找", "Ctrl F"],
  ["保存 / 下载", "Ctrl S"],
  ["打印", "Ctrl P"],
  ["放大 / 缩小", "Ctrl + / −"],
  ["重置缩放", "Ctrl 0"],
  ["切换侧边栏", "Ctrl \\"],
  ["选择工具", "V"],
  ["绘制", "D"],
  ["添加文本", "T"],
  ["旋转页面", "R"],
  ["在“整理页面”中：删除所选页面", "Delete / Backspace"],
  ["在“整理页面”中：撤销 / 重做", "Ctrl Z / Ctrl Shift Z"],
  ["双页视图", "2"],
  ["专注模式", "F"],
  ["第一页 / 最后一页", "Home / End"],
  ["设置", "Ctrl ,"],
  ["快捷键", "?"],
];

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="键盘快捷键" onClose={onClose}>
      <dl className="info-list shortcuts">
        {SHORTCUTS.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>
              {keys(v).split(" ").map((key, i) => (key === "/" ? <span key={i}> / </span> : <kbd key={i}>{key}</kbd>))}
            </dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}

/** Returns the http(s) URL in `text`, or null if it isn't a single web link. */
export function parseWebUrl(text: string | null | undefined) {
  const value = (text ?? "").trim();
  if (!value || /\s/.test(value)) return null;
  try {
    const explicit = /^[a-z][a-z\d+.-]*:/i.test(value);
    const url = new URL(explicit ? value : "https://" + value);
    // Without a scheme, only accept text that looks like a domain ("example.com/a.pdf").
    return (url.protocol === "http:" || url.protocol === "https:") && (explicit || url.hostname.includes(".")) ? url.toString() : null;
  } catch {
    return null;
  }
}

export function OpenUrlDialog({ initial = "", onSubmit, onClose }: { initial?: string; onSubmit: (url: string) => void; onClose: () => void }) {
  const [value, setValue] = useState(initial);
  const url = parseWebUrl(value);
  return (
    <Modal title="从网址打开" onClose={onClose}>
      <form
        className="password-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (url) onSubmit(url);
        }}
      >
        <p>粘贴 PDF 或网页的链接。网页会转换为 PDF，可进行高亮和标注。您也可以将链接拖放或粘贴到 Folio 的任意位置。</p>
        <input type="url" autoFocus value={value} onChange={(e) => setValue(e.target.value)} placeholder="https://example.com/article" aria-label="PDF 网址" />
        {value.trim() && !url && <p className="form-error">请输入 http:// 或 https:// 地址。</p>}
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onClose}>
            取消
          </button>
          <button type="submit" className="btn primary" disabled={!url}>
            打开
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function PasswordDialog({
  name,
  error,
  onSubmit,
  onCancel,
}: {
  name: string;
  error?: string;
  onSubmit: (pw: string) => void;
  onCancel: () => void;
}) {
  const [pw, setPw] = useState("");
  return (
    <Modal title="需要密码" onClose={onCancel}>
      <form
        className="password-form"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(pw);
        }}
      >
        <p>
          “{name}” 受保护。请输入密码以打开。
        </p>
        <input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} placeholder="密码" />
        {error && <p className="form-error">{error}</p>}
        <div className="form-actions">
          <button type="button" className="btn ghost" onClick={onCancel}>
            取消
          </button>
          <button type="submit" className="btn primary" disabled={!pw}>
            打开
          </button>
        </div>
      </form>
    </Modal>
  );
}
