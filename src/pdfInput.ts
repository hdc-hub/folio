export const MAX_PDF_BYTES = 300 * 1024 * 1024;
// The viewer creates a page view and DOM element for every reported page, even with lazy rendering.
export const MAX_PDF_PAGES = 10_000;

export function checkPdfSize(size: number, limit = MAX_PDF_BYTES) {
  if (size > limit) throw new Error("该 PDF 大于 300 MB。");
}

export function checkPageCount(count: number) {
  if (!Number.isSafeInteger(count) || count < 1) throw new Error("该 PDF 的页数无效。");
  if (count > MAX_PDF_PAGES) throw new Error("Folio 最多可打开 10,000 页的 PDF。");
}

export async function readPdfBlob(blob: Blob, signal: AbortSignal, limit = MAX_PDF_BYTES): Promise<Uint8Array> {
  checkPdfSize(blob.size, limit);
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    const abort = () => reader.abort();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(new Error("该文件可能已被移动或删除。"));
    reader.onabort = () => reject(signal.reason);
    reader.onloadend = () => signal.removeEventListener("abort", abort);
    signal.addEventListener("abort", abort, { once: true });
    reader.readAsArrayBuffer(blob);
  });
}

export async function readPdfResponse(response: Response, signal: AbortSignal, limit = MAX_PDF_BYTES, stallMs?: number) {
  const reader = response.body?.getReader();
  const cancel = () => { void reader?.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  // With stallMs, a transfer that goes quiet for that long ends. It limits each pause, not the whole file,
  // so a large PDF on a slow connection still arrives.
  let stalled = false;
  let stallTimer: ReturnType<typeof setTimeout> | undefined;
  const alive = () => {
    if (!stallMs) return;
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => { stalled = true; cancel(); }, stallMs);
  };
  try {
    signal.throwIfAborted();
    if (!response.ok) throw new Error(`服务器响应状态为 ${response.status}。`);
    checkPdfSize(Number(response.headers.get("content-length")), limit);
    if (!reader) throw new Error("服务器返回了空响应。");
    // Content-Length may be missing or describe compressed data. Grow on actual bytes, keeping
    // one buffer so even a response split into tiny chunks has a bounded allocation.
    let data = new Uint8Array(0);
    let size = 0;
    let checkedHeader = false;
    alive();
    for (;;) {
      const { value, done } = await reader.read();
      if (stalled) throw new Error("下载超时。");
      signal.throwIfAborted();
      alive();
      const nextSize = size + (value?.byteLength ?? 0);
      checkPdfSize(nextSize, limit);
      if (nextSize > data.length) {
        const grown = new Uint8Array(Math.min(limit, Math.max(nextSize, 1024, data.length * 2)));
        grown.set(data);
        data = grown;
      }
      if (value) data.set(value, size);
      size = nextSize;
      if (!checkedHeader && (size >= 1024 || done)) {
        if (!new TextDecoder().decode(data.subarray(0, Math.min(1024, size))).includes("%PDF-")) {
          throw new Error("该链接不是 PDF。");
        }
        checkedHeader = true;
      }
      if (done) return data.subarray(0, size);
    }
  } catch (error) {
    cancel();
    throw error;
  } finally {
    clearTimeout(stallTimer);
    signal.removeEventListener("abort", cancel);
    reader?.releaseLock();
  }
}

export function checkImageFileSize(bytes: number) {
  if (bytes > 24 * 1024 * 1024) throw new Error("请选择小于 24 MB 的图片。");
}

export function checkImageDimensions(width: number, height: number) {
  if (width * height > 20_000_000) throw new Error("请选择小于 2000 万像素的图片。");
}
