import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { PDFDocumentProxy } from "./pdf";
import { Modal } from "./Dialogs";
import { DEFAULT_PRINT, parsePages, planSheets, checkPrintBudget, overlapFromPoints, overlapToPoints, type OverlapUnit, type PageSize, type PrintSettings } from "./printLayout";
import { renderPrintSheet, encodePrintSheet } from "./printRender";
import "./print.css";

const previewStyle = (size?: PageSize): CSSProperties => ({
  "--print-ratio": size ? size.width / size.height : 8.5 / 11,
} as CSSProperties);

function dimensions(size: PageSize) {
  return [size.width, size.height].map(points => Number((points / 72).toFixed(2))).join(" × ") + " 英寸";
}

function BasicPrint({ pdf, currentPage, onPrint }: { pdf: PDFDocumentProxy; currentPage: number; onPrint: () => void }) {
  const [number, setNumber] = useState(currentPage);
  const [preview, setPreview] = useState<{ number: number; size: PageSize; url: string } | null>(null);
  const [failedPage, setFailedPage] = useState<number | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void (async () => {
      const page = await pdf.getPage(number);
      signal.throwIfAborted();
      const { width, height } = page.getViewport({ scale: 1 });
      const size = { width, height };
      const clip = { x: 0, y: 0, width, height };
      const sheet = { ...size, placements: [{ ...clip, clip, page: number, scale: 1 }] };
      // Only the visible thumbnail is rasterized. Print hands off the complete PDF snapshot.
      const canvas = await renderPrintSheet(pdf, sheet, DEFAULT_PRINT, 900 * 72 / Math.max(width, height), signal);
      try {
        if (!signal.aborted) setPreview({ number, size, url: canvas.toDataURL() });
      } finally { canvas.width = canvas.height = 0; }
    })().catch(() => { if (!signal.aborted) setFailedPage(number); });
    return () => controller.abort();
  }, [pdf, number]);
  const visible = preview?.number === number ? preview : null;
  return <div className="print-basic" style={previewStyle(preview?.size)}>
    <div className="print-paper">
      {visible ? <img src={visible.url} alt={`第 ${number} 页的预览`} /> :
        <p>{failedPage === number ? "预览不可用。" : "正在准备预览…"}</p>}
    </div>
    <div className="print-preview-nav">
      <button className="pill-btn" aria-label="上一页" disabled={number === 1} onClick={() => setNumber(number - 1)}>‹</button>
      <span aria-live="polite">第 {number} 页，共 {pdf.numPages} 页{visible && " · " + dimensions(visible.size)}</span>
      <button className="pill-btn" aria-label="下一页" disabled={number === pdf.numPages} onClick={() => setNumber(number + 1)}>›</button>
    </div>
    <div className="print-footer"><p className="print-hint">请在系统对话框中选择打印机、页面和份数。</p>
      <button className="btn primary" onClick={onPrint}>打印…</button></div>
  </div>;
}

export function PrintDialog({ pdf, currentPage, name, onPrint, onClose }: {
  pdf: PDFDocumentProxy; currentPage: number; name: string; onPrint: () => void; onClose: () => void;
}) {
  const [advanced, setAdvanced] = useState(false);
  const [settings, setSettings] = useState(DEFAULT_PRINT);
  const [overlapUnit, setOverlapUnit] = useState<OverlapUnit>("in");
  const [selection, setSelection] = useState("all");
  const [range, setRange] = useState("");
  const [copies, setCopies] = useState(1);
  const [printers, setPrinters] = useState<{ name: string; displayName: string; isDefault: boolean }[]>([]);
  const [printer, setPrinter] = useState("");
  const [sizes, setSizes] = useState<PageSize[]>([]);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [preview, setPreview] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const job = useRef<AbortController | null>(null);
  const update = <K extends keyof PrintSettings>(key: K, value: PrintSettings[K]) => setSettings(s => ({ ...s, [key]: value }));
  useEffect(() => {
    const oldFocus = document.activeElement as HTMLElement | null;
    const dialog = root.current!.closest<HTMLElement>(".modal")!;
    dialog.querySelector<HTMLElement>("select,button")?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const controls = [...dialog.querySelectorAll<HTMLElement>("button:not(:disabled),input:not(:disabled),select:not(:disabled),summary,[tabindex='0']")]
        .filter(control => control.checkVisibility() && control.tabIndex >= 0);
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    };
    dialog.addEventListener("keydown", trap);
    return () => { job.current?.abort(); dialog.removeEventListener("keydown", trap); oldFocus?.focus(); };
  }, []);
  useEffect(() => {
    if (!advanced || sizes.length) return;
    let cancelled = false;
    void (async () => {
      const result: PageSize[] = [];
      for (let n = 1; n <= pdf.numPages; n++) {
        if (cancelled) return;
        const page = await pdf.getPage(n), size = page.getViewport({ scale: 1 });
        result.push({ width: size.width, height: size.height });
      }
      if (!cancelled) setSizes(result);
    })().catch(() => { if (!cancelled) setError("无法读取页面尺寸。"); });
    return () => { cancelled = true; };
  }, [pdf, advanced, sizes.length]);
  useEffect(() => {
    if (!advanced) return;
    let cancelled = false;
    void window.folioDesktop?.getPrinters().then(result => {
      if (!cancelled) setPrinters(result);
    }).catch(() => { if (!cancelled) setMessage("打印机列表不可用。请在系统对话框中选择打印机。"); });
    return () => { cancelled = true; };
  }, [advanced]);

  const layout = useMemo(() => {
    if (!advanced || !sizes.length) return { sheets: [], error: "" };
    try {
      const pages = selection === "current" ? [currentPage] : selection === "range" ? parsePages(range, pdf.numPages) : sizes.map((_, i) => i + 1);
      return { sheets: planSheets(pages, sizes, settings), error: "" };
    } catch (e) { return { sheets: [], error: (e as Error).message }; }
  }, [advanced, sizes, selection, currentPage, range, pdf.numPages, settings]);
  const index = Math.min(sheetIndex, Math.max(0, layout.sheets.length - 1));
  const sheet = layout.sheets[index];
  const budgetError = useMemo(() => {
    try { checkPrintBudget(layout.sheets, settings.dpi); return ""; }
    catch (error) { return (error as Error).message; }
  }, [layout.sheets, settings.dpi]);
  useEffect(() => {
    const controller = new AbortController();
    setPreview("");
    if (sheet) void renderPrintSheet(pdf, sheet, settings, 38, controller.signal).then(canvas => {
      if (!controller.signal.aborted) setPreview(canvas.toDataURL());
      canvas.width = canvas.height = 0;
    }).catch(() => { if (!controller.signal.aborted) setError("无法渲染打印预览。"); });
    return () => controller.abort();
  }, [pdf, sheet, settings]);

  const submit = async () => {
    if (!window.folioDesktop || busy || budgetError || !layout.sheets.length || copies < 1 || copies > 999 || !Number.isInteger(copies)) return;
    const controller = new AbortController(); job.current = controller;
    setBusy(true); setError(""); setMessage("");
    try {
      const images: string[] = []; let bytes = 0;
      for (let i = 0; i < layout.sheets.length; i++) {
        setProgress(`正在准备第 ${i + 1} 张纸，共 ${layout.sheets.length} 张…`);
        const canvas = await renderPrintSheet(pdf, layout.sheets[i], settings, settings.dpi, controller.signal,
          layout.sheets[0].width > layout.sheets[0].height);
        let image: string;
        try { image = await encodePrintSheet(canvas, controller.signal); }
        finally { canvas.width = canvas.height = 0; }
        bytes += image.length;
        if (bytes > 64 * 1024 * 1024) throw new Error("此任务的编码图片超过 64 MiB。请减少所选页面、降低海报缩放/重叠，或选择更低的 dpi。");
        images.push(image);
      }
      controller.signal.throwIfAborted();
      setProgress("正在等待系统打印对话框…");
      const result = await window.folioDesktop.printSheets({ images, paper: settings.paper, dpi: settings.dpi,
        landscape: layout.sheets[0].width > layout.sheets[0].height, copies, printer, booklet: settings.mode === "booklet" });
      if (controller.signal.aborted) return;
      if (result.ok) { setMessage("系统已接受打印任务。"); }
      else if (/cancel/i.test(result.error ?? "")) setMessage("打印已取消。");
      else setError(result.error || "无法打印。请检查所选打印机。");
    } catch (e) { if (!controller.signal.aborted) setError((e as Error).message); }
    finally { if (job.current === controller) { job.current = null; setBusy(false); setProgress(""); } }
  };
  const close = () => { if (!busy) onClose(); else if (!progress.startsWith("正在等待")) { job.current?.abort(); setProgress("正在取消准备…"); } };
  return <Modal title="打印" onClose={close}>
    <div className="print-dialog" ref={root}>
      <div className="print-tabs" role="tablist" aria-label="打印设置">{["Basic", "Advanced"].map(tab =>
        <button key={tab} role="tab" id={`print-tab-${tab}`} aria-controls="print-panel" aria-selected={advanced === (tab === "Advanced")}
          tabIndex={advanced === (tab === "Advanced") ? 0 : -1} disabled={busy} onClick={() => setAdvanced(tab === "Advanced")}
          onKeyDown={event => {
            if (event.altKey || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === "Home" ? false : event.key === "End" ? true : !advanced;
            setAdvanced(next); root.current?.querySelector<HTMLElement>(`#print-tab-${next ? "Advanced" : "Basic"}`)?.focus();
          }}>{tab === "Advanced" ? "高级选项" : "基础"}</button>)}</div>
      <div id="print-panel" role="tabpanel" aria-labelledby={`print-tab-${advanced ? "Advanced" : "Basic"}`}>
        <p className="print-filename" title={name}><strong>{name}</strong><span>{pdf.numPages} 页</span></p>
        {!advanced ? <BasicPrint pdf={pdf} currentPage={currentPage} onPrint={onPrint} /> : <>
          <div className="print-columns">
            <fieldset disabled={busy} className="print-options">
              <section><h3>布局</h3><div className="print-modes" role="group" aria-label="布局">
                {(["size", "poster", "multiple", "booklet"] as const).map(mode => <button key={mode} type="button" aria-pressed={settings.mode === mode} onClick={() => update("mode", mode)}>{{ size: "单页", poster: "海报", multiple: "每张多页", booklet: "小册子" }[mode]}</button>)}
              </div>
              {settings.mode === "size" && <label className="print-inline">缩放方式
                <select value={settings.sizing} onChange={e => update("sizing", e.target.value as PrintSettings["sizing"])}>
                  <option value="fit">适应页面</option><option value="actual">实际大小</option>
                  <option value="shrink">缩小过大页面</option><option value="custom">自定义缩放</option>
                </select></label>}
              {settings.mode === "size" && (settings.sizing === "actual" || settings.sizing === "custom") && <p className="print-hint">超出纸张四分之一英寸边距的内容会被裁剪。请查看预览。</p>}
              {(settings.mode === "poster" || settings.mode === "size" && settings.sizing === "custom") && <label className="print-inline">{settings.mode === "poster" ? "平铺缩放 (%)" : "自定义缩放 (%)"}<input type="number" min="10" max="400" value={settings.scale} onChange={e => update("scale", e.target.valueAsNumber)} /></label>}
              {settings.mode === "poster" && <><label className="print-inline">重叠<input aria-label="海报重叠" type="number" min="0" step={overlapUnit === "in" ? "0.05" : "1"}
                value={Number.isFinite(settings.overlapPoints) ? +overlapFromPoints(settings.overlapPoints, overlapUnit).toFixed(6) : ""}
                onChange={e => update("overlapPoints", overlapToPoints(e.target.valueAsNumber, overlapUnit))} /></label>
                <label className="print-inline">重叠单位<select aria-label="重叠单位" value={overlapUnit} onChange={e => setOverlapUnit(e.target.value as OverlapUnit)}><option value="in">英寸</option><option value="mm">毫米</option></select></label>
                <p className="print-hint">相邻图块会按所选重叠量重复，先从左到右再向下。裁掉纸张的四分之一英寸边距，并对齐重复内容。不包含裁切标记。</p></>}
              {settings.mode === "multiple" && <label className="print-inline">每张纸页数<select value={settings.perSheet} onChange={e => update("perSheet", +e.target.value)}>{[2, 4, 6, 9, 16].map(n => <option key={n}>{n}</option>)}</select></label>}
              {settings.mode === "booklet" && <p className="print-hint">沿中间对折。请在系统对话框中选择双面打印，并根据方向选择{settings.orientation === "portrait" ? "长边" : "短边"}装订。</p>}
              </section>
              <section><div className="print-inline print-selection"><label htmlFor="print-pages">要打印的页面</label>
                <select id="print-pages" value={selection} onChange={e => setSelection(e.target.value)}>
                <option value="all">全部页面</option><option value="current">当前页面（{currentPage}）</option><option value="range">页面范围…</option>
              </select></div>
              {selection === "range" && <input aria-label="页面范围" placeholder="1-3, 5" value={range} onChange={e => setRange(e.target.value)} />}</section>
              <details><summary>纸张与质量</summary><label className="print-inline">打印质量<select aria-label="打印质量" value={settings.dpi} onChange={e => update("dpi", +e.target.value as PrintSettings["dpi"])}>{[150, 300, 600].map(dpi => <option key={dpi} value={dpi}>{dpi} dpi</option>)}</select></label>
                <label className="print-inline">纸张尺寸<select value={settings.paper} onChange={e => update("paper", e.target.value as PrintSettings["paper"])}>{["Letter", "A4", "Legal"].map(p => <option key={p}>{p}</option>)}</select></label>
                <h3>方向</h3><div className="print-radio-row">{(["auto", "portrait", "landscape"] as const).map(value => <label key={value}><input type="radio" name="print-orientation" checked={settings.orientation === value} onChange={() => update("orientation", value)} />{{ auto: "自动", portrait: "竖向", landscape: "横向" }[value]}</label>)}</div>
                <label className="print-check"><input type="checkbox" checked={settings.grayscale} onChange={e => update("grayscale", e.target.checked)} />以灰度打印</label>
                <label className="print-check"><input type="checkbox" checked={settings.toner} onChange={e => update("toner", e.target.checked)} />节省墨水/碳粉</label>
              </details>
              <details className="print-device"><summary>打印机与份数</summary><fieldset disabled={busy} className="print-printer">
                <label>打印机<select value={printer} onChange={e => setPrinter(e.target.value)}>
                  <option value="">系统默认</option>{printers.map(p => <option key={p.name} value={p.name}>{p.displayName || p.name}</option>)}
                </select></label>
                <label>份数<input type="number" min="1" max="999" value={copies} onChange={e => setCopies(e.target.valueAsNumber)} /></label>
              </fieldset></details>
            </fieldset>
            <div className="print-preview" aria-label="打印预览" style={previewStyle(sheet)}>
              {sheet && <><p>缩放：{[...new Set(sheet.placements.map(p => `${Math.round(p.scale * 100)}%`))].join(", ") || "空白"}</p><p>{(sheet.width / 72).toFixed(2)} × {(sheet.height / 72).toFixed(2)} 英寸</p></>}
              <div className="print-paper">{preview ? <img src={preview} alt={`第 ${index + 1} 张纸的预览`} /> : <p>{layout.error ? "无预览" : "正在准备预览…"}</p>}</div>
              <div className="print-preview-nav"><button className="pill-btn" aria-label="上一张纸" disabled={index === 0} onClick={() => setSheetIndex(index - 1)}>‹</button><span>第 {sheet ? index + 1 : 0} 张纸，共 {layout.sheets.length} 张</span><button className="pill-btn" aria-label="下一张纸" disabled={index >= layout.sheets.length - 1} onClick={() => setSheetIndex(index + 1)}>›</button></div>
            </div>
          </div>
          {(layout.error || budgetError || error || !Number.isInteger(copies) || copies < 1 || copies > 999) && <p className="form-error" role="alert">{layout.error || budgetError || error || "份数必须在 1 到 999 之间。"}</p>}
          <p className="print-status" role="status">{progress || message}</p>
          <div className="form-actions"><button className="btn ghost" onClick={close} disabled={busy && progress.startsWith("正在等待")}>{busy ? "取消准备" : "取消"}</button>
            <button className="btn primary" onClick={() => void submit()} disabled={busy || !window.folioDesktop || !preview || !sheet || !!layout.error || !!budgetError || !Number.isInteger(copies) || copies < 1 || copies > 999}>继续打印…</button></div>
        </>}
      </div>
    </div>
  </Modal>;
}
