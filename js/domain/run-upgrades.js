import { cloneValue, freezeDeep, validationFailure, validationSuccess } from "../core/result.js";
import { defineAtomicTransaction, isStableIdentifier } from "../core/transaction.js";
import { getRouteNodeType } from "./route-map.js";
import {
  getIncident,
  hash32,
  incidentEffectsForDay,
  MARKET_DEAL_RULES,
  marketDealIngredientId,
  readRunSeason,
  routeEffectsForDayFromExtensions,
  routeRelicOfferDay,
  readRogueliteState,
  RUN_EFFECT_FIELDS,
  TREASURE_DAYS,
} from "./roguelite.js";

/**
 * 하루 결산이 끝나면 다음 날 준비 단계에서 카드 3장 중 1장을 고른다(노션 기획의 "라운드마다 3택1").
 * 고른 카드는 캠페인 끝까지 쌓이고, 손님 수·인내심·조리 판정 구간·평판 규칙에 바로 반영된다.
 *
 * 상태는 extensions.runUpgrades = { picks: [{ day, cardId }] } 하나뿐이다. 제시되는 3장은
 * campaignId와 날짜, 지금까지 고른 카드로 결정론적으로 다시 계산하므로 따로 저장하지 않는다.
 * 그래서 저장/불러오기를 해도 같은 3장이 나오고, 다시 뽑기로 좋은 카드를 노릴 수 없다.
 */

export const RUN_UPGRADE_COMMAND = Object.freeze({
  PICK: "run-upgrade.pick",
});

export const RUN_UPGRADE_NAMESPACE = "runUpgrades";
export const RUN_UPGRADE_PICK_READ_SET = Object.freeze(["campaign"]);
export const RUN_UPGRADE_PICK_WRITE_SET = Object.freeze(["extensions"]);
export const RUN_UPGRADE_OFFER_SIZE = 3;
export const RUN_UPGRADE_FIRST_PICK_DAY = 2;

export const RUN_UPGRADE_EFFECT = Object.freeze({
  GUEST_COUNT_BONUS: "GUEST_COUNT_BONUS",
  PATIENCE_BONUS_MS: "PATIENCE_BONUS_MS",
  TIMING_WINDOW_BONUS_MS: "TIMING_WINDOW_BONUS_MS",
  VARIETY_LIMIT_BONUS: "VARIETY_LIMIT_BONUS",
  PERFECT_COOK_REPUTATION_BONUS: "PERFECT_COOK_REPUTATION_BONUS",
  SALE_PRICE_BONUS_BP: "SALE_PRICE_BONUS_BP",
  DISH_QUALITY_BONUS: "DISH_QUALITY_BONUS",
  PERFECT_COOK_PRICE_BONUS_BP: "PERFECT_COOK_PRICE_BONUS_BP",
  REPEAT_SALE_PRICE_BONUS_BP: "REPEAT_SALE_PRICE_BONUS_BP",
  SALE_REPUTATION_BONUS: "SALE_REPUTATION_BONUS",
  MARKET_PRICE_BONUS_BP: "MARKET_PRICE_BONUS_BP",
});

/** 카드 희귀도. 일반 카드는 매일, 유물(희귀·전설)은 보물 상자 날(4·8·12일)에만 나온다. */
export const RUN_UPGRADE_RARITY = Object.freeze({
  COMMON: "common",
  RARE: "rare",
  LEGENDARY: "legendary",
});

/** 카드 계열. 같은 계열을 모으면 세트 보너스가 붙는다(전설 카드는 2점). */
export const RUN_UPGRADE_TAG = Object.freeze({
  HALL: "hall",
  KITCHEN: "kitchen",
  LEDGER: "ledger",
});

const E = RUN_UPGRADE_EFFECT;

export const RUN_UPGRADE_CATALOG = freezeDeep([
  {
    cardId: "card.signboard",
    displayName: "소문난 간판",
    description: "매일 손님이 1명 더 와요.",
    rarity: "common",
    tags: ["hall"],
    effect: { type: E.GUEST_COUNT_BONUS, value: 1 },
    maxStacks: 3,
  },
  {
    cardId: "card.warm_tea",
    displayName: "따뜻한 보리차",
    description: "손님이 5초 더 기다려 줘요.",
    rarity: "common",
    tags: ["hall"],
    effect: { type: E.PATIENCE_BONUS_MS, value: 5_000 },
    maxStacks: 3,
  },
  {
    cardId: "card.seasoned_pan",
    displayName: "길든 무쇠 팬",
    description: "조리 타이밍 판정 구간이 0.12초 넓어져요.",
    rarity: "common",
    tags: ["kitchen"],
    effect: { type: E.TIMING_WINDOW_BONUS_MS, value: 120 },
    maxStacks: 2,
  },
  {
    cardId: "card.regular_menu",
    displayName: "단골 메뉴판",
    description: "같은 요리를 하루 1번 더 제값에 팔고 평판도 올라요.",
    rarity: "common",
    tags: ["ledger"],
    effect: { type: E.VARIETY_LIMIT_BONUS, value: 1 },
    maxStacks: 3,
  },
  {
    cardId: "card.chef_pride",
    displayName: "주방장의 자존심",
    description: "완벽하게 조리한 요리를 팔면 평판이 1 더 올라요.",
    rarity: "common",
    tags: ["kitchen"],
    effect: { type: E.PERFECT_COOK_REPUTATION_BONUS, value: 1 },
    maxStacks: 2,
  },
  // --- 일반 카드 2차(계열마다 4장). hooks가 붙은 카드는 그 조건이 맞을 때만 효과가 난다.
  {
    cardId: "card.greeter",
    displayName: "문간 인사",
    description: "매일 처음 3접시는 평판이 1 더 올라요.",
    rarity: "common",
    tags: ["hall"],
    effects: [],
    hooks: [{ label: "하루 첫 3접시", when: { saleIndexBelow: 3 }, effects: [{ type: E.SALE_REPUTATION_BONUS, value: 1 }] }],
    maxStacks: 2,
  },
  {
    cardId: "card.lantern_row",
    displayName: "처마 등불줄",
    description: "한산한 날(쉬어 가는 날·장날)에 지나가던 손님 +1명.",
    rarity: "common",
    tags: ["hall"],
    effects: [],
    hooks: [{
      label: "한산한 날",
      when: { routeTypes: ["rest", "market"] },
      effects: [{ type: E.GUEST_COUNT_BONUS, value: 1 }],
    }],
    maxStacks: 2,
  },
  {
    cardId: "card.prep_board",
    displayName: "손질 도마",
    description: "모든 요리 품질 +5.",
    rarity: "common",
    tags: ["kitchen"],
    effect: { type: E.DISH_QUALITY_BONUS, value: 5 },
    maxStacks: 2,
  },
  {
    cardId: "card.spice_pouch",
    displayName: "향신료 주머니",
    description: "완벽하게 조리한 요리 값 +5%.",
    rarity: "common",
    tags: ["kitchen"],
    effect: { type: E.PERFECT_COOK_PRICE_BONUS_BP, value: 500 },
    maxStacks: 2,
  },
  {
    cardId: "card.tally_sticks",
    displayName: "셈 막대",
    description: "모든 판매가 +2%.",
    rarity: "common",
    tags: ["ledger"],
    effect: { type: E.SALE_PRICE_BONUS_BP, value: 200 },
    maxStacks: 2,
  },
  {
    cardId: "card.bulk_order",
    displayName: "도매 주문서",
    description: "시장 재료값 -5%.",
    rarity: "common",
    tags: ["ledger"],
    effect: { type: E.MARKET_PRICE_BONUS_BP, value: -500 },
    maxStacks: 2,
  },
  {
    cardId: "card.daily_special",
    displayName: "오늘의 특선",
    description: "그날 요리마다 첫 접시를 완벽하게 내면 값 +10%. 메뉴가 넓을수록 좋아요.",
    rarity: "common",
    tags: ["ledger"],
    effects: [],
    hooks: [{
      label: "요리별 첫 접시 완벽 조리",
      when: { firstOfRecipe: true, judgment: "SUCCESS" },
      effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 1_000 }],
    }],
    maxStacks: 2,
  },
  // --- 일반 카드 3차(2026-12-12): 지도 칸 위험, 하루 접시 순서, 버섯·허브, 동네 인심, 판 내내 남는 갈림길과 엮인다.
  {
    cardId: "card.quiet_corner",
    displayName: "조용한 구석자리",
    description: "조용한 날(위험 0: 평범한 영업·장날·정비·보물 상자)에 손님이 4초 더 기다려 줘요. 동네 인심과 같은 날 붙어요.",
    rarity: "common",
    tags: ["hall"],
    effects: [],
    hooks: [{ label: "조용한 날", when: { routeRiskAtMost: 0 }, effects: [{ type: E.PATIENCE_BONUS_MS, value: 4_000 }] }],
    maxStacks: 2,
  },
  {
    cardId: "card.rope_line",
    displayName: "줄 안내 밧줄",
    description: "북적이는 날(위험 2 이상: 축제·평론가·연회·결산)에 손님이 4초 더 기다려 줘요.",
    rarity: "common",
    tags: ["hall"],
    effects: [],
    hooks: [{ label: "북적이는 날", when: { routeRiskAtLeast: 2 }, effects: [{ type: E.PATIENCE_BONUS_MS, value: 4_000 }] }],
    maxStacks: 2,
  },
  {
    cardId: "card.mise_en_place",
    displayName: "밑준비",
    description: "매일 처음 4접시는 요리 품질 +12.",
    rarity: "common",
    tags: ["kitchen"],
    effects: [],
    hooks: [{ label: "하루 첫 4접시", when: { saleIndexBelow: 4 }, effects: [{ type: E.DISH_QUALITY_BONUS, value: 12 }] }],
    maxStacks: 2,
  },
  {
    cardId: "card.forager_basket",
    displayName: "채집 바구니",
    description: "버섯·허브(동굴 버섯·별빛 허브)가 든 요리 값 +3%, 그 재료 시장값 -8%.",
    rarity: "common",
    tags: ["kitchen"],
    effects: [],
    hooks: [
      { label: "버섯·허브 요리", when: { dishIngredients: ["ingredient.cave_mushroom", "ingredient.glow_herb"] },
        effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 300 }] },
      { label: "버섯·허브 재료", when: { marketIngredients: ["ingredient.cave_mushroom", "ingredient.glow_herb"] },
        effects: [{ type: E.MARKET_PRICE_BONUS_BP, value: -800 }] },
    ],
    maxStacks: 2,
  },
  {
    cardId: "card.goodwill_jar",
    displayName: "인심 저금통",
    description: "동네 인심이 붙은 날은 모든 접시 값 +6% (인심의 첫 8접시 값과 따로 더해져요).",
    rarity: "common",
    tags: ["ledger"],
    effects: [],
    hooks: [{ label: "동네 인심 날", when: { catchUpToday: true }, effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 600 }] }],
    maxStacks: 2,
  },
  {
    cardId: "card.night_ledger",
    displayName: "야간 장부",
    description: "하루 9번째 접시부터 값 +6%. 도전 단계의 길드 몫을 조금 메워요.",
    rarity: "common",
    tags: ["ledger"],
    effects: [],
    hooks: [{ label: "9번째 접시부터", when: { saleIndexAtLeast: 8 }, effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 600 }] }],
    maxStacks: 2,
  },
  {
    cardId: "card.signed_contract",
    displayName: "도장 찍힌 계약서",
    description: "판 끝까지 남는 갈림길 선택을 하나 고를 때마다 판매가 +1.5% (최대 3번).",
    rarity: "common",
    tags: ["ledger"],
    effects: [],
    hooks: [{ label: "남는 갈림길마다", per: { lastingIncidents: true }, cap: 3, effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 150 }] }],
    maxStacks: 1,
  },
  // --- 유물: 한 판에 1장씩. 명성 해금 트랙(roguelite.js)이 이번 판 풀에 넣는다.
  {
    cardId: "relic.brass_bell",
    displayName: "황동 초인종",
    description: "손님 +2명. 대신 손님이 3초 덜 기다려요.",
    rarity: "rare",
    tags: ["hall"],
    effects: [{ type: E.GUEST_COUNT_BONUS, value: 2 }, { type: E.PATIENCE_BONUS_MS, value: -3_000 }],
    maxStacks: 1,
  },
  {
    cardId: "relic.spice_rack",
    displayName: "향신료 선반",
    description: "모든 요리 품질 +8. 등급이 오르면 값도 올라요.",
    rarity: "rare",
    tags: ["kitchen"],
    effects: [{ type: E.DISH_QUALITY_BONUS, value: 8 }],
    maxStacks: 1,
  },
  {
    cardId: "relic.price_board",
    displayName: "칠판 메뉴판",
    description: "모든 판매가 +3%.",
    rarity: "rare",
    tags: ["ledger"],
    effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 300 }],
    maxStacks: 1,
  },
  {
    cardId: "relic.hourglass",
    displayName: "모래시계",
    description: "조리 타이밍 판정 구간이 0.15초 넓어져요.",
    rarity: "rare",
    tags: ["kitchen"],
    effects: [{ type: E.TIMING_WINDOW_BONUS_MS, value: 150 }],
    maxStacks: 1,
  },
  {
    cardId: "relic.lucky_coin",
    displayName: "행운의 동전",
    description: "질린 요리도 값의 60% 대신 80%를 받아요.",
    rarity: "rare",
    tags: ["ledger"],
    effects: [{ type: E.REPEAT_SALE_PRICE_BONUS_BP, value: 2_000 }],
    maxStacks: 1,
  },
  {
    cardId: "relic.tavern_songbook",
    displayName: "선술집 노래책",
    description: "손님이 8초 더 기다려 줘요.",
    rarity: "rare",
    tags: ["hall"],
    effects: [{ type: E.PATIENCE_BONUS_MS, value: 8_000 }],
    maxStacks: 1,
  },
  {
    cardId: "relic.golden_ladle",
    displayName: "황금 국자",
    description: "완벽하게 조리한 요리 값 +10%.",
    rarity: "legendary",
    tags: ["kitchen"],
    effects: [{ type: E.PERFECT_COOK_PRICE_BONUS_BP, value: 1_000 }],
    maxStacks: 1,
  },
  {
    cardId: "relic.kings_ledger",
    displayName: "왕의 장부",
    description: "같은 요리를 하루 1번 더 제값에 팔고, 모든 판매가 +2%.",
    rarity: "legendary",
    tags: ["ledger"],
    effects: [{ type: E.VARIETY_LIMIT_BONUS, value: 1 }, { type: E.SALE_PRICE_BONUS_BP, value: 200 }],
    maxStacks: 1,
  },
  {
    cardId: "relic.adventurer_banner",
    displayName: "모험가 깃발",
    description: "손님 +3명. 대신 손님이 4초 덜 기다려요.",
    rarity: "legendary",
    tags: ["hall"],
    effects: [{ type: E.GUEST_COUNT_BONUS, value: 3 }, { type: E.PATIENCE_BONUS_MS, value: -4_000 }],
    maxStacks: 1,
  },
  {
    cardId: "relic.dragon_ember",
    displayName: "용의 화로 불씨",
    description: "완벽 조리 평판 +1, 모든 요리 품질 +10.",
    rarity: "legendary",
    tags: ["kitchen"],
    effects: [{ type: E.PERFECT_COOK_REPUTATION_BONUS, value: 1 }, { type: E.DISH_QUALITY_BONUS, value: 10 }],
    maxStacks: 1,
  },
  // --- 유물 2차(2026-12-12): 지도 칸·계열 점수·재료 맛·날짜·빚과 엮이는 조건부 유물. 몇몇은 대가가 있다.
  // 홀
  {
    cardId: "relic.festival_lanterns",
    displayName: "축제 등불",
    description: "축제 러시·길드 단체 예약·결산의 날에 인내심 +5초, 판매가 +4%.",
    rarity: "rare",
    tags: ["hall"],
    effects: [],
    hooks: [{
      label: "축제·단체·결산 날",
      when: { routeTypes: ["festival", "guild", "boss"] },
      effects: [{ type: E.PATIENCE_BONUS_MS, value: 5_000 }, { type: E.SALE_PRICE_BONUS_BP, value: 400 }],
    }],
    maxStacks: 1,
  },
  {
    cardId: "relic.wide_awning",
    displayName: "넓은 차양",
    description: "정비하는 날과 소문 칸에서 손님 +2명, 인내심 +2초.",
    rarity: "rare",
    tags: ["hall"],
    effects: [],
    hooks: [{
      label: "정비·소문 날",
      when: { routeTypes: ["rest", "event"] },
      effects: [{ type: E.GUEST_COUNT_BONUS, value: 2 }, { type: E.PATIENCE_BONUS_MS, value: 2_000 }],
    }],
    maxStacks: 1,
  },
  {
    cardId: "relic.gossip_jar",
    displayName: "소문 항아리",
    description: "지금까지 겪은 갈림길 사건마다 인내심 +1.5초(최대 6번). 사건이 있는 날은 손님 +1명.",
    rarity: "rare",
    tags: ["hall"],
    effects: [],
    hooks: [
      { label: "겪은 사건마다", per: { incidentsTaken: true }, cap: 6, effects: [{ type: E.PATIENCE_BONUS_MS, value: 1_500 }] },
      { label: "사건이 있는 날", when: { incidentToday: true }, effects: [{ type: E.GUEST_COUNT_BONUS, value: 1 }] },
    ],
    maxStacks: 1,
  },
  {
    cardId: "relic.regulars_board",
    displayName: "단골 게시판",
    description: "홀 점수 1점마다 인내심 +1초(최대 8초). 홀 6점부터 손님 +1명.",
    rarity: "rare",
    tags: ["hall"],
    effects: [],
    hooks: [
      { label: "홀 점수마다", per: { tagPoints: "hall" }, cap: 8, effects: [{ type: E.PATIENCE_BONUS_MS, value: 1_000 }] },
      { label: "홀 6점부터", when: { tagPointsAtLeast: { tag: "hall", points: 6 } }, effects: [{ type: E.GUEST_COUNT_BONUS, value: 1 }] },
    ],
    maxStacks: 1,
  },
  {
    cardId: "relic.early_kettle",
    displayName: "새벽 주전자",
    description: "7일차까지 손님 +1명, 인내심 +3초. 그 뒤로는 효과가 없어요.",
    rarity: "rare",
    tags: ["hall"],
    effects: [],
    hooks: [{
      label: "7일차까지",
      when: { dayAtMost: 7 },
      effects: [{ type: E.GUEST_COUNT_BONUS, value: 1 }, { type: E.PATIENCE_BONUS_MS, value: 3_000 }],
    }],
    maxStacks: 1,
  },
  {
    cardId: "relic.mimic_chest",
    displayName: "배고픈 미믹 상자",
    description: "손님 +3명. 대신 미믹이 좋은 재료를 먹어 요리 품질 -10.",
    rarity: "legendary",
    tags: ["hall"],
    effects: [
      { type: E.GUEST_COUNT_BONUS, value: 3 },
      { type: E.DISH_QUALITY_BONUS, value: -10 },
    ],
    maxStacks: 1,
  },
  // 주방
  {
    cardId: "relic.honey_crock",
    displayName: "꿀단지",
    description: "단맛 재료(슬라임 젤리·달빛 당근)가 든 요리 값 +6%, 그 재료 시장값 -10%.",
    rarity: "rare",
    tags: ["kitchen"],
    effects: [],
    hooks: [
      { label: "단맛 요리", when: { dishIngredients: ["ingredient.slime_gel", "ingredient.moonroot"] },
        effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 600 }] },
      { label: "단맛 재료", when: { marketIngredients: ["ingredient.slime_gel", "ingredient.moonroot"] },
        effects: [{ type: E.MARKET_PRICE_BONUS_BP, value: -1_000 }] },
    ],
    maxStacks: 1,
  },
  {
    cardId: "relic.pepper_mill",
    displayName: "후추 분쇄기",
    description: "매운 재료(늪지 양파·화염 도마뱀 고기)가 든 요리 품질 +15, 완벽 조리 평판 +1.",
    rarity: "rare",
    tags: ["kitchen"],
    effects: [],
    hooks: [{
      label: "매운 요리",
      when: { dishIngredients: ["ingredient.ember_pepper", "ingredient.griffin_egg"] },
      effects: [{ type: E.DISH_QUALITY_BONUS, value: 15 }, { type: E.PERFECT_COOK_REPUTATION_BONUS, value: 1 }],
    }],
    maxStacks: 1,
  },
  {
    cardId: "relic.brine_barrel",
    displayName: "소금물 통",
    description: "짠 재료(소금 수정·서리 멧돼지 고기)가 든 요리 품질 +10, 그 재료 시장값 -15%.",
    rarity: "rare",
    tags: ["kitchen"],
    effects: [],
    hooks: [
      { label: "짠 요리", when: { dishIngredients: ["ingredient.crystal_salt", "ingredient.moss_cheese"] },
        effects: [{ type: E.DISH_QUALITY_BONUS, value: 10 }] },
      { label: "짠 재료", when: { marketIngredients: ["ingredient.crystal_salt", "ingredient.moss_cheese"] },
        effects: [{ type: E.MARKET_PRICE_BONUS_BP, value: -1_500 }] },
    ],
    maxStacks: 1,
  },
  {
    cardId: "relic.ferment_jar",
    displayName: "발효 항아리",
    description: "신맛·쓴맛 재료(산성 열매·해독초)가 든 요리 값 +3%, 질린 뒤에도 값 +10%p.",
    rarity: "rare",
    tags: ["kitchen"],
    effects: [],
    hooks: [{
      label: "신맛·쓴맛 요리",
      when: { dishIngredients: ["ingredient.mimic_bean", "ingredient.stonegrain"] },
      effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 300 }, { type: E.REPEAT_SALE_PRICE_BONUS_BP, value: 1_000 }],
    }],
    maxStacks: 1,
  },
  {
    cardId: "relic.copper_pots",
    displayName: "구리 냄비 세트",
    description: "주방 점수 1점마다 조리 타이밍 구간 +0.02초(최대 0.16초).",
    rarity: "rare",
    tags: ["kitchen"],
    effects: [],
    hooks: [{ label: "주방 점수마다", per: { tagPoints: "kitchen" }, cap: 8, effects: [{ type: E.TIMING_WINDOW_BONUS_MS, value: 20 }] }],
    maxStacks: 1,
  },
  {
    cardId: "relic.gilded_cloche",
    displayName: "금빛 덮개",
    description: "미식 평론가·원정대 연회 날 완벽 조리 값 +15%, 요리 품질 +10.",
    rarity: "rare",
    tags: ["kitchen"],
    effects: [],
    hooks: [{
      label: "평론가·연회 날",
      when: { routeTypes: ["critic", "elite"] },
      effects: [{ type: E.PERFECT_COOK_PRICE_BONUS_BP, value: 1_500 }, { type: E.DISH_QUALITY_BONUS, value: 10 }],
    }],
    maxStacks: 1,
  },
  {
    cardId: "relic.demon_cleaver",
    displayName: "마검 식칼",
    description: "완벽하게 조리한 요리 값 +15%. 대신 그냥 조리한 요리는 값 -15%.",
    rarity: "legendary",
    tags: ["kitchen"],
    effects: [{ type: E.PERFECT_COOK_PRICE_BONUS_BP, value: 1_500 }],
    hooks: [{ label: "보통 조리", when: { judgment: "NORMAL" }, effects: [{ type: E.SALE_PRICE_BONUS_BP, value: -1_500 }] }],
    maxStacks: 1,
  },
  // 장부
  {
    cardId: "relic.moneylender_seal",
    displayName: "사채업자 도장",
    description: "빚이 1200G 이상 남아 있으면 판매가 +3%. 연체 중이면 판매가 -10%.",
    rarity: "rare",
    tags: ["ledger"],
    effects: [],
    hooks: [
      { label: "빚 1200G 이상", when: { debtAtLeast: 1_200 }, effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 300 }] },
      { label: "연체 중", when: { inArrears: true }, effects: [{ type: E.SALE_PRICE_BONUS_BP, value: -1_000 }] },
    ],
    maxStacks: 1,
  },
  {
    cardId: "relic.paid_stamp",
    displayName: "완납 도장",
    description: "빚을 다 갚은 뒤로 판매가 +5%, 판매마다 평판 +1.",
    rarity: "rare",
    tags: ["ledger"],
    effects: [],
    hooks: [{
      label: "빚을 다 갚은 뒤",
      when: { debtCleared: true },
      effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 500 }, { type: E.SALE_REPUTATION_BONUS, value: 1 }],
    }],
    maxStacks: 1,
  },
  {
    cardId: "relic.abacus",
    displayName: "주판",
    description: "장부 점수 2점마다 판매가 +1.5%(최대 6%).",
    rarity: "rare",
    tags: ["ledger"],
    effects: [],
    hooks: [{ label: "장부 2점마다", per: { tagPoints: "ledger" }, every: 2, cap: 4, effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 150 }] }],
    maxStacks: 1,
  },
  {
    cardId: "relic.haggler_scales",
    displayName: "흥정 저울",
    description: "장날 시장 할인이 10%p 더 커져요. 지금까지 지난 장날마다 판매가 +1%(최대 5%).",
    rarity: "rare",
    tags: ["ledger"],
    effects: [],
    hooks: [
      { label: "장날", when: { routeTypes: ["market"] }, effects: [{ type: E.MARKET_PRICE_BONUS_BP, value: -1_000 }] },
      { label: "지난 장날마다", per: { routeTaken: ["market"] }, cap: 5, effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 100 }] },
    ],
    maxStacks: 1,
  },
  {
    cardId: "relic.tasting_menu",
    displayName: "시식 메뉴판",
    description: "그날 요리마다 첫 접시는 값 +6%, 평판 +1. 메뉴를 넓게 쓸수록 좋아요.",
    rarity: "rare",
    tags: ["ledger"],
    effects: [],
    hooks: [{
      label: "요리별 첫 접시",
      when: { firstOfRecipe: true },
      effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 600 }, { type: E.SALE_REPUTATION_BONUS, value: 1 }],
    }],
    maxStacks: 1,
  },
  {
    cardId: "relic.bottomless_pot",
    displayName: "끝없는 솥",
    description: "같은 요리를 하루 2번 더 제값에 팔아요. 대신 요리 품질 -20.",
    rarity: "legendary",
    tags: ["ledger"],
    effects: [{ type: E.VARIETY_LIMIT_BONUS, value: 2 }, { type: E.DISH_QUALITY_BONUS, value: -20 }],
    maxStacks: 1,
  },
  {
    cardId: "relic.mercenary_tab",
    displayName: "용병 외상장부",
    description: "판매가 -3%. 대신 원정대 연회·축제 러시·결산의 날에는 판매가가 12% 더 올라요(합쳐서 +9%).",
    rarity: "legendary",
    tags: ["ledger"],
    effects: [{ type: E.SALE_PRICE_BONUS_BP, value: -300 }],
    hooks: [{ label: "연회·축제·결산 날", when: { routeTypes: ["elite", "festival", "boss"] }, effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 1_200 }] }],
    maxStacks: 1,
  },
  {
    cardId: "relic.harvest_charm",
    displayName: "수확달 부적",
    description: "판매가 -4%. 대신 10일차부터는 판매가가 10% 더 오르고 손님 +1명(합쳐서 +6%).",
    rarity: "legendary",
    tags: ["ledger"],
    effects: [{ type: E.SALE_PRICE_BONUS_BP, value: -400 }],
    hooks: [{
      label: "10일차부터",
      when: { dayAtLeast: 10 },
      effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 1_000 }, { type: E.GUEST_COUNT_BONUS, value: 1 }],
    }],
    maxStacks: 1,
  },
  // --- 유물 3차(2026-12-12): 한 계열에 몰아 담기(문장 셋), 동네 인심·길드 몫·빚·지도 위험과 엮이는 유물.
  {
    cardId: "relic.hall_crest",
    displayName: "홀 문장 깃발",
    description: "홀 점수가 5점 이상이고 다른 두 계열보다 높으면 손님 +1명, 인내심 +3초.",
    rarity: "rare",
    tags: ["hall"],
    effects: [],
    hooks: [{ label: "홀이 앞설 때", when: { tagLeads: { tag: "hall", points: 5 } },
      effects: [{ type: E.GUEST_COUNT_BONUS, value: 1 }, { type: E.PATIENCE_BONUS_MS, value: 3_000 }] }],
    maxStacks: 1,
  },
  {
    cardId: "relic.kitchen_crest",
    displayName: "주방 문장 앞치마",
    description: "주방 점수가 5점 이상이고 다른 두 계열보다 높으면 완벽 조리 값 +8%, 타이밍 구간 +0.04초.",
    rarity: "rare",
    tags: ["kitchen"],
    effects: [],
    hooks: [{ label: "주방이 앞설 때", when: { tagLeads: { tag: "kitchen", points: 5 } },
      effects: [{ type: E.PERFECT_COOK_PRICE_BONUS_BP, value: 800 }, { type: E.TIMING_WINDOW_BONUS_MS, value: 40 }] }],
    maxStacks: 1,
  },
  {
    cardId: "relic.ledger_crest",
    displayName: "장부 문장 인장",
    description: "장부 점수가 5점 이상이고 다른 두 계열보다 높으면 판매가 +5%.",
    rarity: "rare",
    tags: ["ledger"],
    effects: [],
    hooks: [{ label: "장부가 앞설 때", when: { tagLeads: { tag: "ledger", points: 5 } },
      effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 500 }] }],
    maxStacks: 1,
  },
  {
    cardId: "relic.neighbor_pot",
    displayName: "이웃의 냄비",
    description: "조용한 날 인내심 +2초. 동네 인심이 붙은 날은 모든 접시 값 +8%, 판매마다 평판 +1.",
    rarity: "rare",
    tags: ["hall"],
    effects: [],
    hooks: [
      { label: "조용한 날", when: { routeRiskAtMost: 0 }, effects: [{ type: E.PATIENCE_BONUS_MS, value: 2_000 }] },
      { label: "동네 인심 날", when: { catchUpToday: true },
        effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 800 }, { type: E.SALE_REPUTATION_BONUS, value: 1 }] },
    ],
    maxStacks: 1,
  },
  {
    cardId: "relic.guild_charter",
    displayName: "길드 면허장",
    description: "하루 9번째 접시부터 값 +4%. 그 접시에 도전 단계의 길드 몫이 붙으면 7% 더.",
    rarity: "rare",
    tags: ["ledger"],
    effects: [],
    hooks: [
      { label: "9번째 접시부터", when: { saleIndexAtLeast: 8 }, effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 400 }] },
      { label: "길드 몫 접시", when: { guildLevied: true }, effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 700 }] },
    ],
    maxStacks: 1,
  },
  {
    cardId: "relic.trophy_wall",
    displayName: "전리품 벽",
    description: "축제·평론가·연회·결산 칸을 지날 때마다 인내심 +1초(최대 6초). 북적이는 날(위험 2 이상)은 판매가 +3%.",
    rarity: "rare",
    tags: ["hall"],
    effects: [],
    hooks: [
      { label: "지난 북적이는 날마다", per: { routeTaken: ["festival", "critic", "elite", "boss"] }, cap: 6,
        effects: [{ type: E.PATIENCE_BONUS_MS, value: 1_000 }] },
      { label: "북적이는 날", when: { routeRiskAtLeast: 2 }, effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 300 }] },
    ],
    maxStacks: 1,
  },
  {
    cardId: "relic.debtors_gambit",
    displayName: "빚쟁이의 배짱",
    description: "빚이 2000G 이상 남아 있으면 판매가 +8%. 빚이 2000G 밑으로 내려가면 판매가 -4%. 빚을 언제 갚을지가 승부예요.",
    rarity: "legendary",
    tags: ["ledger"],
    effects: [],
    hooks: [
      { label: "빚 2000G 이상", when: { debtAtLeast: 2_000 }, effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 800 }] },
      { label: "빚 2000G 밑", when: { debtBelow: 2_000 }, effects: [{ type: E.SALE_PRICE_BONUS_BP, value: -400 }] },
    ],
    maxStacks: 1,
  },
  {
    cardId: "relic.ember_hearth",
    displayName: "잔불 화덕",
    description: "조용한 날(위험 0) 요리 품질 +12, 완벽 조리 값 +12%. 대신 북적이는 날(위험 2 이상)은 인내심 -4초.",
    rarity: "legendary",
    tags: ["kitchen"],
    effects: [],
    hooks: [
      { label: "조용한 날", when: { routeRiskAtMost: 0 },
        effects: [{ type: E.DISH_QUALITY_BONUS, value: 12 }, { type: E.PERFECT_COOK_PRICE_BONUS_BP, value: 1_200 }] },
      { label: "북적이는 날", when: { routeRiskAtLeast: 2 }, effects: [{ type: E.PATIENCE_BONUS_MS, value: -4_000 }] },
    ],
    maxStacks: 1,
  },
]);

/**
 * 계열 세트 보너스. 계열 점수 = 그 계열 카드 장수(전설은 2점). 단계는 누적된다(7점이면 둘 다).
 */
export const RUN_UPGRADE_SET_BONUSES = freezeDeep([
  { tag: "hall", points: 4, description: "홀 세트: 인내심 +2초", effects: [{ type: E.PATIENCE_BONUS_MS, value: 2_000 }] },
  { tag: "hall", points: 7, description: "홀 세트: 손님 +1명", effects: [{ type: E.GUEST_COUNT_BONUS, value: 1 }] },
  { tag: "kitchen", points: 4, description: "주방 세트: 타이밍 구간 +0.04초", effects: [{ type: E.TIMING_WINDOW_BONUS_MS, value: 40 }] },
  { tag: "kitchen", points: 7, description: "주방 세트: 완벽 조리 평판 +1", effects: [{ type: E.PERFECT_COOK_REPUTATION_BONUS, value: 1 }] },
  { tag: "ledger", points: 4, description: "장부 세트: 판매가 +4%", effects: [{ type: E.SALE_PRICE_BONUS_BP, value: 400 }] },
  { tag: "ledger", points: 7, description: "장부 세트: 질린 요리 값 +10%p", effects: [{ type: E.REPEAT_SALE_PRICE_BONUS_BP, value: 1_000 }] },
]);

const CARD_BY_ID = new Map(RUN_UPGRADE_CATALOG.map((card) => [card.cardId, card]));
const HOOKED_CARDS = RUN_UPGRADE_CATALOG.filter((card) => Array.isArray(card.hooks) && card.hooks.length > 0);
export const RELIC_IDS = Object.freeze(RUN_UPGRADE_CATALOG.filter((card) => card.rarity !== "common").map((card) => card.cardId));
const RELIC_ID_SET = new Set(RELIC_IDS);

export function getRunUpgradeCard(cardId) {
  return CARD_BY_ID.get(cardId) ?? null;
}

/** 카드 효과 목록. 일반 카드는 effect 하나, 유물은 effects 여러 개. */
export function cardEffects(card) {
  return card.effects ?? [card.effect];
}

export const ZERO_RUN_UPGRADE_EFFECTS = freezeDeep(Object.fromEntries(RUN_EFFECT_FIELDS.map((field) => [field, 0])));

const EFFECT_FIELD = Object.freeze({
  [E.GUEST_COUNT_BONUS]: "guestCountBonus",
  [E.PATIENCE_BONUS_MS]: "patienceBonusMs",
  [E.TIMING_WINDOW_BONUS_MS]: "timingWindowBonusMs",
  [E.VARIETY_LIMIT_BONUS]: "varietyLimitBonus",
  [E.PERFECT_COOK_REPUTATION_BONUS]: "perfectCookReputationBonus",
  [E.SALE_PRICE_BONUS_BP]: "salePriceBonusBp",
  [E.DISH_QUALITY_BONUS]: "dishQualityBonus",
  [E.PERFECT_COOK_PRICE_BONUS_BP]: "perfectCookPriceBonusBp",
  [E.REPEAT_SALE_PRICE_BONUS_BP]: "repeatSalePriceBonusBp",
  [E.SALE_REPUTATION_BONUS]: "saleReputationBonus",
  [E.MARKET_PRICE_BONUS_BP]: "marketPriceBonusBp",
});

const MESSAGE_BY_CODE = Object.freeze({
  INVALID_RUN_UPGRADE_STATE: "업그레이드 카드 기록이 올바르지 않습니다.",
  INVALID_RUN_UPGRADE_PAYLOAD: "업그레이드 카드 선택 요청이 올바르지 않습니다.",
  RUN_UPGRADE_DAY_MISMATCH: "오늘 날짜의 카드만 고를 수 있습니다.",
  RUN_UPGRADE_NOT_AVAILABLE_TODAY: "오늘은 고를 카드가 없습니다.",
  RUN_UPGRADE_ALREADY_PICKED: "오늘 카드는 이미 골랐습니다.",
  RUN_UPGRADE_NOT_OFFERED: "제시된 카드 중에서만 고를 수 있습니다.",
  RUN_UPGRADE_POSTCONDITION_FAILED: "업그레이드 카드 선택 결과가 계획과 다릅니다.",
});

function failure(code, details = undefined) {
  return validationFailure(code, [], {
    message: MESSAGE_BY_CODE[code] ?? "업그레이드 카드 처리에 실패했습니다.",
    ...(details && typeof details === "object" ? details : {}),
  });
}

function success(plan) {
  return Object.freeze({ ok: true, plan: freezeDeep(plan) });
}

function isPlainRecord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function equivalent(left, right) {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((value, index) => equivalent(value, right[index]));
  }
  if (left && right && typeof left === "object" && typeof right === "object") {
    const leftKeys = Object.keys(left).sort();
    const rightKeys = Object.keys(right).sort();
    return leftKeys.length === rightKeys.length &&
      leftKeys.every((key, index) => key === rightKeys[index] && equivalent(left[key], right[key]));
  }
  return false;
}

/** extensions 슬라이스가 없거나 카드 기록이 없으면 빈 기록으로 본다(예전 저장 파일 호환). */
export function readRunUpgradeState(extensions) {
  const state = isPlainRecord(extensions) ? extensions[RUN_UPGRADE_NAMESPACE] : undefined;
  return state === undefined ? { picks: [] } : state;
}

export function validateRunUpgradeState(state) {
  if (!isPlainRecord(state) || !Array.isArray(state.picks)) return failure("INVALID_RUN_UPGRADE_STATE");
  const days = new Set();
  const stacks = new Map();
  for (let index = 0; index < state.picks.length; index += 1) {
    const pick = state.picks[index];
    if (!isPlainRecord(pick) || !Number.isSafeInteger(pick.day) ||
        pick.day < RUN_UPGRADE_FIRST_PICK_DAY || pick.day > 14 || !CARD_BY_ID.has(pick.cardId) ||
        days.has(pick.day) || (index > 0 && state.picks[index - 1].day >= pick.day)) {
      return failure("INVALID_RUN_UPGRADE_STATE", { index });
    }
    days.add(pick.day);
    const count = (stacks.get(pick.cardId) ?? 0) + 1;
    if (count > CARD_BY_ID.get(pick.cardId).maxStacks) {
      return failure("INVALID_RUN_UPGRADE_STATE", { index, cardId: pick.cardId });
    }
    stacks.set(pick.cardId, count);
  }
  return validationSuccess();
}

const ZERO_STACKS = Object.freeze(Object.fromEntries(RUN_UPGRADE_CATALOG.map((card) => [card.cardId, 0])));

export function countRunUpgradeStacks(state) {
  const stacks = { ...ZERO_STACKS };
  for (const pick of state.picks) stacks[pick.cardId] += 1;
  return stacks;
}

/** 판 시작 특전으로 들고 시작한 유물(extensions.roguelite.startRelicIds). 모르는 ID는 무시한다. */
function startRelicIds(extensions) {
  const list = readRogueliteState(extensions).startRelicIds;
  return Array.isArray(list) ? list.filter((id) => RELIC_ID_SET.has(id)) : [];
}

/** 이번 판에 보물 상자 날 나올 수 있는 유물(extensions.roguelite.relicPool). 예전 저장은 빈 풀. */
export function readRelicPool(extensions) {
  const list = readRogueliteState(extensions).relicPool;
  return Array.isArray(list) ? list.filter((id) => RELIC_ID_SET.has(id)) : [];
}

/** 보유 카드(고른 카드 + 들고 시작한 유물)의 장수. */
function ownedStacks(extensions) {
  const state = readRunUpgradeState(extensions);
  const stacks = validateRunUpgradeState(state).ok ? countRunUpgradeStacks(state) : countRunUpgradeStacks({ picks: [] });
  for (const relicId of startRelicIds(extensions)) stacks[relicId] = Math.max(stacks[relicId], 1);
  return stacks;
}

/** 계열 점수: 카드 장수, 전설은 장당 2점. */
export function countTagPoints(stacks) {
  const points = { hall: 0, kitchen: 0, ledger: 0 };
  for (const cardId in stacks) {
    const count = stacks[cardId];
    if (!count) continue;
    const card = CARD_BY_ID.get(cardId);
    if (!card) continue;
    for (const tag of card.tags) points[tag] += count * (card.rarity === "legendary" ? 2 : 1);
  }
  return points;
}

export function activeSetBonuses(stacks, points = countTagPoints(stacks)) {
  return RUN_UPGRADE_SET_BONUSES.filter((bonus) => points[bonus.tag] >= bonus.points);
}

/**
 * 카드·유물의 조건부 효과(hooks). 조건이 무엇을 보느냐에 따라 세 범위로 나뉜다.
 *   - 하루(day): 오늘 고른 지도 칸, 날짜, 계열 점수, 오늘 사건 여부. aggregateRunUpgradeEffects가 더한다.
 *   - 판매(sale): 이번 접시의 재료, 오늘 그 요리 몇 번째, 조리 판정, 오늘 몇 번째 접시, 빚·연체.
 *     saleRunUpgradeEffects가 판매 command 안에서 더한다(가격·평판·품질 필드만).
 *   - 시장(market): 사는 재료. marketPriceBonusBpForIngredient가 더한다(시장값 필드만).
 * per를 주면 효과에 개수(계열 점수, 지난 지도 칸 수, 겪은 사건 수, 가진 유물 수)를 곱한다(every개마다 1번, cap까지).
 * 일반 카드를 여러 장 가지면 장수만큼 곱한다.
 */
export const HOOK_DAY_KEYS = Object.freeze([
  "routeTypes", "dayAtLeast", "dayAtMost", "tagPointsAtLeast", "incidentToday",
  // 3차: 오늘 칸의 위험 눈금(0~3), 한 계열이 다른 두 계열보다 앞서 있는가.
  "routeRiskAtLeast", "routeRiskAtMost", "tagLeads",
]);
export const HOOK_SALE_KEYS = Object.freeze([
  "dishIngredients", "firstOfRecipe", "judgment", "debtAtLeast", "debtCleared", "inArrears", "saleIndexBelow",
  // 3차: 오늘 몇 번째 접시부터, 빚이 얼마 밑인가, 오늘 동네 인심이 붙었나(catch-up.js), 이 접시에 길드 몫이 붙나(challenge.js).
  "saleIndexAtLeast", "debtBelow", "catchUpToday", "guildLevied",
  // r12: 이 재료가 하나도 안 든 요리(이번 철 "흉년·가뭄").
  "dishLacksIngredients",
]);
export const HOOK_MARKET_KEYS = Object.freeze(["marketIngredients"]);
export const HOOK_PER_KEYS = Object.freeze(["tagPoints", "routeTaken", "incidentsTaken", "relicsOwned", "lastingIncidents"]);
/** 판매·시장 범위 hook이 바꿀 수 있는 필드. */
export const HOOK_SALE_FIELDS = Object.freeze([
  "salePriceBonusBp", "dishQualityBonus", "perfectCookPriceBonusBp", "repeatSalePriceBonusBp",
  "saleReputationBonus", "perfectCookReputationBonus", "varietyLimitBonus",
]);
export const HOOK_MARKET_FIELDS = Object.freeze(["marketPriceBonusBp"]);

export function hookScope(hook) {
  const keys = Object.keys(hook?.when ?? {});
  if (keys.some((key) => HOOK_MARKET_KEYS.includes(key))) return "market";
  if (keys.some((key) => HOOK_SALE_KEYS.includes(key))) return "sale";
  return "day";
}

/** 하루 효과 계산에 필요한 판 상황. day가 없으면 날짜·지도·사건 조건은 맞지 않는 것으로 본다. */
function runContext(extensions, day) {
  const stacks = ownedStacks(extensions);
  const rogue = readRogueliteState(extensions);
  const knownDay = Number.isSafeInteger(day);
  const routePicks = knownDay && Array.isArray(rogue.routePicks)
    ? rogue.routePicks.filter((entry) => entry?.day <= day) : [];
  const incidents = knownDay && Array.isArray(rogue.incidents)
    ? rogue.incidents.filter((entry) => entry?.day <= day) : [];
  const todayRouteType = routePicks.find((entry) => entry.day === day)?.type ?? null;
  return {
    day: knownDay ? day : null,
    stacks,
    tagPoints: countTagPoints(stacks),
    todayRouteType,
    // 오늘 칸의 위험 눈금. 칸을 고르지 않은 날(1일차, 예전 저장)은 null이라 위험 조건이 맞지 않는다.
    todayRouteRisk: todayRouteType ? getRouteNodeType(todayRouteType)?.risk ?? null : null,
    lastingIncidents: incidents.filter((entry) =>
      getIncident(entry?.incidentId)?.options.find((option) => option.optionId === entry.optionId)?.lastingEffects).length,
    routePicks,
    incidents,
    relicsOwned: RELIC_IDS.filter((id) => stacks[id] > 0).length,
    hooked: [
      ...HOOKED_CARDS.filter((card) => stacks[card.cardId] > 0).map((card) => ({ card, count: stacks[card.cardId] })),
      ...runRuleHooks(extensions, knownDay ? day : null),
    ],
  };
}

/**
 * r12: 카드가 아닌 판 규칙의 조건부 효과. 이번 철(roguelite.js SEASON_CATALOG)의 hooks와 장날 특가 재료 하나.
 * 카드 hook과 같은 모양이라 같은 계산(addHookEffects)을 거친다. 보유 카드 목록(ownedCardActivity)에는 끼지 않는다.
 */
function runRuleHooks(extensions, day) {
  const out = [];
  const season = readRunSeason(extensions);
  if (season?.hooks?.length) out.push({ card: season, count: 1 });
  const dealId = day === null ? null : marketDealIngredientId(extensions, day);
  if (dealId) {
    out.push({ card: { cardId: "rule.market_deal", hooks: [{ label: "장날 특가", when: { routeTypes: ["market"], marketIngredients: [dealId] },
      effects: [{ type: E.MARKET_PRICE_BONUS_BP, value: MARKET_DEAL_RULES.discountBp }] }] }, count: 1 });
  }
  return out;
}

function dayConditionHolds(when, ctx) {
  if (when.routeTypes && !when.routeTypes.includes(ctx.todayRouteType)) return false;
  if (when.dayAtLeast !== undefined && !(ctx.day !== null && ctx.day >= when.dayAtLeast)) return false;
  if (when.dayAtMost !== undefined && !(ctx.day !== null && ctx.day <= when.dayAtMost)) return false;
  if (when.tagPointsAtLeast && (ctx.tagPoints[when.tagPointsAtLeast.tag] ?? 0) < when.tagPointsAtLeast.points) return false;
  if (when.incidentToday && !ctx.incidents.some((entry) => entry.day === ctx.day)) return false;
  if (when.routeRiskAtLeast !== undefined && !(ctx.todayRouteRisk !== null && ctx.todayRouteRisk >= when.routeRiskAtLeast)) return false;
  if (when.routeRiskAtMost !== undefined && !(ctx.todayRouteRisk !== null && ctx.todayRouteRisk <= when.routeRiskAtMost)) return false;
  if (when.tagLeads && !tagLeads(ctx.tagPoints, when.tagLeads)) return false;
  return true;
}

/** 한 계열에 몰아 담았는가: 그 계열 점수가 points 이상이고 다른 두 계열보다 각각 높다. */
export function tagLeads(points, { tag, points: minimum = 0 }) {
  const own = points[tag] ?? 0;
  return own >= minimum && Object.entries(points).every(([other, value]) => other === tag || own > value);
}

function saleConditionHolds(when, sale) {
  if (!sale) return false;
  if (when.dishIngredients) {
    const used = (sale.recipe?.ingredientRequirements ?? []).map((requirement) => requirement.ingredientId);
    if (!when.dishIngredients.some((id) => used.includes(id))) return false;
  }
  if (when.dishLacksIngredients) {
    const used = (sale.recipe?.ingredientRequirements ?? []).map((requirement) => requirement.ingredientId);
    if (used.length === 0 || when.dishLacksIngredients.some((id) => used.includes(id))) return false;
  }
  if (when.firstOfRecipe && sale.priorSameRecipeSalesToday !== 0) return false;
  if (when.judgment && sale.cookJudgment !== when.judgment) return false;
  if (when.debtAtLeast !== undefined && !((sale.debtG ?? 0) >= when.debtAtLeast)) return false;
  if (when.debtCleared && (sale.debtG ?? 1) !== 0) return false;
  if (when.inArrears && !((sale.arrearsG ?? 0) > 0)) return false;
  if (when.saleIndexBelow !== undefined && !((sale.saleIndexToday ?? Infinity) < when.saleIndexBelow)) return false;
  if (when.saleIndexAtLeast !== undefined && !((sale.saleIndexToday ?? -1) >= when.saleIndexAtLeast)) return false;
  if (when.debtBelow !== undefined && !((sale.debtG ?? Infinity) < when.debtBelow)) return false;
  if (when.catchUpToday && !sale.catchUpActive) return false;
  if (when.guildLevied && !sale.guildLevied) return false;
  return true;
}

function hookMultiplier(hook, ctx) {
  const per = hook.per;
  if (!per) return 1;
  let count = 0;
  if (per.tagPoints) count = ctx.tagPoints[per.tagPoints] ?? 0;
  else if (per.routeTaken) count = ctx.routePicks.filter((entry) => per.routeTaken.includes(entry.type)).length;
  else if (per.incidentsTaken) count = ctx.incidents.length;
  else if (per.relicsOwned) count = ctx.relicsOwned;
  else if (per.lastingIncidents) count = ctx.lastingIncidents;
  if (Number.isSafeInteger(hook.every) && hook.every > 1) count = Math.floor(count / hook.every);
  return Number.isSafeInteger(hook.cap) ? Math.min(hook.cap, count) : count;
}

/** 가진 카드의 hook 중 scope 범위이고 조건이 맞는 것의 효과를 total에 더한다. */
function addHookEffects(total, ctx, scope, { sale = null, ingredientId = null } = {}) {
  for (const { card, count } of ctx.hooked) {
    for (const hook of card.hooks) {
      if (hookScope(hook) !== scope) continue;
      const when = hook.when ?? {};
      if (!dayConditionHolds(when, ctx)) continue;
      if (scope === "sale" && !saleConditionHolds(when, sale)) continue;
      if (scope === "market" && !(ingredientId && when.marketIngredients.includes(ingredientId))) continue;
      const times = count * hookMultiplier(hook, ctx);
      if (times === 0) continue;
      for (const effect of hook.effects) total[EFFECT_FIELD[effect.type]] += effect.value * times;
    }
  }
}

function aggregateWithContext(extensions, day) {
  const state = readRunUpgradeState(extensions);
  const total = { ...ZERO_RUN_UPGRADE_EFFECTS };
  const add = (effect) => {
    total[EFFECT_FIELD[effect.type]] += effect.value;
  };
  const valid = validateRunUpgradeState(state).ok;
  if (valid) {
    for (const pick of state.picks) cardEffects(CARD_BY_ID.get(pick.cardId)).forEach(add);
  }
  const picked = new Set(valid ? state.picks.map((pick) => pick.cardId) : []);
  for (const relicId of startRelicIds(extensions)) {
    if (!picked.has(relicId)) cardEffects(CARD_BY_ID.get(relicId)).forEach(add);
  }
  const ctx = runContext(extensions, day);
  for (const bonus of activeSetBonuses(ctx.stacks, ctx.tagPoints)) bonus.effects.forEach(add);
  // r12: 이번 철의 늘 붙는 효과(조건부 효과는 위 runRuleHooks로 hook과 함께 더한다).
  (readRunSeason(extensions)?.effects ?? []).forEach(add);
  addHookEffects(total, ctx, "day");
  if (Number.isSafeInteger(day)) {
    for (const [field, value] of Object.entries(incidentEffectsForDay(extensions, day))) {
      if (field in total && Number.isSafeInteger(value)) total[field] += value;
    }
    for (const [field, value] of Object.entries(routeEffectsForDayFromExtensions(extensions, day))) {
      if (field in total && Number.isSafeInteger(value)) total[field] += value;
    }
  }
  return { total, ctx };
}

/**
 * 고른 카드·들고 시작한 유물·계열 세트·하루 범위 hook, 그리고 day를 주면 그날 고른 갈림길 사건과 지도 칸까지 더한 효과 합계.
 * 다른 시스템은 이 함수(판매는 saleRunUpgradeEffects, 시장은 marketPriceBonusBpForIngredient)만 거쳐서 카드 효과를 읽는다.
 * day가 없으면 사건·지도 칸·날짜 조건 효과는 빠진다.
 */
export function aggregateRunUpgradeEffects(extensions, { day = null } = {}) {
  return freezeDeep(aggregateWithContext(extensions, day).total);
}

/**
 * 이번 판매 한 접시에 적용되는 효과: 하루 합계 + 판매 범위 hook.
 * sale = { recipe, priorSameRecipeSalesToday, saleIndexToday, cookJudgment, debtG, arrearsG, catchUpActive, guildLevied }
 */
export function saleRunUpgradeEffects(extensions, { day, ...sale } = {}) {
  const { total, ctx } = aggregateWithContext(extensions, day);
  addHookEffects(total, ctx, "sale", { sale });
  return freezeDeep(total);
}

/**
 * 같은 날 판매·시장 효과를 여러 번 물을 때 쓰는 계산기(하루 합계와 판 상황을 한 번만 만든다).
 * 결과는 saleRunUpgradeEffects/marketPriceBonusBpForIngredient와 같다.
 */
export function createRunEffectEvaluator(extensions, day) {
  const { total, ctx } = aggregateWithContext(extensions, day);
  const dayTotal = freezeDeep({ ...total });
  return Object.freeze({
    day: dayTotal,
    sale(sale) {
      const copy = { ...dayTotal };
      addHookEffects(copy, ctx, "sale", { sale });
      return copy;
    },
    market(ingredientId) {
      const copy = { ...dayTotal };
      addHookEffects(copy, ctx, "market", { ingredientId });
      return copy.marketPriceBonusBp;
    },
  });
}

/** 이 재료를 오늘 살 때의 시장값 보정(만분율): 하루 합계 + 시장 범위 hook. */
export function marketPriceBonusBpForIngredient(extensions, day, ingredientId) {
  const { total, ctx } = aggregateWithContext(extensions, day);
  addHookEffects(total, ctx, "market", { ingredientId });
  return total.marketPriceBonusBp;
}

/** 효과 종류(RUN_UPGRADE_EFFECT) → 합계 필드 이름. */
export function effectFieldOf(type) {
  return EFFECT_FIELD[type] ?? null;
}

/** 효과 묶음이 좋은 쪽인가(+1)·나쁜 쪽인가(-1). 재료값은 음수가 할인이라 뒤집는다. */
export function effectsTone(effects = []) {
  let sum = 0;
  for (const effect of effects) {
    const field = EFFECT_FIELD[effect.type];
    if (!field) continue;
    sum += Math.sign(effect.value) * (field === "marketPriceBonusBp" ? -1 : 1);
  }
  return Math.sign(sum);
}

/** 판매 범위 조건 중 접시를 팔기 전에 이미 알 수 있는 키(빚·연체·동네 인심). 나머지는 접시마다 달라진다. */
const KNOWN_BEFORE_SALE = Object.freeze({
  debtAtLeast: "debtG", debtBelow: "debtG", debtCleared: "debtG", inArrears: "arrearsG", catchUpToday: "catchUpActive",
});

/**
 * 오늘 보유 카드·유물마다 조건부 효과가 켜졌는지(HUD 유물 막대의 불빛과 툴팁). 표시 전용이고 규칙은 위
 * 계산 함수들과 같은 조건 검사(dayConditionHolds·saleConditionHolds·hookMultiplier)를 쓴다.
 * known = { debtG, arrearsG, catchUpActive }: 판매 전에 아는 값. 빠진 값에 걸린 조건은 "접시마다"(plate)로 본다.
 * 돌려주는 값: [{ cardId, stacks, state, hooks: [{ label, scope, state, tone, times }] }]
 *   state: always(조건 없음) · on(좋은 조건이 켜짐) · plate(접시·재료마다 다름) · warn(나쁜 조건만 켜짐) · off(꺼짐)
 */
export function ownedCardActivity(extensions, day, known = {}) {
  const ctx = runContext(extensions, day);
  return RUN_UPGRADE_CATALOG.filter((card) => ctx.stacks[card.cardId] > 0).map((card) => {
    const hooks = (card.hooks ?? []).map((hook) => {
      const scope = hookScope(hook);
      const when = hook.when ?? {};
      const multiplier = hookMultiplier(hook, ctx);
      let state;
      if (!dayConditionHolds(when, ctx) || multiplier === 0) state = "off";
      else if (scope === "day") state = "on";
      else if (scope === "market") state = "plate";
      else {
        const saleKeys = Object.keys(when).filter((key) => HOOK_SALE_KEYS.includes(key));
        const knowable = saleKeys.every((key) => KNOWN_BEFORE_SALE[key] && known[KNOWN_BEFORE_SALE[key]] !== undefined);
        state = !knowable ? "plate" : saleConditionHolds(when, known) ? "on" : "off";
      }
      return { label: hook.label, scope, state, tone: effectsTone(hook.effects), times: hook.per ? multiplier : 1 };
    });
    let state = "always";
    if (hooks.length > 0) {
      if (hooks.some((hook) => hook.state === "on" && hook.tone >= 0)) state = "on";
      else if (hooks.some((hook) => hook.state === "plate")) state = "plate";
      else if (hooks.some((hook) => hook.state === "on")) state = "warn";
      else state = "off";
    }
    return { cardId: card.cardId, stacks: ctx.stacks[card.cardId], state, hooks };
  });
}

/** 계열마다 지금 점수, 켜진 세트 단계, 다음 단계(없으면 null). HUD의 계열 진척 줄. */
export function tagSetProgress(extensions) {
  const points = countTagPoints(ownedStacks(extensions));
  return Object.values(RUN_UPGRADE_TAG).map((tag) => {
    const steps = RUN_UPGRADE_SET_BONUSES.filter((bonus) => bonus.tag === tag).sort((a, b) => a.points - b.points);
    return {
      tag,
      points: points[tag],
      reached: steps.filter((step) => points[tag] >= step.points).map((step) => ({ points: step.points, description: step.description })),
      next: steps.find((step) => points[tag] < step.points) ?? null,
      maxPoints: steps.at(-1)?.points ?? 0,
    };
  });
}

export function isTreasureDay(day) {
  return TREASURE_DAYS.includes(day);
}

function shuffled(ids, seedText) {
  const eligible = [...ids];
  let seed = hash32(seedText);
  // Fisher-Yates를 결정론적 LCG로 돌린다.
  for (let index = eligible.length - 1; index > 0; index -= 1) {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    const swapIndex = seed % (index + 1);
    [eligible[index], eligible[swapIndex]] = [eligible[swapIndex], eligible[index]];
  }
  return eligible;
}

/**
 * 이번 판의 일반 카드 묶음(Slay the Spire의 "이번 판에 나올 수 있는 카드"). 처음 다섯 장(간판·보리차·무쇠 팬·단골 메뉴판·
 * 주방장의 자존심)은 늘 들어가고, 나머지 일반 카드는 계열마다 정해진 수만 campaignId 해시로 뽑는다.
 * 그래서 판마다 곁들이 카드가 달라지고(이번 판은 채집 바구니·야간 장부, 다음 판은 문간 인사·도매 주문서…),
 * 카드가 늘어도 한 판에 나오는 일반 카드 수(12장)는 그대로라 핵심 카드가 묻히지 않는다.
 * 저장하지 않고 매번 다시 계산한다(지도·사건 순서와 같은 방식).
 */
export const CORE_COMMON_IDS = Object.freeze([
  "card.signboard", "card.warm_tea", "card.seasoned_pan", "card.regular_menu", "card.chef_pride",
]);
export const RUN_COMMON_SLOTS = Object.freeze({ hall: 2, kitchen: 2, ledger: 3 });

export function runCommonPool(campaignId) {
  const pool = [...CORE_COMMON_IDS];
  const extras = RUN_UPGRADE_CATALOG.filter((card) => card.rarity === "common" && !CORE_COMMON_IDS.includes(card.cardId));
  for (const [tag, slots] of Object.entries(RUN_COMMON_SLOTS)) {
    const candidates = extras.filter((card) => card.tags[0] === tag).map((card) => card.cardId);
    pool.push(...shuffled(candidates, `${campaignId}:common-pool:${tag}`).slice(0, slots));
  }
  return pool;
}

/**
 * 이 날 제시되는 카드. 최대 3장.
 * - 평소: 이번 판 일반 카드 묶음(runCommonPool) 중 쌓을 수 있는 한도가 남은 카드에서.
 * - 보물 상자 날(4·8·12일)과 어제 엘리트 칸을 지난 날(relicDay): 이번 판 유물 풀에서 아직 없는 유물.
 *   전설은 8일부터. 모자라면 일반 카드로 채운다.
 * relicPool이 비어 있으면(예전 저장) 보물 상자 날도 평소와 똑같다.
 */
export function offerRunUpgrades({ campaignId, day, state, relicPool = [], ownedRelicIds = [], relicDay = false }) {
  if (!Number.isSafeInteger(day) || day < RUN_UPGRADE_FIRST_PICK_DAY || day > 14) return [];
  const stacks = countRunUpgradeStacks(state);
  const runCommons = new Set(runCommonPool(campaignId));
  const commons = shuffled(RUN_UPGRADE_CATALOG
    .filter((card) => card.rarity === "common" && runCommons.has(card.cardId) && stacks[card.cardId] < card.maxStacks)
    .map((card) => card.cardId), `${campaignId}:run-upgrade:${day}`);
  if (!(isTreasureDay(day) || relicDay) || relicPool.length === 0) return commons.slice(0, RUN_UPGRADE_OFFER_SIZE);
  const owned = new Set(ownedRelicIds);
  const relics = shuffled(relicPool.filter((id) => {
    const card = CARD_BY_ID.get(id);
    return card && card.rarity !== "common" && stacks[id] < card.maxStacks && !owned.has(id) &&
      (card.rarity !== "legendary" || day >= 8);
  }), `${campaignId}:relic:${day}`);
  // 전설이 있으면 한 장은 꼭 보이게 맨 앞에 둔다(뒤로 밀려 안 보이는 일이 없게).
  const legendaryIndex = relics.findIndex((id) => CARD_BY_ID.get(id).rarity === "legendary");
  if (legendaryIndex > 0) relics.unshift(...relics.splice(legendaryIndex, 1));
  return [...relics, ...commons].slice(0, RUN_UPGRADE_OFFER_SIZE);
}

function offerForExtensions({ campaignId, day, extensions, state }) {
  return offerRunUpgrades({
    campaignId,
    day,
    state,
    relicPool: readRelicPool(extensions),
    ownedRelicIds: startRelicIds(extensions),
    relicDay: routeRelicOfferDay(extensions, day),
  });
}

function presentCard(card) {
  const first = card.effect ?? card.effects?.[0] ?? null;
  return {
    ...cloneValue(card),
    effect: first ? cloneValue(first) : null,
  };
}

/** UI용: 오늘 골라야 할 카드가 있는지, 있다면 무엇인지, 지금까지 고른 카드와 세트는 무엇인지. */
export function projectRunUpgrades(snapshot) {
  const state = readRunUpgradeState(snapshot.extensions);
  const valid = validateRunUpgradeState(state).ok;
  const campaign = snapshot.campaign;
  const pickedToday = valid && state.picks.some((pick) => pick.day === campaign?.day);
  const offerIds = valid && snapshot.runtimePhase === "PLANNING" && !pickedToday && campaign?.terminalResult == null
    ? offerForExtensions({ campaignId: campaign.campaignId, day: campaign.day, extensions: snapshot.extensions, state })
    : [];
  const stacks = ownedStacks(snapshot.extensions);
  const tagPoints = countTagPoints(stacks);
  return freezeDeep({
    pendingPick: offerIds.length > 0,
    treasureDay: offerIds.some((cardId) => RELIC_ID_SET.has(cardId)),
    // 유물이 어디서 왔는지(화면 연출용): 보물 상자 날, 어제 연회(엘리트) 칸의 전리품, 평소 카드.
    rewardSource: !offerIds.some((cardId) => RELIC_ID_SET.has(cardId))
      ? "daily"
      : (isTreasureDay(campaign?.day) ? "treasure" : "elite"),
    offers: offerIds.map((cardId) => ({ ...presentCard(CARD_BY_ID.get(cardId)), stacks: stacks[cardId] })),
    owned: RUN_UPGRADE_CATALOG
      .filter((card) => stacks[card.cardId] > 0)
      .map((card) => ({ cardId: card.cardId, displayName: card.displayName, rarity: card.rarity, stacks: stacks[card.cardId] })),
    tagPoints,
    setBonuses: activeSetBonuses(stacks).map((bonus) => ({ tag: bonus.tag, points: bonus.points, description: bonus.description })),
    effects: aggregateRunUpgradeEffects(snapshot.extensions, { day: campaign?.day ?? null }),
  });
}

function validatePickPayload(payload) {
  if (!isPlainRecord(payload) || !Number.isSafeInteger(payload.day) || !isStableIdentifier(payload.cardId)) {
    return failure("INVALID_RUN_UPGRADE_PAYLOAD");
  }
  return validationSuccess();
}

export function planRunUpgradePick({ campaign, extensions }, payload) {
  const payloadValidation = validatePickPayload(payload);
  if (!payloadValidation.ok) return payloadValidation;
  if (payload.day !== campaign.day) {
    return failure("RUN_UPGRADE_DAY_MISMATCH", { payloadDay: payload.day, campaignDay: campaign.day });
  }
  const state = readRunUpgradeState(extensions);
  const stateValidation = validateRunUpgradeState(state);
  if (!stateValidation.ok) return stateValidation;
  if (state.picks.some((pick) => pick.day === campaign.day)) return failure("RUN_UPGRADE_ALREADY_PICKED");
  const offers = offerForExtensions({ campaignId: campaign.campaignId, day: campaign.day, extensions, state });
  if (offers.length === 0) return failure("RUN_UPGRADE_NOT_AVAILABLE_TODAY");
  if (!offers.includes(payload.cardId)) return failure("RUN_UPGRADE_NOT_OFFERED", { cardId: payload.cardId });
  const nextExtensions = isPlainRecord(extensions) ? cloneValue(extensions) : {};
  nextExtensions[RUN_UPGRADE_NAMESPACE] = {
    picks: [...cloneValue(state.picks), { day: campaign.day, cardId: payload.cardId }],
  };
  return success({
    extensions: nextExtensions,
    day: campaign.day,
    cardId: payload.cardId,
    offers,
  });
}

export function createRunUpgradePickAtomicTransaction() {
  return defineAtomicTransaction({
    name: RUN_UPGRADE_COMMAND.PICK,
    readSet: RUN_UPGRADE_PICK_READ_SET,
    writeSet: RUN_UPGRADE_PICK_WRITE_SET,
    allowedPhases: ["PLANNING"],
    validatePayload(ctx) {
      return validatePickPayload(ctx.command.payload);
    },
    preflight(ctx) {
      return planRunUpgradePick({
        campaign: ctx.read("campaign"),
        extensions: ctx.read("extensions"),
      }, ctx.command.payload);
    },
    mutate(draft) {
      const planned = planRunUpgradePick({
        campaign: draft.read("campaign"),
        extensions: draft.read("extensions"),
      }, draft.command.payload);
      if (!planned.ok) return planned;
      draft.replace("extensions", planned.plan.extensions);
      return validationSuccess();
    },
    postconditions(before, after, ctx) {
      const planned = planRunUpgradePick({
        campaign: before.campaign,
        extensions: before.extensions,
      }, ctx.command.payload);
      if (!planned.ok) return planned;
      return equivalent(after.extensions, planned.plan.extensions)
        ? validationSuccess({ cardId: planned.plan.cardId })
        : failure("RUN_UPGRADE_POSTCONDITION_FAILED");
    },
    events(before, _after, ctx) {
      const planned = planRunUpgradePick({
        campaign: before.campaign,
        extensions: before.extensions,
      }, ctx.command.payload);
      if (!planned.ok) return [];
      return [{
        causeId: `run-upgrade:${planned.plan.day}`,
        type: "run-upgrade.picked",
        payload: { day: planned.plan.day, cardId: planned.plan.cardId },
      }];
    },
  });
}

function commandEnvelope(input) {
  return {
    commandId: input?.commandId,
    expectedRevision: input?.expectedRevision,
    generationId: input?.generationId,
    issuedAtSimulationMs: input?.issuedAtSimulationMs,
    causeId: `run-upgrade:${input?.payload?.day}`,
    type: RUN_UPGRADE_COMMAND.PICK,
    payload: input?.payload,
    readSet: [...RUN_UPGRADE_PICK_READ_SET],
    writeSet: [...RUN_UPGRADE_PICK_WRITE_SET],
  };
}

export class RunUpgradeSystem {
  constructor(commandBus, { register = true } = {}) {
    if (!commandBus || typeof commandBus.register !== "function" || typeof commandBus.dispatch !== "function") {
      throw new TypeError("RunUpgradeSystem에는 CommandBus가 필요합니다.");
    }
    this.commandBus = commandBus;
    this.registered = false;
    if (register) this.register();
  }

  register() {
    if (this.registered) return this;
    this.commandBus.register(RUN_UPGRADE_COMMAND.PICK, createRunUpgradePickAtomicTransaction());
    this.registered = true;
    return this;
  }

  pick(input) {
    return this.commandBus.dispatch(commandEnvelope(input));
  }

  project(snapshot) {
    return projectRunUpgrades(snapshot);
  }
}

export function registerRunUpgradeSystem(commandBus) {
  return new RunUpgradeSystem(commandBus, { register: true });
}
