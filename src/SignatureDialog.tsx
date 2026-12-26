import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "./pdf";
import { AnnotationMode, type PageViewport } from "pdfjs-dist";
import { Modal } from "./Dialogs";
import { keys } from "./platform";
import { Icon } from "./icons";
import { cleanSignature, fitSignature, nextSignatureName, positionSignature, readSignatures, type SignatureImage, type SignatureTarget } from "./signatures";

export function SignatureDialog({ pdf, pageNumber, targets, onApprove, onClose }: {
  pdf: PDFDocumentProxy; pageNumber: number; targets: SignatureTarget[];
  onApprove: (signature: SignatureImage, rect: number[], rememberAs?: string) => Promise<void>; onClose: () => void;
}) {
  const [signatures] = useState(readSignatures);
  const [signature, setSignature] = useState<SignatureImage | null>(signatures.length === 1 ? signatures[0] : null);
  const saved = signatures.find(item => item.url === signature?.url);
  const [remember, setRemember] = useState(false);
  const [name, setName] = useState("");
  const [source, setSource] = useState<HTMLCanvasElement | null>(null);
  const originalPhoto = useRef<HTMLCanvasElement | null>(null);
  const [crop, setCrop] = useState<number[] | null>(null);
  const [threshold, setThreshold] = useState(180);
  const [camera, setCamera] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [chosenTarget, setTargetId] = useState<string | null>(null);
  const targetId = chosenTarget ?? targets[0]?.id ?? "manual";
  const [manualCenter, setManualCenter] = useState<number[] | null>(null);
  const [size, setSize] = useState(150);
  const [preview, setPreview] = useState<{ url: string; width: number; height: number; viewport: PageViewport } | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const cropCanvas = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const captureGeneration = useRef(0);
  const mounted = useRef(true);
  const dragStart = useRef<number[] | null>(null);
  const selected = targets.find(target => target.id === targetId);
  const rect = signature && (selected ? fitSignature(signature, selected.rect)
    : manualCenter && preview && positionSignature(signature, size, manualCenter, preview.viewport.viewBox));

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; captureGeneration.current++; streamRef.current?.getTracks().forEach(track => track.stop()); };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let render: { cancel: () => void } | undefined;
    void (async () => {
      const page = await pdf.getPage(pageNumber);
      const native = page.getViewport({ scale: 1, rotation: 0 });
      const viewport = page.getViewport({ scale: Math.min(480 / native.width, 580 / native.height), rotation: 0 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
      if (cancelled) return;
      const task = page.render({ canvas, viewport, annotationMode: AnnotationMode.ENABLE_STORAGE }); render = task;
      await task.promise;
      if (!cancelled) setPreview({ url: canvas.toDataURL(), width: viewport.width, height: viewport.height, viewport });
    })().catch(reason => { if (!cancelled) setError("无法预览此页面：" + String(reason)); });
    return () => { cancelled = true; render?.cancel(); };
  }, [pdf, pageNumber]);

  useEffect(() => {
    if (camera && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      void videoRef.current.play().catch(() => setError("相机预览无法启动。请改为上传照片。"));
    }
  }, [camera]);

  useEffect(() => {
    if (!source || !cropCanvas.current) return;
    const canvas = cropCanvas.current;
    canvas.width = source.width; canvas.height = source.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(source, 0, 0);
    if (crop) { context.strokeStyle = "#2f6fed"; context.lineWidth = Math.max(2, source.width / 250); context.strokeRect(crop[0], crop[1], crop[2], crop[3]); }
  }, [source, crop]);

  useEffect(() => {
    if (!source || !crop) return;
    const timer = setTimeout(() => {
      try { setSignature(cleanSignature(source, crop, threshold)); setError(""); }
      catch (reason) { setSignature(null); setError((reason as Error).message); }
    }, 80);
    return () => clearTimeout(timer);
  }, [source, crop, threshold]);

  const stopCamera = () => {
    captureGeneration.current++;
    streamRef.current?.getTracks().forEach(track => track.stop()); streamRef.current = null;
    setCamera(false); setCameraReady(false); setCameraStarting(false);
  };
  useEffect(() => {
    const onSwitch = () => { if (window.frameElement?.hasAttribute("inert")) stopCamera(); };
    window.addEventListener("folio:tab-visibility", onSwitch);
    return () => window.removeEventListener("folio:tab-visibility", onSwitch);
  }, []);
  const startCamera = async () => {
    const generation = ++captureGeneration.current;
    setCameraStarting(true);
    setError("");
    try {
      // Desktop camera permission belongs to the Folio window that asks for consent.
      const devices = window.folioDesktop ? window.parent.navigator.mediaDevices : navigator.mediaDevices;
      if (!devices?.getUserMedia) throw new Error("相机不可用。请改为上传照片。");
      const stream = await devices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } }, audio: false });
      if (!mounted.current || generation !== captureGeneration.current) { stream.getTracks().forEach(track => track.stop()); return; }
      streamRef.current?.getTracks().forEach(track => track.stop()); streamRef.current = stream; setCamera(true);
    } catch (reason) { if (mounted.current && generation === captureGeneration.current) setError("无法访问相机。请检查相机权限或上传照片。" + (reason as Error).message); }
    finally { if (mounted.current && generation === captureGeneration.current) setCameraStarting(false); }
  };
  const acceptSource = (image: CanvasImageSource, width: number, height: number) => {
    const factor = Math.min(1, 1600 / Math.max(width, height));
    const canvas = document.createElement("canvas"); canvas.width = Math.round(width * factor); canvas.height = Math.round(height * factor);
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    const bounds = [0, 0, canvas.width, canvas.height];
    originalPhoto.current = canvas;
    setCrop(bounds); setThreshold(180); setRemember(false); setName("");
    try {
      setSignature(cleanSignature(canvas, bounds, 180)); setSource(null); setError("");
    } catch (reason) {
      setSignature(null); setSource(canvas); setError((reason as Error).message);
    }
  };
  const capture = () => {
    const video = videoRef.current;
    if (!video?.videoWidth) return;
    acceptSource(video, video.videoWidth, video.videoHeight); stopCamera();
  };
  const upload = async (file?: File) => {
    if (!file) return;
    stopCamera();
    const generation = ++captureGeneration.current;
    try {
      if (file.size > 20 * 1024 * 1024) throw new Error("请使用小于 20 MB 的照片。");
      if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) throw new Error("请选择 PNG、JPEG 或 WebP 图片。");
      const bitmap = await createImageBitmap(file);
      try { if (mounted.current && generation === captureGeneration.current) acceptSource(bitmap, bitmap.width, bitmap.height); }
      finally { bitmap.close(); }
    } catch (reason) { if (mounted.current && generation === captureGeneration.current) setError((reason as Error).message); }
  };
  const cropPoint = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return [Math.max(0, Math.min(event.currentTarget.width, (event.clientX - bounds.left) * event.currentTarget.width / bounds.width)),
      Math.max(0, Math.min(event.currentTarget.height, (event.clientY - bounds.top) * event.currentTarget.height / bounds.height))];
  };
  const approve = async () => {
    if (!signature || !rect || !preview || busy || source || camera || cameraStarting) return;
    setBusy(true); setError("");
    try {
      await onApprove(signature, rect, remember && !saved ? name : undefined);
      onClose();
    } catch (reason) { setError((reason as Error).message); setBusy(false); }
  };
  const screenRect = preview && rect ? [...preview.viewport.convertToViewportPoint(rect[0], rect[1]), ...preview.viewport.convertToViewportPoint(rect[2], rect[3])] : null;

  const ready = !!signature && !source && !camera && !cameraStarting;

  return <Modal title={"第 " + pageNumber + " 页签名"} onClose={() => { if (!busy) onClose(); }}>
    <div className="signature-dialog">
      <div className="signature-intro">
        <p>添加您的手写签名。添加前请检查位置。</p>
        <ol className="signature-steps" aria-label="签名进度">
          <li aria-current={!ready ? "step" : undefined} data-complete={ready || undefined}><span>{ready ? <Icon name="check" size={12} /> : "1"}</span> 添加签名</li>
          <li aria-current={ready ? "step" : undefined}><span>2</span> 放到页面上</li>
        </ol>
      </div>
      <div className="signature-workspace-scroll"><fieldset disabled={busy} className="signature-workspace">
        <section className="signature-editor" aria-label="签名拍摄/上传">
          <div className="signature-section-head"><h3>您的签名</h3>{saved && ready && <span className="signature-badge">已保存在此设备上</span>}</div>
          {signatures.length > 0 && !source && !camera && <label className="signature-field">已保存的签名
            <select value={saved?.key ?? ""} disabled={cameraStarting} onChange={event => {
              captureGeneration.current++;
              originalPhoto.current = null;
              setSignature(signatures.find(item => item.key === event.target.value) ?? null);
              setRemember(false); setName(""); setError("");
            }}>
              {!saved && <option value="" disabled>{signature ? "新签名" : "选择签名"}</option>}
              {signatures.map(item => <option key={item.key} value={item.key}>{item.name}</option>)}
            </select>
          </label>}
          {!signatures.length && !signature && !source && !camera && <div className="signature-empty">
            <div className="signature-paper"><Icon name="signature" size={76} /></div>
            <h4>从纸笔开始</h4><p>用深色墨水在白纸上签名，然后拍摄或上传照片。</p>
          </div>}
          {!source && !camera && <div className="signature-source-actions" data-compact={ready || undefined}>
            <button className="signature-source" disabled={cameraStarting} onClick={() => void startCamera()}><span className="signature-source-icon"><Icon name="camera" size={21} /></span><span><strong>{cameraStarting ? "正在打开相机..." : "使用相机"}</strong><small>拍摄纸上的签名</small></span><Icon name="chevronRight" size={15} /></button>
            <button className="signature-source" onClick={() => uploadRef.current?.click()}><span className="signature-source-icon"><Icon name="upload" size={21} /></span><span><strong>上传照片</strong><small>PNG、JPG 或 WebP</small></span><Icon name="chevronRight" size={15} /></button>
          </div>}
          <input ref={uploadRef} className="signature-upload" aria-label="上传签名照片" type="file" accept="image/png,image/jpeg,image/webp" onChange={event => { void upload(event.target.files?.[0]); event.target.value = ""; }} />
          {camera && <div className="signature-camera">
            <div className="signature-camera-frame"><video ref={videoRef} muted playsInline onLoadedData={() => setCameraReady(true)} /><span className="signature-camera-guide" aria-hidden="true" /></div>
            <p className="signature-hint">保持纸张平放，并让签名位于取景框内。</p>
            <div className="form-actions"><button className="btn ghost" onClick={stopCamera}>停止相机</button><button className="btn primary" disabled={!cameraReady} onClick={capture}><Icon name="camera" size={15} /> 拍摄纸张</button></div>
          </div>}
          {source && <div className="signature-crop">
            <p className="signature-hint">拖动框选签名，以去除纸张边缘和阴影。</p>
            <div className="signature-photo"><canvas ref={cropCanvas} aria-label="裁剪签名照片" onPointerDown={event => { if (event.button !== 0) return; dragStart.current = cropPoint(event); event.currentTarget.setPointerCapture(event.pointerId); }}
              onPointerMove={event => { if (!dragStart.current) return; const point = cropPoint(event); setCrop([Math.min(point[0], dragStart.current[0]), Math.min(point[1], dragStart.current[1]), Math.max(1, Math.abs(point[0] - dragStart.current[0])), Math.max(1, Math.abs(point[1] - dragStart.current[1]))]); }}
              onPointerUp={() => { dragStart.current = null; }} onPointerCancel={() => { dragStart.current = null; }} /></div>
            <label className="signature-range">墨水敏感度 <input aria-label="墨水敏感度" type="range" min="70" max="245" value={threshold} onChange={event => setThreshold(+event.target.value)} /></label>
            <button className="btn primary signature-use" disabled={!signature} onClick={() => {
              try { setSignature(cleanSignature(source, crop!, threshold)); setSource(null); setError(""); }
              catch (reason) { setError((reason as Error).message); }
            }}>使用此签名 <Icon name="chevronRight" size={15} /></button>
            <button className="btn ghost" onClick={() => { originalPhoto.current = null; setSource(null); setSignature(null); setError(""); }}>选择其他照片</button>
          </div>}
          {signature && !camera && <div className="signature-image"><img src={signature.url} alt="您的签名预览" /><span><Icon name="check" size={13} /> 背景已去除</span></div>}
          {ready && originalPhoto.current && <button className="btn ghost" onClick={() => setSource(originalPhoto.current)}>调整裁剪和墨水</button>}
          {ready && !saved && <label className="signature-remember"><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} /><span>记住这枚签名<small>仅保存在此设备上。可在设置中删除。</small></span></label>}
          {ready && !saved && remember && <label className="signature-field">签名名称
            <input value={name} maxLength={64} placeholder={nextSignatureName(signatures)} onChange={event => setName(event.target.value)} />
          </label>}
          <div className="signature-privacy"><Icon name="lock" size={14} /><span>在此设备上处理。不会上传。</span></div>
          <details className="signature-details"><summary>关于签名与保存副本</summary><p>这会添加可见签名，而不是数字证书。更改可能会影响现有的数字签名。记住的签名会以未加密形式存储在此电脑上。使用 {keys("Ctrl+Z")} 可撤销；保存副本会导出已签名的 PDF。</p></details>
        </section>
        <section className="signature-document" aria-label="签名位置预览">
          <div className="signature-section-head"><h3>第 {pageNumber} 页</h3><span className="signature-badge">{selected ? "建议位置" : "页面预览"}</span></div>
          {ready && <div className="signature-placement-controls">
            <label className="signature-field">位置<select aria-label="签名位置" value={targetId} onChange={event => setTargetId(event.target.value)}>{targets.map(target => <option key={target.id} value={target.id}>{target.label}</option>)}<option value="manual">选择此页面上的位置</option></select></label>
            {targetId === "manual" && <label className="signature-range">签名宽度 <input aria-label="签名宽度" type="range" min="40" max="300" value={size} onChange={event => setSize(+event.target.value)} /></label>}
          </div>}
          <div className="signature-page-stage">
            {preview ? <div className="signature-page" data-placeable={ready && targetId === "manual" || undefined} style={{ width: Math.min(280, preview.width), aspectRatio: preview.width / preview.height }}
              role={ready && targetId === "manual" ? "button" : undefined} tabIndex={ready && targetId === "manual" ? 0 : undefined} aria-label={ready && targetId === "manual" ? "在第 " + pageNumber + " 页放置签名" : undefined} aria-describedby="signature-placement-hint"
              onClick={event => {
                if (!ready || targetId !== "manual") return;
                setTargetId("manual");
                const area = event.currentTarget.getBoundingClientRect();
                setManualCenter(preview.viewport.convertToPdfPoint((event.clientX - area.left) * preview.width / area.width, (event.clientY - area.top) * preview.height / area.height));
              }} onKeyDown={event => {
                if (event.altKey || !ready || targetId !== "manual" || !["Enter", " ", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
                event.preventDefault();
                setTargetId("manual");
                const area = rect || preview.viewport.viewBox;
                setManualCenter([(area[0] + area[2]) / 2 + (event.key === "ArrowLeft" ? -5 : event.key === "ArrowRight" ? 5 : 0), (area[1] + area[3]) / 2 + (event.key === "ArrowDown" ? -5 : event.key === "ArrowUp" ? 5 : 0)]);
              }}><img className="signature-page-background" src={preview.url} alt={"第 " + pageNumber + " 页位置预览"} />
                {signature && screenRect && <img className="signature-placement" src={signature.url} alt="建议的签名位置" style={{ left: Math.min(screenRect[0], screenRect[2]) / preview.width * 100 + "%", top: Math.min(screenRect[1], screenRect[3]) / preview.height * 100 + "%", width: Math.abs(screenRect[2] - screenRect[0]) / preview.width * 100 + "%", height: Math.abs(screenRect[3] - screenRect[1]) / preview.height * 100 + "%" }} />}
              </div> : <div className="signature-page-loading" role="status"><Icon name="file" size={30} /><span>正在加载页面预览...</span></div>}
          </div>
          <p className="signature-hint" id="signature-placement-hint" aria-live="polite">{!ready ? "您的签名将出现在此处供检查。" : selected ? "已检测到签名栏或签名线。请检查建议位置。" : manualCenter ? "点击可重新定位，或使用方向键微调。" : "点击页面放置签名，或聚焦后按 Enter 键。"}</p>
        </section>
      </fieldset></div>
      {error && <p className="form-error signature-error" role="alert">{error}</p>}
      <div className="signature-footer"><span>未经您确认，不会添加任何内容。</span><div className="form-actions"><button className="btn ghost" disabled={busy} onClick={onClose}>取消</button><button className="btn primary" disabled={!ready || !rect || !preview || busy} onClick={() => void approve()}><Icon name="check" size={15} />{busy ? "正在添加签名..." : "确认并添加签名"}</button></div></div>
    </div>
  </Modal>;
}
