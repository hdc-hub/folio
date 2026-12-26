// "Save a copy" for a document with recognized text: put the text into the copy when that is safe, and say why when not.
import type { PDFDocumentProxy } from "../../../pdf";
import type { OcrSession } from "../session/OcrSession";
import { embedRecognizedText } from "./embedText";

/** Why a copy went without the recognized text. */
export type TextProblem = "protected" | "signature" | "characters" | "failed";

export interface SavedCopy {
  bytes: Uint8Array;
  /** The recognized text is in `bytes`. */
  embedded: boolean;
  problem?: TextProblem;
}

/**
 * Whether the document can't take the text: it is encrypted (pdf-lib can't read it), or has a signature field (rewriting
 * the file could break a signature). pdf.js doesn't say whether a signature field is filled in, and a blank one looks
 * just like a signed one, so any signature field counts.
 */
async function whyNot(pdf: PDFDocumentProxy): Promise<TextProblem | undefined> {
  const { info } = await pdf.getMetadata();
  if ((info as { EncryptFilterName?: string | null }).EncryptFilterName) return "protected";
  const fields = await pdf.getFieldObjects();
  for (const field of fields?.values() ?? []) {
    if (field.some((f) => (f as { type?: string }).type === "signature")) return "signature";
  }
}

/** `bytes` with the session's recognized text added; `bytes` itself, unchanged, when there is none or it can't be added. */
export async function copyWithText(session: OcrSession | null, bytes: Uint8Array, order?: readonly number[]): Promise<SavedCopy> {
  if (!session || (![...session.pages.values()].some((items) => items.length) && !(order && session.embedded.size))) return { bytes, embedded: false };
  try {
    const problem = await whyNot(session.pdf);
    if (problem) return { bytes, embedded: false, problem };
    const pages = order ? new Map(order.flatMap((source, i) => session.pages.has(source) ? [[i + 1, session.pages.get(source)!] as const] : [])) : session.pages;
    const embedded = order ? new Set(order.flatMap((source, i) => session.embedded.has(source) ? [i + 1] : [])) : session.embedded;
    const result = await embedRecognizedText(bytes, pages, embedded);
    return { bytes: result.bytes, embedded: result.embedded, ...(result.unsupported && { problem: "characters" as const }) };
  } catch {
    return { bytes, embedded: false, problem: "failed" };
  }
}

const REASONS: Record<TextProblem, string> = {
  protected: "受保护的文件无法添加识别文本。",
  signature: "该文件有签名域，重写可能破坏签名，故未加入识别文本。",
  characters: "含有导出字体无法写入字符的页面已保存，但没有 OCR 文字层。",
  failed: "无法添加识别文本。",
};

/** What to tell the reader once a copy is saved. */
export function savedMessage({ markup, embedded, problem }: { markup: boolean } & Omit<SavedCopy, "bytes">): string {
  const extras = [markup && "你的高亮和笔记", embedded && "识别文本"].filter(Boolean);
  const saved = extras.length ? `已保存副本（含${extras.join("和")}）` : "已开始下载";
  return problem ? `${saved}。${REASONS[problem]}` : saved;
}
