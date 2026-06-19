"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { PlayerForm } from "@/components/import/PlayerForm";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { toast } from "sonner";
import { useUserStore } from "@/store/user-store";
import { useGachaStore } from "@/store/gacha-store";
import { useUserParams } from "@/hooks/useUserParams";
import { saveParams } from "@/lib/params";
import { fetchGachaData } from "@/lib/api";
import { saveRecordsIncremental, clearAllData } from "@/lib/db";
import { isTauri } from "@/lib/tauri";
import { ALL_POOL_TYPES, POOL_TYPE_MAP } from "@/lib/constants";
import type { UserParams } from "@/lib/types";

type Step = "form" | "progress";

/** 单个卡池的同步结果行 */
interface PoolResult {
  poolType: number;
  pool: string;
  status: "pending" | "syncing" | "done" | "error";
  newCount?: number;
  error?: string;
}

export default function ImportPage() {
  const router = useRouter();
  const { params: savedParams, hasParams, isLoading: paramsLoading } =
    useUserParams();
  const { setParams: setStoreParams, setSyncing, setLastSyncAt, isSyncing } =
    useUserStore();
  const { loadedUserId, clearAll: clearGachaStore } = useGachaStore();

  const [step, setStep] = useState<Step>("form");
  const [userParams, setUserParams] = useState<UserParams | null>(
    savedParams ?? null
  );
  const [results, setResults] = useState<PoolResult[]>([]);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [clearConfirm, setClearConfirm] = useState(false);

  // 初始化
  useEffect(() => {
    if (hasParams && savedParams) {
      setUserParams(savedParams);
    }
  }, [hasParams, savedParams]);

  const handleParamsSubmit = async (params: UserParams) => {
    await saveParams(params);
    setStoreParams(params);
    setUserParams(params);

    // 切换了不同的 playerId → 清空旧用户的缓存数据
    if (loadedUserId && loadedUserId !== params.playerId) {
      clearGachaStore();
    }
  };

  const handleSync = useCallback(
    async (params: UserParams) => {
      // 同步前先持久化参数
      await saveParams(params);
      setStoreParams(params);
      setUserParams(params);
      if (loadedUserId && loadedUserId !== params.playerId) {
        clearGachaStore();
      }

      // 初始化所有池为 pending
      const init: PoolResult[] = ALL_POOL_TYPES.map((pt) => ({
        poolType: pt,
        pool: POOL_TYPE_MAP[pt]?.name ?? `卡池 ${pt}`,
        status: "pending",
      }));

      setResults(init);
      setSyncError(null);
      setStep("progress");
      setSyncing(true);

      // 逐池拉取，每完成一池即时更新 UI
      const finalResults: PoolResult[] = init.map((r) => ({ ...r }));
      let totalNew = 0;
      let failCount = 0;

      try {
        for (let i = 0; i < ALL_POOL_TYPES.length; i++) {
          const pt = ALL_POOL_TYPES[i];
          const poolName = POOL_TYPE_MAP[pt]?.name ?? `卡池 ${pt}`;

          // 标记当前池为 syncing
          setResults((prev) =>
            prev.map((r) =>
              r.poolType === pt ? { ...r, status: "syncing" } : r
            )
          );

          try {
            const respList = await fetchGachaData({
              ...params,
              poolTypes: [pt],
            });
            const resp = respList[0];

            if (resp?.error) {
              throw new Error(resp.error);
            }

            const newCount = await saveRecordsIncremental(
              params.playerId,
              resp.pool_type,
              resp.pool_name,
              resp.records
            );
            totalNew += newCount;

            const row: PoolResult = {
              poolType: pt,
              pool: poolName,
              status: "done",
              newCount,
            };
            finalResults[i] = row;
            setResults((prev) =>
              prev.map((r) => (r.poolType === pt ? row : r))
            );
          } catch (e) {
            const errMsg = String(e);
            console.error(`[import] sync failed for ${poolName}:`, errMsg);
            failCount++;

            const row: PoolResult = {
              poolType: pt,
              pool: poolName,
              status: "error",
              error: errMsg,
            };
            finalResults[i] = row;
            setResults((prev) =>
              prev.map((r) => (r.poolType === pt ? row : r))
            );
          }
        }

        setLastSyncAt(new Date().toISOString());
        // 同步完成后清空 gacha store，确保导航到概览/分析页时重新加载最新数据
        clearGachaStore();

        // 收尾汇总提示
        if (failCount === 0) {
          if (totalNew > 0) {
            toast.success("同步完成", {
              description: `新增 ${totalNew} 条抽卡记录`,
            });
          } else {
            toast.success("数据已是最新", {
              description: "没有新的抽卡记录",
            });
          }
        } else {
          toast.warning("同步完成（部分失败）", {
            description: `新增 ${totalNew} 条，${failCount} 个卡池拉取失败`,
          });
        }
      } catch (e) {
        const msg = String(e);
        console.error("Sync failed:", msg);
        setSyncError(msg);
        toast.error("同步失败", { description: msg });
      } finally {
        setSyncing(false);
      }
    },
    [loadedUserId, setSyncing, setLastSyncAt, clearGachaStore, setStoreParams]
  );

  const handleClearData = useCallback(async () => {
    if (!clearConfirm) {
      setClearConfirm(true);
      // 5 秒后自动取消确认状态
      setTimeout(() => setClearConfirm(false), 5000);
      return;
    }

    if (!userParams) return;

    try {
      await clearAllData(userParams.playerId);
      clearGachaStore();
      setClearConfirm(false);
      toast.success("已清空所有抽卡数据");
    } catch (e) {
      console.error("Failed to clear data:", e);
      toast.error("清空数据失败", { description: String(e) });
    }
  }, [clearConfirm, userParams, clearGachaStore]);

  // 切换步骤时取消确认状态
  useEffect(() => {
    setClearConfirm(false);
  }, [step]);

  if (paramsLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-muted-foreground">加载中…</p>
      </div>
    );
  }

  const doneCount = results.filter(
    (r) => r.status === "done" || r.status === "error"
  ).length;
  const totalCount = results.length;
  const totalNew = results.reduce((s, r) => s + (r.newCount ?? 0), 0);
  const progressPct =
    totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

  return (
    <div className="mx-auto max-w-2xl space-y-6 p-6 pt-12">
      <div className="text-center">
        <h1 className="text-3xl font-bold tracking-tight text-balance">
          数据导入
        </h1>
        <p className="mt-2 text-muted-foreground">
          从官方 API 拉取你的抽卡记录
        </p>
      </div>

      {/* 浏览器模式提示 */}
      {!isTauri() && (
        <Alert>
          <AlertDescription>
            你正在浏览器中运行。API 数据拉取功能仅在 Tauri 桌面应用中可用。请使用{" "}
            <code className="rounded bg-muted px-1 py-0.5 text-sm">
              npm run tauri dev
            </code>{" "}
            启动完整应用。当前可预览 UI 和填写参数（参数将保存到浏览器
            localStorage）。
          </AlertDescription>
        </Alert>
      )}

      {/* 步骤 1: 参数配置 */}
      {step === "form" && (
        <>
          <PlayerForm
            initialParams={userParams}
            onSubmit={handleParamsSubmit}
            onSync={handleSync}
            disabled={isSyncing}
          />

          {/* 清空数据 */}
          {userParams && (
            <div className="border-t pt-4">
              <Button
                variant={clearConfirm ? "destructive" : "outline"}
                size="sm"
                className="w-full"
                onClick={handleClearData}
                disabled={isSyncing}
              >
                {clearConfirm
                  ? "确认清空？所有抽卡数据将永久删除（再次点击确认）"
                  : "清空所有数据"}
              </Button>
              {clearConfirm && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full mt-1"
                  onClick={() => setClearConfirm(false)}
                >
                  取消
                </Button>
              )}
            </div>
          )}
        </>
      )}

      {/* 步骤 2: 同步进度 */}
      {step === "progress" && (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                {isSyncing && (
                  <Loader2
                    className="h-5 w-5 animate-spin"
                    aria-hidden="true"
                  />
                )}
                {isSyncing
                  ? "正在同步…"
                  : syncError
                    ? "同步失败"
                    : "同步完成"}
              </CardTitle>
              <CardDescription>
                {isSyncing
                  ? `正在逐个拉取卡池数据…（${doneCount}/${totalCount}）`
                  : syncError
                    ? `错误信息：${syncError}`
                    : totalNew > 0
                      ? `新增 ${totalNew} 条抽卡记录`
                      : "数据已是最新，没有新记录"}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* 进度条 */}
              <div className="space-y-1.5">
                <div
                  className="h-2 w-full overflow-hidden rounded-full bg-muted"
                  role="progressbar"
                  aria-valuenow={progressPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="h-full rounded-full bg-primary transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>
                    {doneCount} / {totalCount} 个卡池
                  </span>
                  <span>{progressPct}%</span>
                </div>
              </div>

              {/* 逐池结果 */}
              <div className="space-y-2">
                {results.map((r) => (
                  <div
                    key={r.poolType}
                    className="flex items-center justify-between rounded-md border px-3 py-2"
                  >
                    <div className="flex flex-1 min-w-0 items-center gap-2">
                      {r.status === "syncing" && (
                        <Loader2
                          className="h-4 w-4 shrink-0 animate-spin text-muted-foreground"
                          aria-hidden="true"
                        />
                      )}
                      <div className="flex flex-col flex-1 min-w-0">
                        <span
                          className={
                            r.status === "pending"
                              ? "text-sm text-muted-foreground/60"
                              : "text-sm"
                          }
                        >
                          {r.pool}
                        </span>
                        {r.error && (
                          <span className="text-xs text-destructive truncate mt-0.5">
                            {r.error}
                          </span>
                        )}
                      </div>
                    </div>
                    {r.status === "pending" ? (
                      <Badge variant="outline" className="text-muted-foreground">
                        等待中
                      </Badge>
                    ) : r.status === "syncing" ? (
                      <Badge variant="secondary" className="animate-pulse">
                        拉取中
                      </Badge>
                    ) : r.status === "error" ? (
                      <Badge variant="destructive">失败</Badge>
                    ) : (r.newCount ?? 0) > 0 ? (
                      <Badge>+{r.newCount}</Badge>
                    ) : (
                      <Badge variant="secondary">无新数据</Badge>
                    )}
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          {!isSyncing && (
            <div className="flex gap-3">
              <Button className="flex-1" onClick={() => router.push("/")}>
                查看概览
              </Button>
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => setStep("form")}
              >
                再次同步
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
