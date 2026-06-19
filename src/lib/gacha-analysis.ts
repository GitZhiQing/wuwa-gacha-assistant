import type {
  GachaRecordRow,
  FiveStarEntry,
  OverviewStats,
  PoolAnalysis,
} from "./types";
import { STANDARD_CHAR_SET, POOL_TYPE_MAP } from "./constants";

// ============================================================
// 卡池分析
// ============================================================

/**
 * 分析单个卡池：计算保底、歪卡、统计
 * @param records 按 sort_order ASC 排序的记录
 * @param poolType 卡池类型
 */
export function analyzePool(
  records: GachaRecordRow[],
  poolType: number
): PoolAnalysis {
  const info = POOL_TYPE_MAP[poolType];
  const poolName = info?.name ?? `卡池类型 ${poolType}`;
  const hasWarp = info?.hasWarp ?? false;

  const fiveStarEntries = calculatePity(records, hasWarp);
  const totalFiveStars = fiveStarEntries.length;
  const lostCount = fiveStarEntries.filter((e) => e.isLost50_50).length;
  // 小保底尝试次数 = 出金时不在大保底状态的五星数。
  // 每个这样的五星都触发一次 50/50 判定；大保底出金（wasGuaranteed）是上一次歪的兑现，
  // 不应计入歪卡率的分母。歪卡率 = 歪掉的小保底数 / 小保底尝试次数。
  const fiftyFiftyAttempts = fiveStarEntries.filter((e) => !e.wasGuaranteed).length;

  // 平均出货抽数 = 相邻两次出金的平均间隔。
  // 首个五星的 pityCount 是从池子起点算的绝对抽数（无前序五星），不是真实出货间隔，
  // 会系统性抬高均值，因此聚合时排除它（仅累加 index >= 1 的五星）。
  const gapEntries = fiveStarEntries.slice(1);
  const avgPity =
    gapEntries.length > 0
      ? Math.round(
          (gapEntries.reduce((s, e) => s + e.pityCount, 0) /
            gapEntries.length) *
            10
        ) / 10
      : 0;

  // 当前保底状态
  const { count: currentPity, guarantee: currentGuarantee } =
    getCurrentPity(records, hasWarp);

  return {
    poolName,
    poolType,
    totalPulls: records.length,
    fiveStarEntries,
    totalFiveStars,
    lostCount,
    fiftyFiftyAttempts,
    avgPity,
    currentPity,
    currentGuarantee,
  };
}

/**
 * 计算保底和歪卡
 *
 * 遍历所有记录（从旧到新），每当遇到五星时记录：
 * - pityCount: 距上次五星的抽数
 * - isLost50_50: 是否歪卡（仅 hasWarp 池）
 * - wasGuaranteed: 是否在大保底
 */
function calculatePity(
  records: GachaRecordRow[],
  hasWarp: boolean
): FiveStarEntry[] {
  const entries: FiveStarEntry[] = [];
  let pityCounter = 0;
  let guarantee = false; // 是否在大保底状态

  for (const r of records) {
    pityCounter++;

    if (r.quality === 5 && r.res_type === "角色") {
      // 判定基准为「常驻」封闭集合：不在常驻名单内即为限定。
      // 这样新增限定角色无需手动维护名单即可正确识别。
      let isLimited = !STANDARD_CHAR_SET.has(r.name);
      let isLost50_50 = false;
      let wasGuaranteed = false;

      // 角色活动唤取(1) 和 联动角色(10) 均适用 50/50 机制
      if (hasWarp && (r.pool_type === 1 || r.pool_type === 10)) {
        if (guarantee) {
          // 大保底状态：必出限定
          wasGuaranteed = true;
          guarantee = false;
        } else {
          // 小保底状态
          if (isLimited) {
            // 没歪
            guarantee = false;
          } else {
            // 歪了（常驻角色）
            isLost50_50 = true;
            wasGuaranteed = false;
            guarantee = true;
          }
        }
      }

      entries.push({
        name: r.name,
        resourceType: "角色",
        pityCount: pityCounter,
        isLimited,
        isLost50_50,
        wasGuaranteed,
        sortOrder: r.sort_order,
        time: r.pull_time,
      });

      pityCounter = 0;
    }

    // 武器池五星（不需要歪卡分析，记录即可）
    if (r.quality === 5 && r.res_type === "武器") {
      entries.push({
        name: r.name,
        resourceType: "武器",
        pityCount: pityCounter,
        isLimited: true, // 限定武器池 100% UP
        isLost50_50: false,
        wasGuaranteed: false,
        sortOrder: r.sort_order,
        time: r.pull_time,
      });
      pityCounter = 0;
    }
  }

  return entries;
}

// ============================================================
// 当前保底状态
// ============================================================

/**
 * 计算当前保底状态
 * @returns 已垫抽数 + 是否大保底
 */
function getCurrentPity(
  records: GachaRecordRow[],
  hasWarp: boolean
): { count: number; guarantee: boolean } {
  let pityCounter = 0;
  let guarantee = false;

  for (const r of records) {
    pityCounter++;

    if (r.quality === 5 && r.res_type === "角色") {
      if (hasWarp) {
        if (guarantee) {
          guarantee = false;
        } else if (STANDARD_CHAR_SET.has(r.name)) {
          guarantee = true;
        } else {
          guarantee = false;
        }
      }
      pityCounter = 0;
    }

    if (r.quality === 5 && r.res_type === "武器") {
      pityCounter = 0;
    }
  }

  return { count: pityCounter, guarantee };
}

// ============================================================
// 概览统计
// ============================================================

/**
 * 计算全局概览统计
 */
export function calculateOverview(
  analyses: Map<number, PoolAnalysis>,
  allRecords: Map<number, GachaRecordRow[]>
): OverviewStats {
  let totalPulls = 0;
  let totalFiveStars = 0;
  // 相邻出金间隔聚合：排除每个池的首个五星（其 pityCount 是从池子起点算的绝对抽数）
  let gapSum = 0;
  let gapCount = 0;
  const ownedLimitedChars = new Set<string>();
  const ownedLimitedWeapons = new Set<string>();
  const ownedStandardChars = new Set<string>();
  const ownedStandardWeapons = new Set<string>();

  for (const [poolType, records] of allRecords) {
    totalPulls += records.length;

    const analysis = analyses.get(poolType);
    if (!analysis) continue;

    const info = POOL_TYPE_MAP[poolType];
    if (!info) continue;

    analysis.fiveStarEntries.forEach((entry, i) => {
      totalFiveStars++;
      // 首个五星不含真实间隔，排除
      if (i > 0) {
        gapSum += entry.pityCount;
        gapCount++;
      }

      if (entry.resourceType === "角色") {
        if (entry.isLimited) {
          ownedLimitedChars.add(entry.name);
        } else {
          ownedStandardChars.add(entry.name);
        }
      } else {
        // 武器
        if (info.isLimited) {
          ownedLimitedWeapons.add(entry.name);
        } else {
          ownedStandardWeapons.add(entry.name);
        }
      }
    });
  }

  return {
    totalPulls,
    totalFiveStars,
    avgPity:
      gapCount > 0 ? Math.round((gapSum / gapCount) * 10) / 10 : 0,
    ownedLimitedChars: [...ownedLimitedChars],
    ownedLimitedWeapons: [...ownedLimitedWeapons],
    ownedStandardChars: [...ownedStandardChars],
    ownedStandardWeapons: [...ownedStandardWeapons],
  };
}

// ============================================================
// 批量分析（一次性处理所有卡池）
// ============================================================

/**
 * 对所有卡池运行分析
 */
export function runFullAnalysis(
  allRecords: Map<number, GachaRecordRow[]>
): {
  poolAnalyses: Map<number, PoolAnalysis>;
  overview: OverviewStats;
} {
  const poolAnalyses = new Map<number, PoolAnalysis>();

  for (const [poolType, records] of allRecords) {
    poolAnalyses.set(poolType, analyzePool(records, poolType));
  }

  const overview = calculateOverview(poolAnalyses, allRecords);

  return { poolAnalyses, overview };
}
