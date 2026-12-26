import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { ReaderContext } from "./documentTabs";
import { Icon } from "./icons";
import { keys } from "./platform";

export function DocumentTabBar({ tabs, tabKey }: { tabs: ReaderContext["tabs"]; tabKey: number }) {
  useSyncExternalStore(tabs.subscribe, tabs.snapshot);
  const selected = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (tabs.active === tabKey) {
      selected.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
      if (tabs.keyboardFocus === tabKey) selected.current?.focus({ preventScroll: true });
    }
  }, [tabs.active, tabs.keyboardFocus, tabKey]);
  return <nav className="document-tabs" aria-label="文档">
    <div className="document-tab-list" role="tablist" aria-label="已打开的文档">
      {tabs.all.map(tab => {
        const active = tab.key === tabKey;
        const name = tab.name || "资料库";
        return <div key={tab.key} className={active ? "document-tab selected" : "document-tab"}>
          <button type="button" role="tab" aria-selected={active} aria-controls={active ? "reader-panel" : undefined}
            id={active ? "selected-document-tab" : undefined} tabIndex={active ? 0 : -1}
            ref={active ? selected : undefined} title={name} aria-label={name} onClick={event => tabs.select(tab.key, event.detail === 0)}
            onKeyDown={event => {
              if (event.altKey || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              event.preventDefault(); event.stopPropagation();
              if (event.key === "Home" || event.key === "End") tabs.select(tabs.all[event.key === "Home" ? 0 : tabs.all.length - 1].key, true);
              else tabs.cycle(event.key === "ArrowRight" ? 1 : -1);
            }}>
            <Icon name={tab.name ? "file" : "book"} size={14} /><span>{name}</span>
          </button>
          <button className="close-document-tab" title={tab.dirty ? "有未保存的更改 · 关闭标签页" : "关闭标签页"}
            aria-label={`关闭 ${name}${tab.dirty ? "，有未保存的更改" : ""}`} onClick={() => void tabs.close(tab.key)}>
            {tab.dirty && <span className="dirty-dot" aria-hidden="true" />}<Icon name="close" size={13} />
          </button>
        </div>;
      })}
    </div>
    <button className="new-document-tab icon-btn" title={keys("新标签页 (Ctrl+T)")} aria-label="新标签页" onClick={() => tabs.library()}>
      <Icon name="plus" size={16} />
    </button>
  </nav>;
}
