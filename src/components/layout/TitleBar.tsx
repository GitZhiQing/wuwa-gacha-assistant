"use client";

import { useState, useEffect, useRef } from "react";
import { isTauri } from "@/lib/tauri";
import { Minus, Square, X } from "lucide-react";

interface WindowControls {
  minimize: () => Promise<void>;
  toggleMaximize: () => Promise<void>;
  close: () => Promise<void>;
}

export function TitleBar() {
  const [mounted, setMounted] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const controlsRef = useRef<WindowControls | null>(null);

  useEffect(() => {
    setMounted(true);
    if (!isTauri()) return;

    let unlisten: (() => void) | undefined;
    import("@tauri-apps/api/window").then(({ getCurrentWindow }) => {
      const appWindow = getCurrentWindow();

      // 缓存窗口控制方法，避免每次点击都动态导入
      controlsRef.current = {
        minimize: () => appWindow.minimize(),
        toggleMaximize: () => appWindow.toggleMaximize(),
        close: () => appWindow.close(),
      };

      appWindow
        .listen("tauri://resize", () => {
          appWindow.isMaximized().then(setIsMaximized);
        })
        .then((fn) => {
          unlisten = fn;
        });

      appWindow.isMaximized().then(setIsMaximized);
    });

    return () => {
      unlisten?.();
    };
  }, []);

  const handleMinimize = () => controlsRef.current?.minimize();
  const handleMaximize = () => controlsRef.current?.toggleMaximize();
  const handleClose = () => controlsRef.current?.close();

  // SSR 阶段和浏览器模式：不渲染任何内容
  if (!mounted || !isTauri()) return null;

  return (
    <div
      data-tauri-drag-region
      className="fixed top-0 left-0 right-0 z-50 flex h-9 items-center justify-between bg-card border-b select-none"
    >
      <div className="flex items-center gap-2 pl-3">
        <span className="text-xs text-muted-foreground font-medium">
          鸣潮抽卡助手
        </span>
      </div>

      <div className="flex h-full">
        <button
          type="button"
          onClick={handleMinimize}
          className="inline-flex h-full w-11 items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          aria-label="最小化"
        >
          <Minus className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={handleMaximize}
          className="inline-flex h-full w-11 items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          aria-label="最大化"
        >
          <Square className="h-3 w-3" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={handleClose}
          className="inline-flex h-full w-11 items-center justify-center text-muted-foreground hover:bg-destructive hover:text-destructive-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          aria-label="关闭"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
