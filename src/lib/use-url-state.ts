"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * 将单个状态写入 URL query（history.replaceState，不产生历史栈污染、不触发路由跳转）。
 * 适用于 output: export 静态导出 + Tauri webview 场景，不依赖任何第三方库。
 */
function writeUrlParam(key: string, serialized: string | null) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (serialized === null || serialized === "") {
    url.searchParams.delete(key);
  } else {
    url.searchParams.set(key, serialized);
  }
  window.history.replaceState(null, "", url);
}

/**
 * 读取并写入单个数字型 URL 参数。
 * - 初始值优先取 URL，缺失时回退 defaultVal。
 * - setter 用 replaceState 更新 URL，同时更新本地 state。
 */
export function useUrlNumberParam(key: string, defaultVal: number) {
  const [value, setValue] = useState<number>(() => {
    if (typeof window === "undefined") return defaultVal;
    const raw = new URL(window.location.href).searchParams.get(key);
    if (raw == null) return defaultVal;
    const n = Number(raw);
    return Number.isFinite(n) ? n : defaultVal;
  });

  const setValueAndUrl = useCallback(
    (next: number) => {
      setValue(next);
      writeUrlParam(key, next === defaultVal ? null : String(next));
    },
    [key, defaultVal],
  );

  return [value, setValueAndUrl] as const;
}

/**
 * 读取并写入逗号分隔的数字数组 URL 参数（如 ?pools=1,2,10）。
 */
export function useUrlNumberArrayParam(key: string, defaultVal: number[]) {
  const parse = useCallback(
    (raw: string | null): number[] => {
      if (!raw) return defaultVal;
      const parts = raw
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n));
      return parts.length > 0 ? parts : defaultVal;
    },
    [defaultVal],
  );

  const [value, setValue] = useState<number[]>(() => {
    if (typeof window === "undefined") return defaultVal;
    const raw = new URL(window.location.href).searchParams.get(key);
    return parse(raw);
  });

  // 监听浏览器前进/后退，保持 state 与 URL 同步
  const onPop = useCallback(() => {
    const raw =
      typeof window === "undefined"
        ? null
        : new URL(window.location.href).searchParams.get(key);
    setValue(parse(raw));
  }, [key, parse]);

  const mounted = useRef(false);
  useEffect(() => {
    if (mounted.current) return;
    mounted.current = true;
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [onPop]);

  const setValueAndUrl = useCallback(
    (next: number[]) => {
      setValue(next);
      const isEqual =
        next.length === defaultVal.length &&
        next.every((v, i) => v === defaultVal[i]);
      writeUrlParam(key, isEqual ? null : next.join(","));
    },
    [key, defaultVal],
  );

  return [value, setValueAndUrl] as const;
}
