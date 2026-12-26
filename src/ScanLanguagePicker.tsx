import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "./icons";
import { SCAN_LANGUAGES, type ScanLanguage } from "./scanLanguage";
import { installedScanLanguages, installScanLanguage } from "./scanLanguagePacks";

function searchable(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

export function ScanLanguagePicker({ value, onChange }: { value: ScanLanguage[]; onChange: (next: ScanLanguage[]) => void }) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const session = useRef<AbortController | null>(null);
  const [installed, setInstalled] = useState<Set<ScanLanguage> | null>(null);
  const [downloading, setDownloading] = useState("");
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState(value);
  const selected = SCAN_LANGUAGES.filter(language => value.includes(language.id));
  const filter = searchable(query);
  const visible = [...selected, ...SCAN_LANGUAGES.filter(language => !value.includes(language.id))]
    .filter(language => searchable(language.name + " " + language.nativeName).includes(filter));
  const summary = selected.length === 1 ? selected[0].name : `${selected.length} 种语言`;
  const missing = SCAN_LANGUAGES.filter(({ id }) => draft.includes(id) && !installed?.has(id) && id !== "eng");
  const megabytes = (missing.reduce((sum, language) => sum + language.bytes, 0) / 1_000_000).toFixed(1);
  useEffect(() => () => session.current?.abort(), []);

  async function apply() {
    const signal = session.current?.signal;
    if (!signal || signal.aborted) return;
    setError("");
    try {
      for (const language of missing) {
        setDownloading(language.name);
        await installScanLanguage(language.id, signal);
        signal.throwIfAborted();
        setInstalled(previous => new Set(previous).add(language.id));
      }
      if (!panel.current?.matches(":popover-open")) return;
      if (missing.length || draft.join("+") !== value.join("+")) onChange([...draft]);
      panel.current?.hidePopover();
    } catch (reason) {
      if (!signal.aborted) setError(reason instanceof Error ? reason.message : "无法保存语言包。");
    } finally {
      if (!signal.aborted) setDownloading("");
    }
  }

  return <div className="scan-picker" onKeyDown={event => {
    if (event.key === "Escape" && panel.current?.matches(":popover-open")) {
      event.stopPropagation();
      event.preventDefault();
      panel.current.hidePopover();
    }
  }}>
    <button type="button" className="btn scan-picker-trigger" popoverTarget={id} aria-haspopup="dialog"
      aria-label={`扫描语言：${summary}`} onClick={() => { setDraft(value); setQuery(""); }}>
      {summary}<Icon name="chevronDown" size={14} />
    </button>
    <div ref={panel} id={id} popover="auto" role="dialog" aria-label="选择扫描语言" className="scan-picker-panel"
      onToggle={event => {
        session.current?.abort();
        if (event.newState !== "open") return;
        session.current = new AbortController();
        const { signal } = session.current;
        setInstalled(null);
        setDownloading("");
        setError("");
        search.current?.focus();
        void installedScanLanguages().then(packs => { if (!signal.aborted) setInstalled(packs); }).catch(() => {
          if (!signal.aborted) setError("无法读取已保存的语言包。请检查设备存储，然后重新打开列表。");
        });
      }}>
      <input ref={search} type="search" aria-label="搜索语言" placeholder="搜索语言"
        value={query} onChange={event => setQuery(event.target.value)} />
      <div className="scan-picker-options">
        {visible.map(({ id: code, name, nativeName }) => <label key={code}>
          <input type="checkbox" aria-label={name} checked={draft.includes(code)} disabled={!!downloading}
            onChange={event => setDraft(event.target.checked ? [...draft, code] : draft.filter(item => item !== code))} />
          <span>{name}</span>{nativeName && <small dir="auto">{nativeName}</small>}
          {installed && !installed.has(code) && <span title="一次性下载" className="scan-pack-icon"><Icon name="download" size={13} /></span>}
        </label>)}
        {!visible.length && <p role="status">暂无匹配的语言</p>}
      </div>
      {error && <p role="alert" className="form-error">{error}</p>}
      <footer>
        <span role="status">{downloading ? `正在下载 ${downloading}…` : draft.length ? `${draft.length} 已选` : "请选择一种语言"}</span>
        <button type="button" className="btn primary" disabled={!draft.length || !!downloading || (!installed && !!missing.length)}
          onClick={() => void apply()}>{missing.length ? `下载 · ${megabytes} MB` : "应用"}</button>
      </footer>
    </div>
  </div>;
}
