import { cloneValue, freezeDeep, validationFailure, validationSuccess } from "../core/result.js";
import { defineAtomicTransaction, isStableIdentifier } from "../core/transaction.js";
import { applyReputationCauseToDraft } from "./reputation.js";
import {
  findRouteNode,
  getRouteNodeType,
  reachableRouteNodes,
  routeFor,
  routeNodeForDay,
  takenRoutePath,
  validateRoutePicks,
} from "./route-map.js";

/**
 * 로그라이트 층 — 판마다 다른 시드, 하루 한 번 고르는 갈림길 사건, 판을 넘어 남는 명성과 해금,
 * 판이 끝났을 때의 점수. 설계는 docs/roguelite-plan.md.
 *
 * 판 안의 상태는 extensions.roguelite 하나에만 둔다(저장 slice와 형식은 그대로).
 *   { version, seed, perkId, relicPool, startRelicIds, incidents: [{ day, incidentId, optionId }],
 *     routePicks: [{ day, nodeId, type }] }
 * 이 기록이 없는 예전 저장은 유물 풀·특전이 비어 있는 판으로 본다. routePicks가 없으면 빈 기록이다
 * (지도 자체는 campaignId에서 다시 만들므로 예전 저장도 불러오면 지도가 생긴다. route-map.js).
 *
 * 제시(오늘 어떤 사건이 오는지)는 campaignId와 날짜에서 해시로 다시 계산한다. 게임 RNG stream은
 * 건드리지 않으므로 기존 결정론 검사와 리플레이에 영향이 없다. Math.random은 쓰지 않는다.
 *
 * 판을 넘어 남는 기록(명성)은 도전 단계 기록처럼 저장 슬롯과 따로 localStorage에 둔다.
 */

export const ROGUELITE_NAMESPACE = "roguelite";
export const ROGUELITE_VERSION = 1;
export const LEGACY_FIXED_SEED = 0x4e484e01;
/** 보물 상자 날: 3택1이 유물로 바뀌고, 갈림길 사건은 쉰다. */
export const TREASURE_DAYS = Object.freeze([4, 8, 12]);
export const FIRST_INCIDENT_DAY = 2;
export const LAST_INCIDENT_DAY = 14;

export const ROGUELITE_COMMAND = Object.freeze({
  PICK_INCIDENT: "roguelite.incident.pick",
  PICK_ROUTE: "roguelite.route.pick",
});
export const INCIDENT_PICK_READ_SET = Object.freeze(["campaign", "progression", "extensions"]);
export const INCIDENT_PICK_WRITE_SET = Object.freeze(["campaign", "progression", "extensions"]);
export const ROUTE_PICK_READ_SET = INCIDENT_PICK_READ_SET;
export const ROUTE_PICK_WRITE_SET = INCIDENT_PICK_WRITE_SET;

/** 카드·유물·사건이 모두 같은 이름의 효과 필드를 쓴다. 합계는 run-upgrades.js가 낸다. */
export const RUN_EFFECT_FIELDS = Object.freeze([
  "guestCountBonus",
  "patienceBonusMs",
  "timingWindowBonusMs",
  "varietyLimitBonus",
  "perfectCookReputationBonus",
  "salePriceBonusBp",
  "dishQualityBonus",
  "perfectCookPriceBonusBp",
  "repeatSalePriceBonusBp",
  "saleReputationBonus",
  "marketPriceBonusBp",
]);

// --- 해시 -------------------------------------------------------------------
/** FNV-1a 32bit. 카드 제시와 같은 함수(run-upgrades.js)라 같은 입력이면 같은 값이 나온다. */
export function hash32(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** 해시 시드로 배열 복사본을 섞는다(Fisher-Yates + LCG). */
export function seededShuffle(values, seedText) {
  const out = [...values];
  let seed = hash32(seedText);
  for (let index = out.length - 1; index > 0; index -= 1) {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    const swapIndex = seed % (index + 1);
    [out[index], out[swapIndex]] = [out[swapIndex], out[index]];
  }
  return out;
}

// --- 런 시드 ----------------------------------------------------------------
/** ?seed= 값(16진 8자리 이하)을 uint32로. 잘못된 값이면 null. */
export function parseSeedParam(value) {
  if (typeof value !== "string" || !/^[0-9a-fA-F]{1,8}$/.test(value.trim())) return null;
  return Number.parseInt(value.trim(), 16) >>> 0;
}

export function formatSeed(seed) {
  return Number.isInteger(seed) ? (seed >>> 0).toString(16).toUpperCase().padStart(8, "0") : "-";
}

/**
 * 새 판의 시드. 슬롯의 첫 판과 QA 경로는 예전 고정 시드를 쓴다(다듬어진 첫 판, 기존 QA 유지).
 * 그다음 판부터는 슬롯과 판 번호로 정한다. ?seed=로 직접 고르면 그 값을 쓴다.
 */
export function deriveRunSeed({ slot = 1, runCounter = 0, override = null, qa = false } = {}) {
  if (Number.isInteger(override) && override >= 0 && override <= 0xffff_ffff) return override >>> 0;
  if (qa || !Number.isInteger(runCounter) || runCounter <= 0) return LEGACY_FIXED_SEED;
  return hash32(`dungeon-restaurant:run:${slot}:${runCounter}`);
}

// --- 갈림길 사건 ------------------------------------------------------------
/**
 * 하루 하나, 둘(또는 셋) 중 하나를 고른다. effects는 오늘 하루만, lastingEffects는 판 끝까지, reputationDelta는 고르는 즉시.
 * 숫자는 tools/balance-sim으로 맞췄다: 어느 쪽도 늘 정답이 아니게(기대 현금 차 ±150G 안).
 */
export const INCIDENT_CATALOG = freezeDeep([
  {
    incidentId: "incident.wandering_merchant",
    displayName: "떠돌이 상인",
    description: "낯선 상인이 이국 향신료를 외상으로 주겠다고 합니다.",
    options: [
      { optionId: "credit", label: "외상으로 산다", description: "평판 -2, 오늘 요리 품질 +12", reputationDelta: -2, effects: { dishQualityBonus: 12 } },
      { optionId: "decline", label: "돌려보낸다", description: "변화 없음", reputationDelta: 0, effects: {} },
    ],
  },
  {
    incidentId: "incident.alley_festival",
    displayName: "골목 축제",
    description: "골목에 축제가 열려 사람이 몰립니다.",
    options: [
      { optionId: "stall", label: "노점까지 연다", description: "손님 +3, 인내심 -5초", reputationDelta: 0, effects: { guestCountBonus: 3, patienceBonusMs: -5_000 } },
      { optionId: "shop", label: "가게만 지킨다", description: "변화 없음", reputationDelta: 0, effects: {} },
    ],
  },
  {
    incidentId: "incident.monster_raid",
    displayName: "몬스터 습격 소문",
    description: "던전 입구에서 몬스터가 올라온다는 소문이 돕니다.",
    options: [
      { optionId: "close_early", label: "문을 일찍 닫는다", description: "손님 -3", reputationDelta: 0, effects: { guestCountBonus: -3 } },
      { optionId: "mercenaries", label: "용병을 부른다", description: "평판 -3, 내일 손님 +1 (용병들이 동료를 데려와요)", reputationDelta: -3, effects: {},
        nextDayEffects: { guestCountBonus: 1 } },
    ],
  },
  {
    incidentId: "incident.health_inspector",
    displayName: "위생 감독관",
    description: "길드 위생 감독관이 불시에 찾아왔습니다.",
    options: [
      { optionId: "open_kitchen", label: "주방을 보여 준다", description: "판매마다 평판 +1, 인내심 -5초", reputationDelta: 0, effects: { saleReputationBonus: 1, patienceBonusMs: -5_000 } },
      { optionId: "back_door", label: "뒷문으로 돌려보낸다", description: "평판 -2", reputationDelta: -2, effects: {} },
    ],
  },
  {
    incidentId: "incident.ingredient_shortage",
    displayName: "재료 품귀",
    description: "보급로가 막혀 좋은 재료가 귀합니다.",
    options: [
      { optionId: "short_menu", label: "메뉴를 줄인다", description: "같은 요리 제값 한도 +1, 손님 -1", reputationDelta: 0, effects: { varietyLimitBonus: 1, guestCountBonus: -1 } },
      { optionId: "make_do", label: "있는 재료로 낸다", description: "오늘 요리 품질 -15", reputationDelta: 0, effects: { dishQualityBonus: -15 } },
    ],
  },
  {
    incidentId: "incident.wandering_bard",
    displayName: "음유시인",
    description: "음유시인이 하룻밤 무대를 빌려 달라고 합니다.",
    options: [
      { optionId: "stage", label: "무대를 내준다", description: "손님 +2, 평판 -1 (시끄럽다는 불평)", reputationDelta: -1, effects: { guestCountBonus: 2 } },
      { optionId: "decline", label: "조용히 돌려보낸다", description: "변화 없음", reputationDelta: 0, effects: {} },
    ],
  },
  {
    incidentId: "incident.guild_gourmet",
    displayName: "길드 미식가",
    description: "이름난 미식가가 오늘 저녁 들른다는 전갈이 왔습니다.",
    options: [
      { optionId: "tasting", label: "특선 코스를 낸다", description: "완벽 조리 요리 값 +12%, 손님 -1, 내일 판매가 +2% (미식가의 평이 돌아요)", reputationDelta: 0,
        effects: { perfectCookPriceBonusBp: 1_200, guestCountBonus: -1 }, nextDayEffects: { salePriceBonusBp: 200 } },
      { optionId: "usual", label: "평소대로 대접한다", description: "평판 +1", reputationDelta: 1, effects: {} },
    ],
  },
  {
    incidentId: "incident.heavy_rain",
    displayName: "장대비",
    description: "아침부터 장대비가 쏟아집니다.",
    options: [
      { optionId: "awning", label: "처마를 넓힌다", description: "손님 -2, 인내심 +4초", reputationDelta: 0, effects: { guestCountBonus: -2, patienceBonusMs: 4_000 } },
      { optionId: "open_anyway", label: "그냥 연다", description: "손님 -1, 인내심 -3초, 내일 손님 +1 (비 오는 날도 연 가게라고 소문나요)", reputationDelta: 0,
        effects: { guestCountBonus: -1, patienceBonusMs: -3_000 }, nextDayEffects: { guestCountBonus: 1 } },
    ],
  },
  {
    incidentId: "incident.apprentice_cook",
    displayName: "견습 요리사",
    description: "견습 요리사가 하루만 일을 배우게 해 달라고 합니다.",
    options: [
      { optionId: "hire", label: "하루 맡긴다", description: "타이밍 구간 +0.1초, 판매가 -3%, 내일 타이밍 구간 +0.05초 (한 번 더 와서 거들어요)", reputationDelta: 0,
        effects: { timingWindowBonusMs: 100, salePriceBonusBp: -300 }, nextDayEffects: { timingWindowBonusMs: 50 } },
      { optionId: "decline", label: "사양한다", description: "변화 없음", reputationDelta: 0, effects: {} },
    ],
  },
  {
    incidentId: "incident.rival_opening",
    displayName: "경쟁 식당 개업",
    description: "길 건너에 새 식당이 문을 열었습니다.",
    options: [
      { optionId: "discount", label: "가격을 깎는다", description: "판매가 -6%, 손님 +1, 내일 손님 +1·판매가 -3% (깎은 값이 남아요)", reputationDelta: 0,
        effects: { salePriceBonusBp: -600, guestCountBonus: 1 }, nextDayEffects: { guestCountBonus: 1, salePriceBonusBp: -300 } },
      { optionId: "hold", label: "손님을 믿고 버틴다", description: "손님 -2, 내일 손님 +1 (떠났던 손님이 돌아와요)", reputationDelta: 0,
        effects: { guestCountBonus: -2 }, nextDayEffects: { guestCountBonus: 1 } },
    ],
  },
  // --- 사건 2차(2026-12-12). lastingEffects는 고른 날부터 판 끝까지 남는다(지금 대가를 치르고 앞으로 받는 거래).
  {
    incidentId: "incident.traveling_smith",
    displayName: "떠돌이 대장장이",
    description: "대장장이가 하룻밤 묵는 값으로 칼을 벼려 주겠다고 합니다.",
    options: [
      { optionId: "sharpen", label: "칼을 맡긴다", description: "평판 -2, 판 끝까지 타이밍 구간 +0.04초 (밤새 망치 소리)",
        reputationDelta: -2, effects: {}, lastingEffects: { timingWindowBonusMs: 40 } },
      { optionId: "room", label: "방값만 받는다", description: "오늘 판매가 +3%", reputationDelta: 0, effects: { salePriceBonusBp: 300 } },
    ],
  },
  {
    incidentId: "incident.lost_apprentice",
    displayName: "길 잃은 견습 모험가",
    description: "배고픈 견습 모험가가 던전에서 길을 잃고 찾아왔습니다.",
    options: [
      { optionId: "feed", label: "밥을 먹여 보낸다", description: "평판 +2, 오늘 판매가 -5%", reputationDelta: 2, effects: { salePriceBonusBp: -500 } },
      { optionId: "escort", label: "길드까지 데려다준다", description: "평판 +1, 오늘 손님 -2, 내일 손님 +1 (길드 동료들이 고맙다고 와요)", reputationDelta: 1,
        effects: { guestCountBonus: -2 }, nextDayEffects: { guestCountBonus: 1 } },
      { optionId: "ignore", label: "모른 척한다", description: "평판 -1", reputationDelta: -1, effects: {} },
    ],
  },
  {
    incidentId: "incident.cellar_flood",
    displayName: "지하 창고 침수",
    description: "밤새 지하수가 차올라 창고 바닥이 잠겼습니다.",
    options: [
      { optionId: "bail", label: "물을 퍼낸다", description: "오늘 인내심 -5초 (일손이 모자람)", reputationDelta: 0, effects: { patienceBonusMs: -5_000 } },
      { optionId: "salvage", label: "젖은 재료도 쓴다", description: "오늘 요리 품질 -8, 내일도 -6 (젖은 재료가 남아요)", reputationDelta: 0,
        effects: { dishQualityBonus: -8 }, nextDayEffects: { dishQualityBonus: -6 } },
      { optionId: "close", label: "반나절 문을 닫는다", description: "오늘 손님 -3, 인내심 +3초", reputationDelta: 0,
        effects: { guestCountBonus: -3, patienceBonusMs: 3_000 } },
    ],
  },
  {
    incidentId: "incident.noble_banquet",
    displayName: "귀족의 연회 주문",
    description: "귀족 집사가 오늘 저녁 연회 요리를 통째로 맡기려 합니다.",
    options: [
      { optionId: "accept", label: "연회를 맡는다", description: "오늘 손님 -3, 판매가 +12%", reputationDelta: 0,
        effects: { guestCountBonus: -3, salePriceBonusBp: 1_200 } },
      { optionId: "regulars", label: "단골을 챙긴다", description: "평판 +1", reputationDelta: 1, effects: {} },
    ],
  },
  {
    incidentId: "incident.spice_caravan",
    displayName: "향신료 대상단",
    description: "먼 사막의 대상단이 마을 앞에 짐을 풀었습니다.",
    options: [
      { optionId: "trade", label: "오늘 장을 크게 본다", description: "오늘 시장값 -15%, 손님 -1 (흥정하느라 바쁨)", reputationDelta: 0,
        effects: { marketPriceBonusBp: -1_500, guestCountBonus: -1 } },
      { optionId: "crate", label: "향신료 한 상자를 외상으로", description: "평판 -2, 판 끝까지 요리 품질 +3",
        reputationDelta: -2, effects: {}, lastingEffects: { dishQualityBonus: 3 } },
      { optionId: "pass", label: "구경만 한다", description: "변화 없음", reputationDelta: 0, effects: {} },
    ],
  },
  {
    incidentId: "incident.guild_tax",
    displayName: "길드 세금 징수원",
    description: "길드 징수원이 밀린 장사 허가세를 걷으러 왔습니다.",
    options: [
      { optionId: "pay", label: "깎아 달라고 하고 낸다", description: "오늘 판매가 -5%", reputationDelta: 0, effects: { salePriceBonusBp: -500 } },
      { optionId: "stall", label: "다음 주에 낸다고 버틴다", description: "평판 -3", reputationDelta: -3, effects: {} },
    ],
  },
  {
    incidentId: "incident.fortune_teller",
    displayName: "골목 점쟁이",
    description: "점쟁이가 가게 앞에 자리를 펴도 되느냐고 묻습니다.",
    options: [
      { optionId: "welcome", label: "자리를 내준다", description: "평판 -2, 판 끝까지 판매가 +2% (수상하다는 소문)",
        reputationDelta: -2, effects: {}, lastingEffects: { salePriceBonusBp: 200 } },
      { optionId: "refuse", label: "정중히 거절한다", description: "변화 없음", reputationDelta: 0, effects: {} },
    ],
  },
  {
    incidentId: "incident.stray_kittens",
    displayName: "화로 옆 새끼고양이들",
    description: "화로 고양이가 밤새 새끼를 낳았습니다.",
    options: [
      { optionId: "keep", label: "가게에서 키운다", description: "오늘 요리 품질 -6 (털), 판 끝까지 인내심 +1.5초",
        reputationDelta: 0, effects: { dishQualityBonus: -6 }, lastingEffects: { patienceBonusMs: 1_500 } },
      { optionId: "rehome", label: "이웃에게 입양 보낸다", description: "평판 +1", reputationDelta: 1, effects: {} },
    ],
  },
  {
    incidentId: "incident.ghost_patron",
    displayName: "유령 손님",
    description: "구석 자리에 반투명한 손님이 앉아 있습니다. 아무도 앉으려 하지 않네요.",
    options: [
      { optionId: "seat", label: "자리를 내어 준다", description: "오늘 손님 -2, 인내심 +5초 (조용해진 홀)", reputationDelta: 0,
        effects: { guestCountBonus: -2, patienceBonusMs: 5_000 } },
      { optionId: "exorcist", label: "퇴마사를 부른다", description: "오늘 판매가 -4%", reputationDelta: 0, effects: { salePriceBonusBp: -400 } },
      { optionId: "rumor", label: "유령 식당으로 소문낸다", description: "평판 -2, 오늘 손님 +2, 내일 손님 +1·인내심 -3초 (구경꾼이 또 와요)", reputationDelta: -2,
        effects: { guestCountBonus: 2 }, nextDayEffects: { guestCountBonus: 1, patienceBonusMs: -3_000 } },
    ],
  },
  {
    incidentId: "incident.cooking_contest",
    displayName: "광장 요리 대회",
    description: "광장에서 요리 대회가 열립니다. 주방장 자리를 비워야 해요.",
    options: [
      { optionId: "enter", label: "출전한다", description: "오늘 손님 -2, 완벽 조리 평판 +1, 완벽 조리 값 +10%", reputationDelta: 0,
        effects: { guestCountBonus: -2, perfectCookReputationBonus: 1, perfectCookPriceBonusBp: 1_000 } },
      { optionId: "stay", label: "가게를 지킨다", description: "변화 없음", reputationDelta: 0, effects: {} },
    ],
  },
  // --- 사건 3차(2026-12-12). 셋 중 둘은 "지금 손해 보고 판 내내 받는" 거래이고, 몇몇은 유물·카드 조건(맛, 지도 위험)과 맞물린다.
  {
    incidentId: "incident.knight_order",
    displayName: "떠돌이 기사단",
    description: "기사단이 이 식당을 원정 집결지로 삼고 싶다고 합니다.",
    options: [
      { optionId: "muster", label: "집결지로 내준다", description: "판 끝까지 손님 +1, 판매가 -4% (기사단 할인을 해 줘야 해요)",
        reputationDelta: 0, effects: {}, lastingEffects: { guestCountBonus: 1, salePriceBonusBp: -400 } },
      { optionId: "one_night", label: "하룻밤만 재운다", description: "오늘 손님 +2, 인내심 -5초 (시끌벅적)", reputationDelta: 0,
        effects: { guestCountBonus: 2, patienceBonusMs: -5_000 } },
      { optionId: "refuse", label: "정중히 사양한다", description: "오늘 판매가 -3% (기사들이 문 앞에서 투덜거림)", reputationDelta: 0,
        effects: { salePriceBonusBp: -300 } },
    ],
  },
  {
    incidentId: "incident.old_recipe_book",
    displayName: "낡은 요리책",
    description: "창고 구석에서 전 주인의 요리책이 나왔습니다. 글씨가 반쯤 지워졌어요.",
    options: [
      { optionId: "study", label: "밤새 익힌다", description: "오늘 인내심 -6초 (졸려요), 판 끝까지 완벽 조리 값 +1.5%",
        reputationDelta: 0, effects: { patienceBonusMs: -6_000 }, lastingEffects: { perfectCookPriceBonusBp: 150 } },
      { optionId: "sell", label: "골동품상에 판다", description: "오늘 판매가 +3%", reputationDelta: 0, effects: { salePriceBonusBp: 300 } },
    ],
  },
  {
    incidentId: "incident.night_market",
    displayName: "야시장",
    description: "오늘 밤 광장에 야시장이 섭니다.",
    options: [
      { optionId: "stall", label: "노점을 낸다", description: "오늘 손님 +2, 인내심 -7초", reputationDelta: 0,
        effects: { guestCountBonus: 2, patienceBonusMs: -7_000 } },
      { optionId: "bargains", label: "재료를 싸게 사 온다", description: "오늘 시장값 -10%, 손님 -1, 내일 손님 +1 (야시장 손님이 다음 날 찾아와요)", reputationDelta: 0,
        effects: { marketPriceBonusBp: -1_000, guestCountBonus: -1 }, nextDayEffects: { guestCountBonus: 1 } },
      { optionId: "stay", label: "가게만 지킨다", description: "오늘 손님 -1 (다들 야시장에 감)", reputationDelta: 0, effects: { guestCountBonus: -1 } },
    ],
  },
  {
    incidentId: "incident.rival_challenge",
    displayName: "경쟁 요리사의 도전장",
    description: "길 건너 요리사가 오늘 손님 앞에서 솜씨를 겨루자고 합니다.",
    options: [
      { optionId: "accept", label: "도전을 받는다", description: "오늘 완벽 조리 값 +15%, 모든 판매가 -6% (실수하면 손해)",
        reputationDelta: 0, effects: { perfectCookPriceBonusBp: 1_500, salePriceBonusBp: -600 } },
      { optionId: "laugh", label: "웃어넘긴다", description: "평판 -1, 오늘 손님 -1 (겁쟁이라는 소문)", reputationDelta: -1, effects: { guestCountBonus: -1 } },
    ],
  },
  {
    incidentId: "incident.moneylender_offer",
    displayName: "고리대금업자의 제안",
    description: "빚 문서를 사들인 고리대금업자가 장부를 보여 주면 이자를 봐주겠다고 합니다.",
    options: [
      { optionId: "show_books", label: "장부를 보여 준다", description: "평판 -3, 오늘 손님 -3 (하루 종일 장부를 뒤짐), 판 끝까지 판매가 +2%",
        reputationDelta: -3, effects: { guestCountBonus: -3 }, lastingEffects: { salePriceBonusBp: 200 } },
      { optionId: "throw_out", label: "쫓아낸다", description: "오늘 인내심 -3초 (가게 앞 소란)", reputationDelta: 0,
        effects: { patienceBonusMs: -3_000 } },
    ],
  },
  {
    incidentId: "incident.neighbor_feast",
    displayName: "이웃 잔치",
    description: "옆집 혼례 잔치 음식을 맡아 줄 수 있느냐고 묻습니다.",
    options: [
      { optionId: "cater", label: "잔치 음식을 맡는다", description: "평판 +2, 오늘 손님 -3, 판 끝까지 인내심 +1초 (이웃들이 기억해요)",
        reputationDelta: 2, effects: { guestCountBonus: -3 }, lastingEffects: { patienceBonusMs: 1_000 } },
      { optionId: "open", label: "가게를 연다", description: "평판 -1, 오늘 손님 -1 (서운한 이웃들이 안 옴)", reputationDelta: -1,
        effects: { guestCountBonus: -1 } },
    ],
  },
  {
    incidentId: "incident.frost_morning",
    displayName: "서리 내린 아침",
    description: "밤사이 서리가 내려 문고리가 얼었습니다.",
    options: [
      { optionId: "warm_soup", label: "따뜻한 국을 돌린다", description: "오늘 인내심 +4초, 판매가 -3%", reputationDelta: 0,
        effects: { patienceBonusMs: 4_000, salePriceBonusBp: -300 } },
      { optionId: "save_fuel", label: "장작을 아낀다", description: "오늘 요리 품질 -8, 시장값 -5%", reputationDelta: 0,
        effects: { dishQualityBonus: -8, marketPriceBonusBp: -500 } },
    ],
  },
  {
    incidentId: "incident.dragon_sighting",
    displayName: "용 목격담",
    description: "산 너머로 용이 날아가는 걸 봤다는 사람이 몰려옵니다.",
    options: [
      { optionId: "gawkers", label: "구경꾼을 받는다", description: "오늘 손님 +2, 인내심 -7초", reputationDelta: 0,
        effects: { guestCountBonus: 2, patienceBonusMs: -7_000 } },
      { optionId: "bar_door", label: "문을 걸어 잠근다", description: "오늘 손님 -3, 인내심 +3초", reputationDelta: 0,
        effects: { guestCountBonus: -3, patienceBonusMs: 3_000 } },
      { optionId: "souvenirs", label: "가짜 비늘을 판다", description: "평판 -2, 오늘 손님 -1, 판매가 +5%", reputationDelta: -2,
        effects: { guestCountBonus: -1, salePriceBonusBp: 500 } },
    ],
  },
  {
    incidentId: "incident.cursed_cauldron",
    displayName: "저주받은 솥",
    description: "고물상에게 산 솥이 밤마다 혼자 끓어오릅니다. 요리는 끝없이 나오는데 맛이 묘해요.",
    options: [
      { optionId: "keep", label: "그냥 쓴다", description: "판 끝까지 같은 요리 제값 한도 +1, 요리 품질 -8",
        reputationDelta: 0, effects: {}, lastingEffects: { varietyLimitBonus: 1, dishQualityBonus: -8 } },
      { optionId: "cleanse", label: "신전에 맡긴다", description: "오늘 판매가 -4%", reputationDelta: 0, effects: { salePriceBonusBp: -400 } },
      { optionId: "melt", label: "녹여서 판다", description: "오늘 시장값 -8%, 요리 품질 -6 (헌 냄비로 버팀)", reputationDelta: 0,
        effects: { marketPriceBonusBp: -800, dishQualityBonus: -6 } },
    ],
  },
  {
    incidentId: "incident.mushroom_rain",
    displayName: "버섯 비",
    description: "따뜻한 비가 그치자 뒷골목에 동굴 버섯이 잔뜩 돋았습니다.",
    options: [
      { optionId: "forage", label: "버섯을 따러 간다", description: "오늘 손님 -2, 판 끝까지 시장값 -3%",
        reputationDelta: 0, effects: { guestCountBonus: -2 }, lastingEffects: { marketPriceBonusBp: -300 } },
      { optionId: "clear", label: "문 앞만 치운다", description: "오늘 손님 -1 (버섯이 길을 막아요)", reputationDelta: 0, effects: { guestCountBonus: -1 } },
    ],
  },
]);

const INCIDENT_BY_ID = new Map(INCIDENT_CATALOG.map((incident) => [incident.incidentId, incident]));

export function getIncident(incidentId) {
  return INCIDENT_BY_ID.get(incidentId) ?? null;
}

export function isIncidentDay(day) {
  return Number.isSafeInteger(day) && day >= FIRST_INCIDENT_DAY && day <= LAST_INCIDENT_DAY && !TREASURE_DAYS.includes(day);
}

/** 사건 날 목록(2~14일 중 보물 상자 날 제외). */
export const INCIDENT_DAYS = Object.freeze(
  Array.from({ length: LAST_INCIDENT_DAY - FIRST_INCIDENT_DAY + 1 }, (_unused, index) => index + FIRST_INCIDENT_DAY)
    .filter((day) => !TREASURE_DAYS.includes(day)),
);

/**
 * 이 날 사건 목록에서 차례가 오는 사건. 판마다 섞은 순서대로 한 번씩 나온다(사건 날 10일, 사건 20종 중 10종).
 * 실제로 사건이 일어나는 것은 그날 지도에서 "소문" 칸을 골랐을 때뿐이다(incidentOfferedToday).
 */
export function offerIncident({ campaignId, day }) {
  if (!isIncidentDay(day) || typeof campaignId !== "string") return null;
  const order = seededShuffle(INCIDENT_CATALOG.map((incident) => incident.incidentId), `${campaignId}:incident-order`);
  const index = INCIDENT_DAYS.indexOf(day);
  return order[index % order.length];
}

/** 오늘 실제로 일어나는 사건: 오늘 지도에서 소문 칸을 골랐을 때만. */
export function incidentOfferedToday({ campaignId, day, extensions }) {
  const node = routeNodeForDay(routeFor(campaignId), readRoutePicks(extensions), day);
  return node?.type === "event" ? offerIncident({ campaignId, day }) : null;
}

// --- 이번 철 (r12) -----------------------------------------------------------
/**
 * 판을 시작할 때 시드로 정해지는 "이번 철". 철마다 재료 하나가 주인공이라(그 재료의 그림을 쓴다) 그 재료값과
 * 그 재료가 든 요리 값이 바뀌고, 몇몇 철은 손님·인내심 규칙도 바꾼다. 그래서 판마다 잘 팔리는 요리 짝과
 * 지도에서 고를 길이 달라진다. 효과 모양은 카드와 같다(effects는 늘, hooks는 조건이 맞을 때, run-upgrades.js가 더한다).
 * 슬롯의 첫 판과 QA 경로(고정 시드)는 철이 없다. 예전 저장은 seasonId가 없어서 철이 없는 판으로 본다.
 */
const SEASON_EFFECT = Object.freeze({
  MARKET: "MARKET_PRICE_BONUS_BP",
  PRICE: "SALE_PRICE_BONUS_BP",
  GUESTS: "GUEST_COUNT_BONUS",
  PATIENCE: "PATIENCE_BONUS_MS",
  VARIETY: "VARIETY_LIMIT_BONUS",
  PERFECT_PRICE: "PERFECT_COOK_PRICE_BONUS_BP",
});
const seasonMarket = (ingredientId, value) => ({ label: "제철 재료", when: { marketIngredients: [ingredientId] },
  effects: [{ type: SEASON_EFFECT.MARKET, value }] });
const SEASON_DISH = { label: "제철 요리" };
const seasonDish = (ingredientIds, effects, { label } = SEASON_DISH) => ({ label, when: { dishIngredients: ingredientIds }, effects });

export const SEASON_CATALOG = freezeDeep([
  {
    seasonId: "season.slime_swarm", ingredientId: "ingredient.slime_gel", ingredientName: "슬라임 젤리", displayName: "슬라임 대발생",
    description: "슬라임 젤리 값 -50%, 젤리 요리 제값 한도 +1, 그 밖의 재료값 +4% (짐마차가 슬라임에 막혀요).",
    effects: [{ type: SEASON_EFFECT.MARKET, value: 400 }],
    hooks: [seasonMarket("ingredient.slime_gel", -5_400), seasonDish(["ingredient.slime_gel"], [{ type: SEASON_EFFECT.VARIETY, value: 1 }])],
  },
  {
    seasonId: "season.mushroom_bloom", ingredientId: "ingredient.cave_mushroom", ingredientName: "동굴 버섯", displayName: "버섯 풍년",
    description: "동굴 버섯 값 -45%, 버섯 요리 값 +10%, 그 밖의 재료값 +6%.",
    effects: [{ type: SEASON_EFFECT.MARKET, value: 600 }],
    hooks: [seasonMarket("ingredient.cave_mushroom", -5_100), seasonDish(["ingredient.cave_mushroom"], [{ type: SEASON_EFFECT.PRICE, value: 1_000 }])],
  },
  {
    seasonId: "season.starherb_bloom", ingredientId: "ingredient.glow_herb", ingredientName: "별빛 허브", displayName: "별빛 허브 꽃철",
    description: "별빛 허브 값 -40%, 허브 요리 값 +5%, 그 밖의 재료값 +3%.",
    effects: [{ type: SEASON_EFFECT.MARKET, value: 300 }],
    hooks: [seasonMarket("ingredient.glow_herb", -4_300), seasonDish(["ingredient.glow_herb"], [{ type: SEASON_EFFECT.PRICE, value: 500 }])],
  },
  {
    seasonId: "season.onion_harvest", ingredientId: "ingredient.ember_pepper", ingredientName: "늪지 양파", displayName: "늪지 양파 철",
    description: "늪지 양파 값 -40%, 양파 요리 값 +15%, 그 밖의 재료값 +3% (눈이 매운 철).",
    effects: [{ type: SEASON_EFFECT.MARKET, value: 300 }],
    hooks: [seasonMarket("ingredient.ember_pepper", -4_300), seasonDish(["ingredient.ember_pepper"], [{ type: SEASON_EFFECT.PRICE, value: 1_500 }])],
  },
  {
    seasonId: "season.moonroot_harvest", ingredientId: "ingredient.moonroot", ingredientName: "달빛 당근", displayName: "달빛 당근 수확철",
    description: "달빛 당근 값 -25%, 그 밖의 재료값 +5%.",
    effects: [{ type: SEASON_EFFECT.MARKET, value: 500 }],
    hooks: [seasonMarket("ingredient.moonroot", -3_000)],
  },
  {
    seasonId: "season.salt_vein", ingredientId: "ingredient.crystal_salt", ingredientName: "소금 수정", displayName: "소금 광맥 개발",
    description: "광부들이 든든한 요리를 찾아요: 소금 요리 값 +22%, 소금 없는 요리 값 -3%, 손님 인내심 +2초 (느긋한 광부들).",
    effects: [{ type: SEASON_EFFECT.PATIENCE, value: 2_000 }],
    hooks: [seasonDish(["ingredient.crystal_salt"], [{ type: SEASON_EFFECT.PRICE, value: 2_200 }]),
      { label: "소금 없는 요리", when: { dishLacksIngredients: ["ingredient.crystal_salt"] }, effects: [{ type: SEASON_EFFECT.PRICE, value: -300 }] }],
  },
  {
    seasonId: "season.antidote_drought", ingredientId: "ingredient.stonegrain", ingredientName: "해독초", displayName: "해독초 가뭄",
    description: "해독초 값 +50%, 해독초 없는 요리 값 +6%.",
    effects: [],
    hooks: [seasonMarket("ingredient.stonegrain", 5_000),
      { label: "해독초 없는 요리", when: { dishLacksIngredients: ["ingredient.stonegrain"] }, effects: [{ type: SEASON_EFFECT.PRICE, value: 600 }] }],
  },
  {
    seasonId: "season.lizard_run", ingredientId: "ingredient.griffin_egg", ingredientName: "화염 도마뱀 고기", displayName: "화염 도마뱀 이동철",
    description: "화염 도마뱀 고기 값 -40%, 그 밖의 재료값 +3%.",
    effects: [{ type: SEASON_EFFECT.MARKET, value: 300 }],
    hooks: [seasonMarket("ingredient.griffin_egg", -4_300)],
  },
  {
    seasonId: "season.acid_blight", ingredientId: "ingredient.mimic_bean", ingredientName: "산성 열매", displayName: "산성 열매 흉년",
    description: "산성 열매 값 +50%, 열매 요리 값 -8%, 열매 없는 요리 값 +12%.",
    effects: [],
    hooks: [seasonMarket("ingredient.mimic_bean", 5_000),
      seasonDish(["ingredient.mimic_bean"], [{ type: SEASON_EFFECT.PRICE, value: -800 }], { label: "귀한 열매 요리" }),
      { label: "열매 없는 요리", when: { dishLacksIngredients: ["ingredient.mimic_bean"] }, effects: [{ type: SEASON_EFFECT.PRICE, value: 1_200 }] }],
  },
  {
    seasonId: "season.boar_hunt", ingredientId: "ingredient.moss_cheese", ingredientName: "서리 멧돼지 고기", displayName: "서리 멧돼지 사냥철",
    description: "서리 멧돼지 고기 값 -30%, 그 밖의 재료값 +4%.",
    effects: [{ type: SEASON_EFFECT.MARKET, value: 400 }],
    hooks: [seasonMarket("ingredient.moss_cheese", -3_400)],
  },
]);
const SEASON_BY_ID = new Map(SEASON_CATALOG.map((season) => [season.seasonId, season]));

export function getSeason(seasonId) {
  return SEASON_BY_ID.get(seasonId) ?? null;
}

/** 새 판의 철. 고정 시드(슬롯 첫 판, QA)는 철이 없다. */
export function seasonIdForSeed(seed) {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffff_ffff || (seed >>> 0) === LEGACY_FIXED_SEED) return null;
  return SEASON_CATALOG[hash32(`dungeon-restaurant:season:${seed >>> 0}`) % SEASON_CATALOG.length].seasonId;
}

/** 이번 판의 철(없으면 null). */
export function readRunSeason(extensions) {
  return getSeason(readRogueliteState(extensions).seasonId);
}

/**
 * r12 장날 특가: 철이 있는 판의 장날(지도 "장날" 칸)에는 재료 하나가 더 싸다. 판 시드와 날짜로 정한다(저장 없음).
 * 철이 없는 판(첫 판, QA, 예전 저장)은 특가도 없다.
 */
export const MARKET_DEAL_RULES = Object.freeze({ discountBp: -2_500 });
const MARKET_DEAL_POOL = Object.freeze([...new Set(SEASON_CATALOG.map((season) => season.ingredientId))].sort());

/** 재료 id → 이름(데이터의 displayName과 같은 글, validate-content가 확인한다). 이번 철 재료만. */
export function seasonIngredientName(ingredientId) {
  return SEASON_CATALOG.find((season) => season.ingredientId === ingredientId)?.ingredientName ?? null;
}

export function marketDealIngredientId(extensions, day) {
  const state = readRogueliteState(extensions);
  if (!getSeason(state.seasonId) || !Number.isInteger(state.seed) || !Number.isSafeInteger(day)) return null;
  return MARKET_DEAL_POOL[hash32(`dungeon-restaurant:market-deal:${state.seed >>> 0}:${day}`) % MARKET_DEAL_POOL.length];
}

// --- 판 기록 ----------------------------------------------------------------
function isPlainRecord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function equivalent(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

export const EMPTY_ROGUELITE_STATE = freezeDeep({
  version: ROGUELITE_VERSION,
  seed: null,
  perkId: null,
  relicPool: [],
  startRelicIds: [],
  incidents: [],
});

/** 새 판의 기록. 판 도중 해금이 늘어도 이번 판의 풀은 그대로다. */
export function createRogueliteRecord({ seed = null, perkId = null, relicPool = [], startRelicIds = [], seasonId = null } = {}) {
  const record = {
    version: ROGUELITE_VERSION,
    seed: Number.isInteger(seed) ? seed >>> 0 : null,
    perkId: typeof perkId === "string" ? perkId : null,
    relicPool: [...relicPool],
    startRelicIds: [...startRelicIds],
    incidents: [],
    routePicks: [],
  };
  // r12: 철이 있는 판만 seasonId를 남긴다(없는 판의 기록 모양은 예전과 같다).
  if (getSeason(seasonId)) record.seasonId = seasonId;
  return record;
}

/** extensions에 기록이 없으면(예전 저장) 빈 기록으로 본다. */
export function readRogueliteState(extensions) {
  const state = isPlainRecord(extensions) ? extensions[ROGUELITE_NAMESPACE] : undefined;
  return state === undefined ? EMPTY_ROGUELITE_STATE : state;
}

const ID_LIST_FIELDS = ["relicPool", "startRelicIds"];

export function validateRogueliteState(state, { knownRelicIds = null } = {}) {
  if (!isPlainRecord(state) || state.version !== ROGUELITE_VERSION) return validationFailure("INVALID_ROGUELITE_STATE");
  if (state.seed !== null && !(Number.isInteger(state.seed) && state.seed >= 0 && state.seed <= 0xffff_ffff)) {
    return validationFailure("INVALID_ROGUELITE_SEED");
  }
  if (state.perkId !== null && !PERK_BY_ID.has(state.perkId)) return validationFailure("INVALID_ROGUELITE_PERK");
  if (state.seasonId !== undefined && !SEASON_BY_ID.has(state.seasonId)) return validationFailure("INVALID_ROGUELITE_SEASON");
  for (const field of ID_LIST_FIELDS) {
    const list = state[field];
    if (!Array.isArray(list) || new Set(list).size !== list.length || list.some((id) => !isStableIdentifier(id)) ||
        (knownRelicIds && list.some((id) => !knownRelicIds.has(id)))) {
      return validationFailure("INVALID_ROGUELITE_RELIC_LIST", [], { field });
    }
  }
  if (state.routePicks !== undefined) {
    const picks = state.routePicks;
    if (!Array.isArray(picks) || !validateRoutePicks(null, picks) ||
        picks.some((entry) => !getRouteNodeType(entry.type) || !/^d\d+s\d+$/.test(entry.nodeId) ||
          Number(/^d(\d+)/.exec(entry.nodeId)[1]) !== entry.day)) {
      return validationFailure("INVALID_ROGUELITE_ROUTE");
    }
  }
  if (!Array.isArray(state.incidents)) return validationFailure("INVALID_ROGUELITE_INCIDENTS");
  let previousDay = 0;
  for (const [index, entry] of state.incidents.entries()) {
    const incident = isPlainRecord(entry) ? INCIDENT_BY_ID.get(entry.incidentId) : null;
    if (!incident || !isIncidentDay(entry.day) || entry.day <= previousDay ||
        !incident.options.some((option) => option.optionId === entry.optionId)) {
      return validationFailure("INVALID_ROGUELITE_INCIDENTS", [], { index });
    }
    previousDay = entry.day;
  }
  return validationSuccess();
}

function pickedIncidentOption(entry) {
  return INCIDENT_BY_ID.get(entry?.incidentId)?.options.find((candidate) => candidate.optionId === entry.optionId) ?? null;
}

/**
 * 오늘 적용되는 사건 효과: 오늘 고른 선택의 effects(오늘 하루만) + 오늘까지 고른 선택의 lastingEffects(판 끝까지).
 */
export function incidentEffectsForDay(extensions, day) {
  const state = readRogueliteState(extensions);
  if (!Number.isSafeInteger(day) || !Array.isArray(state.incidents)) return {};
  const total = {};
  const add = (effects) => {
    for (const [field, value] of Object.entries(effects ?? {})) total[field] = (total[field] ?? 0) + value;
  };
  for (const entry of state.incidents) {
    if (!(entry?.day <= day)) continue;
    const option = pickedIncidentOption(entry);
    if (!option) continue;
    if (entry.day === day) add(option.effects);
    if (entry.day === day - 1) add(option.nextDayEffects); // r12: 어제 고른 선택의 뒤끝(다음 날 하루만)
    add(option.lastingEffects);
  }
  return total;
}

/** r12: 어제 고른 갈림길 중 오늘 뒤끝(nextDayEffects)이 붙는 것(UI 표시용). */
export function followUpIncidentPicks(extensions, day) {
  const state = readRogueliteState(extensions);
  if (!Number.isSafeInteger(day) || !Array.isArray(state.incidents)) return [];
  return state.incidents
    .filter((entry) => entry?.day === day - 1 && pickedIncidentOption(entry)?.nextDayEffects)
    .map((entry) => ({ day: entry.day, incident: INCIDENT_BY_ID.get(entry.incidentId), option: pickedIncidentOption(entry) }));
}

/** 지금까지 고른 선택 중 판 끝까지 남는 것(UI 표시용). */
export function lastingIncidentPicks(extensions, day) {
  const state = readRogueliteState(extensions);
  if (!Number.isSafeInteger(day) || !Array.isArray(state.incidents)) return [];
  return state.incidents
    .filter((entry) => entry?.day <= day && pickedIncidentOption(entry)?.lastingEffects)
    .map((entry) => ({ day: entry.day, incident: INCIDENT_BY_ID.get(entry.incidentId), option: pickedIncidentOption(entry) }));
}

// --- 사건 고르기 command ----------------------------------------------------
const MESSAGE_BY_CODE = Object.freeze({
  INVALID_INCIDENT_PAYLOAD: "사건 선택 요청이 올바르지 않습니다.",
  INCIDENT_DAY_MISMATCH: "오늘 날짜의 사건만 고를 수 있습니다.",
  INCIDENT_NOT_TODAY: "오늘은 고를 사건이 없습니다.",
  INCIDENT_ALREADY_PICKED: "오늘 사건은 이미 골랐습니다.",
  INCIDENT_OPTION_UNKNOWN: "사건의 선택지 중에서만 고를 수 있습니다.",
  INCIDENT_POSTCONDITION_FAILED: "사건 선택 결과가 계획과 다릅니다.",
});

function failure(code, details = undefined) {
  return validationFailure(code, [], {
    message: MESSAGE_BY_CODE[code] ?? "사건 처리에 실패했습니다.",
    ...(details && typeof details === "object" ? details : {}),
  });
}

function validatePickPayload(payload) {
  return isPlainRecord(payload) && Number.isSafeInteger(payload.day) && isStableIdentifier(payload.incidentId) &&
    isStableIdentifier(payload.optionId)
    ? validationSuccess()
    : failure("INVALID_INCIDENT_PAYLOAD");
}

export function planIncidentPick({ campaign, progression, extensions }, payload) {
  const payloadValidation = validatePickPayload(payload);
  if (!payloadValidation.ok) return payloadValidation;
  if (payload.day !== campaign.day) return failure("INCIDENT_DAY_MISMATCH", { payloadDay: payload.day, campaignDay: campaign.day });
  const offered = incidentOfferedToday({ campaignId: campaign.campaignId, day: campaign.day, extensions });
  if (!offered || offered !== payload.incidentId) return failure("INCIDENT_NOT_TODAY", { incidentId: payload.incidentId });
  const state = readRogueliteState(extensions);
  const stateValidation = validateRogueliteState(state);
  if (!stateValidation.ok) return stateValidation;
  if (state.incidents.some((entry) => entry.day === campaign.day)) return failure("INCIDENT_ALREADY_PICKED");
  const option = INCIDENT_BY_ID.get(offered).options.find((candidate) => candidate.optionId === payload.optionId);
  if (!option) return failure("INCIDENT_OPTION_UNKNOWN", { optionId: payload.optionId });

  const nextExtensions = isPlainRecord(extensions) ? cloneValue(extensions) : {};
  nextExtensions[ROGUELITE_NAMESPACE] = {
    ...cloneValue(state),
    incidents: [...cloneValue(state.incidents), { day: campaign.day, incidentId: offered, optionId: option.optionId }],
  };
  const nextCampaign = cloneValue(campaign);
  const nextProgression = cloneValue(progression);
  let appliedReputationDelta = 0;
  if (option.reputationDelta !== 0) {
    const applied = applyReputationCauseToDraft(nextCampaign, nextProgression, {
      causeId: `roguelite:incident:${campaign.day}`,
      delta: option.reputationDelta,
    });
    if (!applied.ok) return applied;
    appliedReputationDelta = applied.plan.appliedDelta;
  }
  return Object.freeze({
    ok: true,
    plan: freezeDeep({
      extensions: nextExtensions,
      campaign: nextCampaign,
      progression: nextProgression,
      day: campaign.day,
      incidentId: offered,
      optionId: option.optionId,
      appliedReputationDelta,
    }),
  });
}

export function createIncidentPickAtomicTransaction() {
  const plan = (source, payload) => planIncidentPick({
    campaign: source.campaign,
    progression: source.progression,
    extensions: source.extensions,
  }, payload);
  return defineAtomicTransaction({
    name: ROGUELITE_COMMAND.PICK_INCIDENT,
    readSet: INCIDENT_PICK_READ_SET,
    writeSet: INCIDENT_PICK_WRITE_SET,
    allowedPhases: ["PLANNING"],
    validatePayload(ctx) {
      return validatePickPayload(ctx.command.payload);
    },
    preflight(ctx) {
      return plan({
        campaign: ctx.read("campaign"),
        progression: ctx.read("progression"),
        extensions: ctx.read("extensions"),
      }, ctx.command.payload);
    },
    mutate(draft) {
      const planned = plan({
        campaign: draft.read("campaign"),
        progression: draft.read("progression"),
        extensions: draft.read("extensions"),
      }, draft.command.payload);
      if (!planned.ok) return planned;
      draft.replace("extensions", planned.plan.extensions);
      if (planned.plan.appliedReputationDelta !== 0 || !equivalent(planned.plan.campaign, draft.read("campaign"))) {
        draft.replace("campaign", planned.plan.campaign);
        draft.replace("progression", planned.plan.progression);
      }
      return validationSuccess();
    },
    postconditions(before, after, ctx) {
      const planned = plan(before, ctx.command.payload);
      if (!planned.ok) return planned;
      return equivalent(after.extensions, planned.plan.extensions) &&
        Object.is(after.campaign.reputation, planned.plan.campaign.reputation)
        ? validationSuccess({ incidentId: planned.plan.incidentId, optionId: planned.plan.optionId })
        : failure("INCIDENT_POSTCONDITION_FAILED");
    },
    events(before, _after, ctx) {
      const planned = plan(before, ctx.command.payload);
      if (!planned.ok) return [];
      return [{
        causeId: `roguelite:incident:${planned.plan.day}`,
        type: "roguelite.incident-picked",
        payload: {
          day: planned.plan.day,
          incidentId: planned.plan.incidentId,
          optionId: planned.plan.optionId,
          reputationDelta: planned.plan.appliedReputationDelta,
        },
      }];
    },
  });
}

/** UI용: 오늘 고를 사건이 있는지, 이미 골랐다면 무엇을 골랐는지. */
export function projectIncident(snapshot) {
  const campaign = snapshot?.campaign;
  const state = readRogueliteState(snapshot?.extensions);
  const valid = validateRogueliteState(state).ok;
  const incidentId = campaign && campaign.terminalResult == null
    ? incidentOfferedToday({ campaignId: campaign.campaignId, day: campaign.day, extensions: snapshot?.extensions })
    : null;
  const incident = incidentId ? INCIDENT_BY_ID.get(incidentId) : null;
  const picked = valid ? state.incidents.find((entry) => entry.day === campaign?.day) ?? null : null;
  const pickedOption = picked && incident ? incident.options.find((option) => option.optionId === picked.optionId) ?? null : null;
  return freezeDeep({
    pendingPick: Boolean(incident) && valid && !picked && snapshot.runtimePhase === "PLANNING",
    incident: incident ? cloneValue(incident) : null,
    pickedOption: pickedOption ? cloneValue(pickedOption) : null,
    seed: valid ? state.seed : null,
    perkId: valid ? state.perkId : null,
  });
}

// --- 경로 지도: 오늘 갈 칸 고르기 -------------------------------------------
/** 고른 칸 기록. 예전 저장(기록 없음)은 빈 목록. */
export function readRoutePicks(extensions) {
  const picks = readRogueliteState(extensions).routePicks;
  return Array.isArray(picks) ? picks : [];
}

function pickedRouteType(extensions, day) {
  const entry = readRoutePicks(extensions).find((candidate) => candidate?.day === day);
  return entry ? getRouteNodeType(entry.type) : null;
}

/** 오늘 고른 칸의 오늘 효과(aggregateRunUpgradeEffects가 더한다). 고르지 않은 날은 효과 없음. */
export function routeEffectsForDayFromExtensions(extensions, day) {
  if (!Number.isSafeInteger(day)) return {};
  return pickedRouteType(extensions, day)?.effects ?? {};
}

/** 어제 엘리트 칸을 지났으면 오늘 3택1은 유물이다. */
export function routeRelicOfferDay(extensions, day) {
  return Number.isSafeInteger(day) && Boolean(pickedRouteType(extensions, day - 1)?.grantsRelicNextDay);
}

const ROUTE_MESSAGE_BY_CODE = Object.freeze({
  INVALID_ROUTE_PAYLOAD: "경로 선택 요청이 올바르지 않습니다.",
  ROUTE_DAY_MISMATCH: "오늘 날짜의 칸만 고를 수 있습니다.",
  ROUTE_NOT_PICKABLE_DAY: "오늘은 고를 칸이 없습니다.",
  ROUTE_ALREADY_PICKED: "오늘 갈 칸은 이미 골랐습니다.",
  ROUTE_NODE_UNREACHABLE: "어제 칸에서 이어지는 칸만 고를 수 있습니다.",
  ROUTE_POSTCONDITION_FAILED: "경로 선택 결과가 계획과 다릅니다.",
});

function routeFailure(code, details = undefined) {
  return validationFailure(code, [], {
    message: ROUTE_MESSAGE_BY_CODE[code] ?? "경로 처리에 실패했습니다.",
    ...(details && typeof details === "object" ? details : {}),
  });
}

function validateRoutePayload(payload) {
  return isPlainRecord(payload) && Number.isSafeInteger(payload.day) && typeof payload.nodeId === "string" &&
    /^d\d+s\d+$/.test(payload.nodeId)
    ? validationSuccess()
    : routeFailure("INVALID_ROUTE_PAYLOAD");
}

/** 1일차는 고르지 않는다(개업 칸 하나뿐이고, 첫날 흐름을 막지 않는다). 2~14일차는 고른다. */
export function isRoutePickDay(day) {
  return Number.isSafeInteger(day) && day >= 2 && day <= 14;
}

export function planRoutePick({ campaign, progression, extensions }, payload) {
  const payloadValidation = validateRoutePayload(payload);
  if (!payloadValidation.ok) return payloadValidation;
  if (payload.day !== campaign.day) return routeFailure("ROUTE_DAY_MISMATCH", { payloadDay: payload.day, campaignDay: campaign.day });
  if (!isRoutePickDay(campaign.day) || campaign.terminalResult != null) return routeFailure("ROUTE_NOT_PICKABLE_DAY");
  const state = readRogueliteState(extensions);
  const stateValidation = validateRogueliteState(state);
  if (!stateValidation.ok) return stateValidation;
  const picks = readRoutePicks(extensions);
  if (picks.some((entry) => entry.day === campaign.day)) return routeFailure("ROUTE_ALREADY_PICKED");
  const route = routeFor(campaign.campaignId);
  const node = findRouteNode(route, payload.nodeId);
  if (!node || node.day !== campaign.day ||
      !reachableRouteNodes(route, picks, campaign.day).some((candidate) => candidate.nodeId === node.nodeId)) {
    return routeFailure("ROUTE_NODE_UNREACHABLE", { nodeId: payload.nodeId });
  }
  const nodeType = getRouteNodeType(node.type);
  const nextExtensions = isPlainRecord(extensions) ? cloneValue(extensions) : {};
  nextExtensions[ROGUELITE_NAMESPACE] = {
    ...cloneValue(state),
    routePicks: [...cloneValue(picks), { day: campaign.day, nodeId: node.nodeId, type: node.type }],
  };
  const nextCampaign = cloneValue(campaign);
  const nextProgression = cloneValue(progression);
  let appliedReputationDelta = 0;
  if (nodeType.reputationDelta !== 0) {
    const applied = applyReputationCauseToDraft(nextCampaign, nextProgression, {
      causeId: `roguelite:route:${campaign.day}`,
      delta: nodeType.reputationDelta,
    });
    if (!applied.ok) return applied;
    appliedReputationDelta = applied.plan.appliedDelta;
  }
  return Object.freeze({
    ok: true,
    plan: freezeDeep({
      extensions: nextExtensions,
      campaign: nextCampaign,
      progression: nextProgression,
      day: campaign.day,
      nodeId: node.nodeId,
      nodeType: node.type,
      appliedReputationDelta,
    }),
  });
}

export function createRoutePickAtomicTransaction() {
  const plan = (source, payload) => planRoutePick({
    campaign: source.campaign,
    progression: source.progression,
    extensions: source.extensions,
  }, payload);
  return defineAtomicTransaction({
    name: ROGUELITE_COMMAND.PICK_ROUTE,
    readSet: ROUTE_PICK_READ_SET,
    writeSet: ROUTE_PICK_WRITE_SET,
    allowedPhases: ["PLANNING"],
    validatePayload(ctx) {
      return validateRoutePayload(ctx.command.payload);
    },
    preflight(ctx) {
      return plan({
        campaign: ctx.read("campaign"),
        progression: ctx.read("progression"),
        extensions: ctx.read("extensions"),
      }, ctx.command.payload);
    },
    mutate(draft) {
      const planned = plan({
        campaign: draft.read("campaign"),
        progression: draft.read("progression"),
        extensions: draft.read("extensions"),
      }, draft.command.payload);
      if (!planned.ok) return planned;
      draft.replace("extensions", planned.plan.extensions);
      if (planned.plan.appliedReputationDelta !== 0 || !equivalent(planned.plan.campaign, draft.read("campaign"))) {
        draft.replace("campaign", planned.plan.campaign);
        draft.replace("progression", planned.plan.progression);
      }
      return validationSuccess();
    },
    postconditions(before, after, ctx) {
      const planned = plan(before, ctx.command.payload);
      if (!planned.ok) return planned;
      return equivalent(after.extensions, planned.plan.extensions) &&
        Object.is(after.campaign.reputation, planned.plan.campaign.reputation)
        ? validationSuccess({ nodeId: planned.plan.nodeId, nodeType: planned.plan.nodeType })
        : routeFailure("ROUTE_POSTCONDITION_FAILED");
    },
    events(before, _after, ctx) {
      const planned = plan(before, ctx.command.payload);
      if (!planned.ok) return [];
      return [{
        causeId: `roguelite:route:${planned.plan.day}`,
        type: "roguelite.route-picked",
        payload: {
          day: planned.plan.day,
          nodeId: planned.plan.nodeId,
          nodeType: planned.plan.nodeType,
          reputationDelta: planned.plan.appliedReputationDelta,
        },
      }];
    },
  });
}

/**
 * UI용 지도 투영: 지도 전체, 걸어온 길, 오늘 고를 수 있는 칸, 오늘 골라야 하는지.
 * 지도는 campaignId에서 다시 만든다(예전 저장도 같은 지도).
 */
export function projectRoute(snapshot) {
  const campaign = snapshot?.campaign;
  if (!campaign || typeof campaign.campaignId !== "string") return null;
  const route = routeFor(campaign.campaignId);
  const state = readRogueliteState(snapshot.extensions);
  const valid = validateRogueliteState(state).ok;
  const picks = valid ? readRoutePicks(snapshot.extensions) : [];
  const day = campaign.day;
  const pickedToday = picks.some((entry) => entry.day === day);
  const pendingPick = valid && isRoutePickDay(day) && !pickedToday && campaign.terminalResult == null &&
    snapshot.runtimePhase === "PLANNING";
  const current = routeNodeForDay(route, picks, day);
  return freezeDeep({
    day,
    days: route.days,
    takenNodeIds: takenRoutePath(route, picks, pendingPick ? day - 1 : day).map((entry) => entry.nodeId),
    currentNodeId: pendingPick ? null : current?.nodeId ?? null,
    reachableNodeIds: pendingPick ? reachableRouteNodes(route, picks, day).map((entry) => entry.nodeId) : [],
    pendingPick,
    // r12: 철이 있는 판의 장날 특가 재료(날짜별). 지도에서 장날 칸을 고를 때 보여 준다.
    marketDeals: Object.fromEntries(route.days.map((routeDay) => routeDay.day)
      .map((routeDay) => [routeDay, marketDealIngredientId(snapshot.extensions, routeDay)])
      .filter(([, ingredientId]) => ingredientId)),
  });
}

function routeCommandEnvelope(input) {
  return {
    commandId: input?.commandId,
    expectedRevision: input?.expectedRevision,
    generationId: input?.generationId,
    issuedAtSimulationMs: input?.issuedAtSimulationMs,
    causeId: `roguelite:route:${input?.payload?.day}`,
    type: ROGUELITE_COMMAND.PICK_ROUTE,
    payload: input?.payload,
    readSet: [...ROUTE_PICK_READ_SET],
    writeSet: [...ROUTE_PICK_WRITE_SET],
  };
}

function commandEnvelope(input) {
  return {
    commandId: input?.commandId,
    expectedRevision: input?.expectedRevision,
    generationId: input?.generationId,
    issuedAtSimulationMs: input?.issuedAtSimulationMs,
    causeId: `roguelite:incident:${input?.payload?.day}`,
    type: ROGUELITE_COMMAND.PICK_INCIDENT,
    payload: input?.payload,
    readSet: [...INCIDENT_PICK_READ_SET],
    writeSet: [...INCIDENT_PICK_WRITE_SET],
  };
}

export class RogueliteSystem {
  constructor(commandBus, { register = true } = {}) {
    if (!commandBus || typeof commandBus.register !== "function" || typeof commandBus.dispatch !== "function") {
      throw new TypeError("RogueliteSystem에는 CommandBus가 필요합니다.");
    }
    this.commandBus = commandBus;
    this.registered = false;
    if (register) this.register();
  }

  register() {
    if (this.registered) return this;
    this.commandBus.register(ROGUELITE_COMMAND.PICK_INCIDENT, createIncidentPickAtomicTransaction());
    this.commandBus.register(ROGUELITE_COMMAND.PICK_ROUTE, createRoutePickAtomicTransaction());
    this.registered = true;
    return this;
  }

  pickIncident(input) {
    return this.commandBus.dispatch(commandEnvelope(input));
  }

  projectIncident(snapshot) {
    return projectIncident(snapshot);
  }

  pickRoute(input) {
    return this.commandBus.dispatch(routeCommandEnvelope(input));
  }

  projectRoute(snapshot) {
    return projectRoute(snapshot);
  }
}

export function registerRogueliteSystem(commandBus) {
  return new RogueliteSystem(commandBus, { register: true });
}

// --- 시작 특전 --------------------------------------------------------------
export const PERK_CATALOG = freezeDeep([
  {
    perkId: "perk.nest_egg",
    displayName: "비상금",
    description: "시작 현금 +80G",
    startCashDeltaG: 80,
    startReputationDelta: 0,
    startRelicIds: [],
  },
  {
    perkId: "perk.regulars",
    displayName: "단골 명부",
    description: "시작 평판 +5",
    startCashDeltaG: 0,
    startReputationDelta: 5,
    startRelicIds: [],
  },
  {
    perkId: "perk.heirloom_spices",
    displayName: "물려받은 향신료 선반",
    description: "유물 '향신료 선반'을 들고 시작",
    startCashDeltaG: 0,
    startReputationDelta: 0,
    startRelicIds: ["relic.spice_rack"],
  },
]);

const PERK_BY_ID = new Map(PERK_CATALOG.map((perk) => [perk.perkId, perk]));

export function getPerk(perkId) {
  return PERK_BY_ID.get(perkId) ?? null;
}

/** balance 복사본에 특전을 적용한다(도전 단계 적용 뒤에). 원본은 바꾸지 않는다. */
export function applyPerkToBalance(balance, perkId) {
  const perk = PERK_BY_ID.get(perkId);
  if (!perk || (perk.startCashDeltaG === 0 && perk.startReputationDelta === 0)) return balance;
  return Object.freeze({
    ...balance,
    campaign: Object.freeze({
      ...balance.campaign,
      startCashG: Math.max(0, balance.campaign.startCashG + perk.startCashDeltaG),
      startReputation: Math.max(0, Math.min(100, balance.campaign.startReputation + perk.startReputationDelta)),
    }),
  });
}

// --- 명성 해금 트랙 ---------------------------------------------------------
export const BASE_RELIC_IDS = Object.freeze([
  "relic.brass_bell",
  "relic.spice_rack",
  "relic.price_board",
  "relic.hourglass",
  // 2차: 처음부터 지도 칸과 엮이는 유물(정비·소문 날, 장날)을 맛볼 수 있게.
  "relic.wide_awning",
  "relic.haggler_scales",
]);

/** 누적 명성에 따라 열리는 것. relicIds는 이번 판 유물 풀에, perkId는 특전 선택지에 더해진다. */
export const LEGACY_TRACK = freezeDeep([
  { renown: 4, title: "희귀 유물 4종", relicIds: ["relic.abacus", "relic.early_kettle", "relic.gilded_cloche", "relic.trophy_wall"], perkId: null },
  { renown: 8, title: "희귀 유물 6종", relicIds: [
    "relic.lucky_coin", "relic.tavern_songbook", "relic.festival_lanterns", "relic.brine_barrel", "relic.honey_crock",
    "relic.neighbor_pot",
  ], perkId: null },
  { renown: 12, title: "시작 특전: 비상금", relicIds: [], perkId: "perk.nest_egg" },
  { renown: 16, title: "희귀 유물 5종", relicIds: [
    "relic.pepper_mill", "relic.regulars_board", "relic.tasting_menu", "relic.moneylender_seal", "relic.guild_charter",
  ], perkId: null },
  { renown: 20, title: "전설 유물: 황금 국자", relicIds: ["relic.golden_ladle"], perkId: null },
  { renown: 25, title: "희귀 유물 4종", relicIds: [
    "relic.ferment_jar", "relic.copper_pots", "relic.gossip_jar", "relic.paid_stamp",
  ], perkId: null },
  { renown: 28, title: "계열 문장 유물 3종", relicIds: ["relic.hall_crest", "relic.kitchen_crest", "relic.ledger_crest"], perkId: null },
  { renown: 30, title: "시작 특전: 단골 명부", relicIds: [], perkId: "perk.regulars" },
  { renown: 36, title: "전설 유물: 미믹 상자·마검 식칼", relicIds: ["relic.mimic_chest", "relic.demon_cleaver"], perkId: null },
  { renown: 42, title: "전설 유물 2종", relicIds: ["relic.kings_ledger", "relic.adventurer_banner"], perkId: null },
  { renown: 49, title: "전설 유물: 끝없는 솥·용병 외상장부", relicIds: ["relic.bottomless_pot", "relic.mercenary_tab"], perkId: null },
  { renown: 56, title: "시작 특전: 물려받은 향신료 선반", relicIds: [], perkId: "perk.heirloom_spices" },
  { renown: 60, title: "전설 유물: 빚쟁이의 배짱·잔불 화덕", relicIds: ["relic.debtors_gambit", "relic.ember_hearth"], perkId: null },
  { renown: 64, title: "전설 유물: 수확달 부적", relicIds: ["relic.harvest_charm"], perkId: null },
  { renown: 72, title: "전설 유물: 용의 화로 불씨", relicIds: ["relic.dragon_ember"], perkId: null },
]);

export const RENOWN_PER_SCORE = 150;

export function unlockedRelicIds(renown) {
  return [...BASE_RELIC_IDS, ...LEGACY_TRACK.filter((step) => renown >= step.renown).flatMap((step) => step.relicIds)];
}

export function unlockedPerkIds(renown) {
  return LEGACY_TRACK.filter((step) => renown >= step.renown && step.perkId).map((step) => step.perkId);
}

export function nextLegacyStep(renown) {
  return LEGACY_TRACK.find((step) => renown < step.renown) ?? null;
}

/** previous → next 명성 사이에 새로 열린 단계. */
export function newlyReachedSteps(previousRenown, nextRenown) {
  return LEGACY_TRACK.filter((step) => previousRenown < step.renown && nextRenown >= step.renown);
}

// --- 점수 -------------------------------------------------------------------
export const SCORE_RULES = Object.freeze({
  perDay: 20,
  debtRepaidDivisor: 5,
  perReputation: 3,
  perDishSold: 2,
  cashDivisor: 10,
  victoryBonus: 400,
  challengeBonusPercentPerLevel: 25,
});

/**
 * 판 점수. 져도 버틴 날·갚은 빚·판 접시로 점수가 남는다. 도전 단계마다 25%씩 더 준다.
 * 돌려주는 lines는 결과 창에 그대로 보여 줄 항목(label은 t()로 번역할 한국어).
 */
export function computeRunScore({ terminalResult, startDebtG, soldTotal = 0, challengeLevel = 0 }) {
  const days = Math.max(0, terminalResult?.days ?? 0);
  const debtRepaidG = Math.max(0, (startDebtG ?? 0) - Math.max(0, terminalResult?.debtG ?? 0));
  const reputation = Math.max(0, terminalResult?.reputation ?? 0);
  const cashG = Math.max(0, terminalResult?.cashG ?? 0);
  const victory = terminalResult?.type === "VICTORY";
  const lines = [
    { label: "운영 일수", value: days, points: days * SCORE_RULES.perDay },
    { label: "갚은 빚", value: debtRepaidG, points: Math.floor(debtRepaidG / SCORE_RULES.debtRepaidDivisor) },
    { label: "최종 평판", value: reputation, points: reputation * SCORE_RULES.perReputation },
    { label: "판매한 요리", value: Math.max(0, soldTotal), points: Math.max(0, soldTotal) * SCORE_RULES.perDishSold },
    { label: "남은 현금", value: cashG, points: Math.floor(cashG / SCORE_RULES.cashDivisor) },
    { label: "승리 보너스", value: victory ? 1 : 0, points: victory ? SCORE_RULES.victoryBonus : 0 },
  ];
  const baseScore = lines.reduce((sum, line) => sum + line.points, 0);
  const level = Math.max(0, Math.floor(challengeLevel));
  const multiplierPercent = 100 + SCORE_RULES.challengeBonusPercentPerLevel * level;
  const score = Math.floor((baseScore * multiplierPercent) / 100);
  return Object.freeze({
    lines: Object.freeze(lines.map((line) => Object.freeze(line))),
    baseScore,
    multiplierPercent,
    score,
    renown: Math.floor(score / RENOWN_PER_SCORE),
  });
}

// --- 명성 기록(판을 넘어 남음) ----------------------------------------------
export const LEGACY_STORAGE_KEY = "dungeon-restaurant.legacy.v1";

/** 저장 슬롯마다 따로 기록한다. 1번 슬롯은 도전 기록처럼 접두어 없는 키. */
export function legacyStorageKey(slot = 1) {
  return slot === 1 ? LEGACY_STORAGE_KEY : `dungeon-restaurant.slot${slot}.legacy.v1`;
}

export function emptyLegacyProgress() {
  return {
    renown: 0, runs: 0, victories: 0, bestScore: 0, recordedRunIds: [], selectedPerkId: null, lastRun: null, seedOverride: null,
  };
}

export function readLegacyProgress(storage, key = LEGACY_STORAGE_KEY) {
  const fallback = emptyLegacyProgress();
  if (!storage) return fallback;
  try {
    const raw = JSON.parse(storage.getItem(key) ?? "null");
    if (!isPlainRecord(raw)) return fallback;
    const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : 0);
    const renown = count(raw.renown);
    const selected = typeof raw.selectedPerkId === "string" && unlockedPerkIds(renown).includes(raw.selectedPerkId)
      ? raw.selectedPerkId : null;
    return {
      renown,
      runs: count(raw.runs),
      victories: count(raw.victories),
      bestScore: count(raw.bestScore),
      recordedRunIds: Array.isArray(raw.recordedRunIds) ? raw.recordedRunIds.filter(Number.isSafeInteger).slice(-20) : [],
      selectedPerkId: selected,
      lastRun: isPlainRecord(raw.lastRun) ? raw.lastRun : null,
      seedOverride: isPlainRecord(raw.seedOverride) && Number.isSafeInteger(raw.seedOverride.runId) &&
        Number.isInteger(raw.seedOverride.seed) && raw.seedOverride.seed >= 0 && raw.seedOverride.seed <= 0xffff_ffff
        ? { runId: raw.seedOverride.runId, seed: raw.seedOverride.seed }
        : null,
    };
  } catch {
    return fallback;
  }
}

export function writeLegacyProgress(storage, progress, key = LEGACY_STORAGE_KEY) {
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(progress));
    return true;
  } catch {
    return false;
  }
}

/** 새 게임 화면에서 특전을 고른다. 열리지 않은 특전은 받지 않는다. */
export function selectLegacyPerk(progress, perkId) {
  const allowed = perkId === null || unlockedPerkIds(progress.renown).includes(perkId);
  return { ...progress, selectedPerkId: allowed ? perkId : progress.selectedPerkId };
}

/**
 * 판이 끝났을 때 한 번만 명성을 더한다(같은 판의 결과 창을 다시 열어도 두 번 세지 않음).
 * runId는 도전 기록의 판 번호(activeRunId).
 */
export function recordLegacyRun(progress, { runId, scoreResult, victory = false, seed = null }) {
  if (!Number.isSafeInteger(runId) || progress.recordedRunIds.includes(runId) || !scoreResult) {
    return { progress, recorded: false, newlyReached: [] };
  }
  const renown = progress.renown + scoreResult.renown;
  const next = {
    ...progress,
    renown,
    runs: progress.runs + 1,
    victories: progress.victories + (victory ? 1 : 0),
    bestScore: Math.max(progress.bestScore, scoreResult.score),
    recordedRunIds: [...progress.recordedRunIds, runId].slice(-20),
    lastRun: { runId, score: scoreResult.score, renown: scoreResult.renown, seed, victory },
  };
  return { progress: next, recorded: true, newlyReached: newlyReachedSteps(progress.renown, renown) };
}

/** ?seed=로 시작한 판: 그 판 번호에서만 쓰도록 기억한다(새 게임 직후 새로고침해도 같은 시드). */
export function rememberSeedOverride(progress, { runId, seed }) {
  return Number.isInteger(seed) ? { ...progress, seedOverride: { runId, seed: seed >>> 0 } } : progress;
}

export function seedOverrideFor(progress, runId) {
  return progress?.seedOverride && progress.seedOverride.runId === runId ? progress.seedOverride.seed : null;
}

/** 새 판을 만들 때 쓰는 기록: 지금 명성으로 열린 유물 풀과 고른 특전. */
export function rogueliteRecordForNewRun({ seed, legacy, seasonId = undefined }) {
  const renown = legacy?.renown ?? 0;
  const perk = legacy?.selectedPerkId ? PERK_BY_ID.get(legacy.selectedPerkId) : null;
  const allowedPerk = perk && unlockedPerkIds(renown).includes(perk.perkId) ? perk : null;
  const startRelicIds = allowedPerk ? [...allowedPerk.startRelicIds] : [];
  return createRogueliteRecord({
    seed,
    perkId: allowedPerk?.perkId ?? null,
    relicPool: unlockedRelicIds(renown).filter((id) => !startRelicIds.includes(id)),
    startRelicIds,
    seasonId: seasonId === undefined ? seasonIdForSeed(seed) : seasonId,
  });
}
