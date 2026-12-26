import { keys, set } from "idb-keyval";
import { downloadOcrModel } from "../electron/ocr-download.mjs";
import catalog from "../electron/ocr-models.json";
import { SCAN_LANGUAGES, type ScanLanguage } from "./scanLanguage";

// Tesseract's browser worker reads these IndexedDB keys before looking in its local langPath.
export const OCR_CACHE_PATH = catalog.baseUrl.slice(0, -1);
const cacheKey = (code: ScanLanguage) => `${OCR_CACHE_PATH}/${code}.traineddata`;

export async function installedScanLanguages(): Promise<Set<ScanLanguage>> {
  const stored = new Set(await keys());
  return new Set(SCAN_LANGUAGES.filter(({ id }) => id === "eng" || stored.has(cacheKey(id))).map(({ id }) => id));
}

export async function installScanLanguage(code: ScanLanguage, signal: AbortSignal) {
  if (code === "eng") return;
  const install = async () => {
    if ((await installedScanLanguages()).has(code)) return;
    const name = catalog.languages[code].name;
    let data: Uint8Array;
    try {
      data = window.folioDesktop ? await window.folioDesktop.downloadOcrModel(code)
        : await downloadOcrModel(code, fetch, AbortSignal.any([signal, AbortSignal.timeout(90_000)]));
    } catch {
      throw new Error(`无法下载并验证 ${name} 语言包。请检查网络连接后重试。`);
    }
    signal.throwIfAborted();
    try { await set(cacheKey(code), data); }
    catch { throw new Error(`无法保存 ${name} 语言包。请检查可用存储空间后重试。`); }
  };
  if (navigator.locks) await navigator.locks.request(cacheKey(code), { signal }, install);
  else await install();
}
