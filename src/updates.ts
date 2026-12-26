/** One line about the updater's state, shared by the start screen and Settings. */
export function updateSummary(status: UpdateStatus): string {
  switch (status.state) {
    case "checking": return "正在检查更新…";
    case "downloading": return `正在下载 ${status.version}（${status.percent ?? 0}%）`;
    case "ready": return `版本 ${status.version} 已可安装。`;
    case "available": return `Folio ${status.version} 已可下载。`;
    case "latest": return "已是最新版本。";
    case "error": return `无法检查更新。${status.message ?? "请重试。"}`;
    case "unsupported":
      return status.message === "system" ? "更新将通过系统软件更新（apt）获取。" : "此副本不会自动更新。";
    default: return "";
  }
}
