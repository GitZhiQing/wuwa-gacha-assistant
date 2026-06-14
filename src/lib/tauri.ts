// ============================================================
// 环境检测 / Tauri API 封装
// ============================================================

/** 模块级缓存 — Tauri 环境在运行时不会改变 */
let _isTauri: boolean | null = null;

/**
 * 检测是否在 Tauri 环境中运行
 */
export function isTauri(): boolean {
  if (_isTauri === null) {
    _isTauri =
      typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  }
  return _isTauri;
}

/** 模块级缓存 — invoke 函数 */
let _invoke: ((cmd: string, args?: Record<string, unknown>) => Promise<unknown>) | null = null;

/**
 * 获取 Tauri invoke 函数（仅在 Tauri 环境可用）
 */
export async function getInvoke() {
  if (isTauri()) {
    if (!_invoke) {
      const { invoke } = await import("@tauri-apps/api/core");
      _invoke = invoke;
    }
    return _invoke;
  }
  throw new Error("Tauri API not available in browser");
}

/**
 * 打开外部 URL。
 *
 * Tauri 桌面环境的 webview 没有浏览器外壳，`<a target="_blank">` 默认无法打开
 * 系统浏览器（会被静默拦截）。因此在 Tauri 中通过 opener 插件唤起系统默认浏览器；
 * 浏览器模式下（npm run dev）回退到 window.open。
 */
export async function openExternalUrl(url: string): Promise<void> {
  if (isTauri()) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}
