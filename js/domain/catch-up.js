import { freezeDeep } from "../core/result.js";
import { getRouteNodeType } from "./route-map.js";

/**
 * 동네 인심 — 힘든 하루를 보낸 다음 날의 도움(따라잡기 규칙).
 *
 * 어제 기다리다 지쳐 떠난 손님(주문 시간 초과)이 있으면, 오늘이 조용한 날(지도 칸 위험 0: 평범한 영업,
 * 장날, 정비하는 날, 보물 상자)일 때 동네 사람들이 도와준다.
 *   - 떠난 손님 1명마다 오늘 손님 인내심 +6초(최대 +24초). 줄이 길다는 소문을 듣고 각오하고 온다.
 *   - 2명 이상 떠났으면 단골이 응원하러 와서 오늘 첫 8접시 값이 +30%.
 * 축제·평론가·연회처럼 북새통인 날(위험 1 이상)에는 도움이 없다. 그래서 손이 느린 사람에게는
 * 안전한 길이 회복하는 길이 되고(돈을 덜 버는 대신 안전), 손이 빠른 사람은 여전히 대담한 길이 낫다.
 *
 * 시뮬레이션의 처음 하는 사람(casual)은 하루 3~5명을 놓쳐 조용한 날마다 받고, 익숙한 사람(steady)은
 * 가끔, 잘하는 사람(expert)은 거의 받지 않는다. 그래서 도전 단계를 조여도 처음 하는 사람이 같이 무너지지 않는다.
 * 값 도움은 첫 8접시에만 붙는다(8접시 × 30%). 손님 둘을 일부러 놓치면 판매 둘과 평판을 잃고,
 * 다음 날도 조용한 칸을 골라야 해서 얻는 게 거의 없다.
 *
 * 따로 저장하지 않는다. 어제 떠난 손님 수는 평판 기록(campaign.reputationHistory)의
 * `timeout:` 원인으로 다시 센다(주문 시간 초과는 그 원인 하나로만 기록된다, orders.js).
 * 영업이 끝나 정리된 주문(TECHNICAL_CANCELLED)은 세지 않는다. 오늘 칸은 extensions.roguelite.routePicks에서
 * 읽고, 지도 기록이 없는 예전 저장은 조용한 날로 본다.
 */

export const CATCH_UP_RULES = freezeDeep({
  patiencePerWalkoutMs: 6_000,
  maxPatienceBonusMs: 24_000,
  priceHelpWalkoutThreshold: 2,
  priceHelpBp: 3_000,
  priceHelpPlateLimit: 8,
  // 도움은 지도 칸 위험이 이 값 이하인 날에만 온다.
  calmMaxRouteRisk: 0,
});

const TIMEOUT_CAUSE_PREFIX = "timeout:";

/** 그날 기다리다 떠난 손님 수(주문 시간 초과). */
export function countWalkoutsOnDay(campaign, day) {
  const history = Array.isArray(campaign?.reputationHistory) ? campaign.reputationHistory : [];
  let count = 0;
  for (const entry of history) {
    if (entry?.day === day && typeof entry.causeId === "string" && entry.causeId.startsWith(TIMEOUT_CAUSE_PREFIX)) count += 1;
  }
  return count;
}

/** 칸 종류가 조용한 날인가(위험 0). 모르는 칸·고르지 않은 날은 조용한 날로 본다. */
export function isCalmRouteType(type) {
  const risk = getRouteNodeType(type)?.risk ?? 0;
  return risk <= CATCH_UP_RULES.calmMaxRouteRisk;
}

/**
 * 떠난 손님 수 + 오늘이 조용한 날인가 → 오늘 도움. 시뮬레이션도 이 함수를 그대로 쓴다.
 * waiting은 "도움이 있었을 텐데 오늘은 북새통이라 없다"(화면 안내용).
 */
export function catchUpForWalkouts(walkoutsYesterday, { calmDay = true } = {}) {
  const walkouts = Number.isSafeInteger(walkoutsYesterday) && walkoutsYesterday > 0 ? walkoutsYesterday : 0;
  const patienceBonusMs = calmDay ? Math.min(CATCH_UP_RULES.maxPatienceBonusMs, walkouts * CATCH_UP_RULES.patiencePerWalkoutMs) : 0;
  const priceBonusBp = calmDay && walkouts >= CATCH_UP_RULES.priceHelpWalkoutThreshold ? CATCH_UP_RULES.priceHelpBp : 0;
  return Object.freeze({
    walkoutsYesterday: walkouts,
    calmDay: Boolean(calmDay),
    active: patienceBonusMs > 0 || priceBonusBp > 0,
    waiting: walkouts > 0 && !calmDay,
    patienceBonusMs,
    priceBonusBp,
    plateLimit: CATCH_UP_RULES.priceHelpPlateLimit,
  });
}

/** 오늘(campaign.day) 받는 도움. 1일차는 어제가 없어 도움이 없다. */
export function catchUpForCampaign(campaign, extensions = undefined) {
  const day = campaign?.day;
  if (!Number.isSafeInteger(day) || day <= 1) return catchUpForWalkouts(0);
  const picks = extensions?.roguelite?.routePicks;
  const todayPick = Array.isArray(picks) ? picks.find((entry) => entry?.day === day) : null;
  return catchUpForWalkouts(countWalkoutsOnDay(campaign, day - 1), { calmDay: isCalmRouteType(todayPick?.type) });
}

/** 오늘 saleIndexToday번째(0부터) 접시에 붙는 동네 인심 값(만분율). */
export function catchUpSalePriceBonusBp(catchUp, saleIndexToday) {
  if (!catchUp || catchUp.priceBonusBp === 0) return 0;
  return Number.isSafeInteger(saleIndexToday) && saleIndexToday >= 0 && saleIndexToday < catchUp.plateLimit
    ? catchUp.priceBonusBp
    : 0;
}
