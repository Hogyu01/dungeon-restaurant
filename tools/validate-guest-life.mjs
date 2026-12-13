#!/usr/bin/env node
// 손님 생활(docs/quality-rubric.md 6번 기둥) 검증: 일행·손님 종류·단골 장부·자리 고르기·
// 말풍선 문장이 결정적이고, 1일차는 순하게 가르치며, 예전 계획도 그대로 읽히는지 본다.
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createRngRegistryState, RngRegistry } from "../js/core/rng.js";
import {
  bestDishFromGuestBook,
  GUEST_BOOK_NAMESPACE,
  GUEST_KIND,
  GUEST_KIND_RULES,
  GUEST_KINDS,
  GUEST_MEAL_DWELL_MS,
  guestKindOfPlan,
  guestKindSaleAdjustment,
  guestMealDwellMs,
  planGuestBookRecord,
  planGuestParties,
  readGuestBook,
  REGULAR_CAST,
  regularArchetypeId,
  regularsPerDay,
} from "../js/domain/guest-kinds.js";
import { ORDER_PATIENCE_LIMITS } from "../js/domain/orders.js";
import { SCHEDULED_GUEST_LIMITS, validateScheduledGuestPlan } from "../js/domain/guest-plans.js";
import { COOK_JUDGMENT } from "../js/domain/timing-cook.js";
import { chooseSeatPoint } from "../js/world/guest-flow.js";
import { CHATTER_MOMENT, guestChatterLines, guestKindLabel, regularDisplayName } from "../js/ui/guest-chatter.js";
import { GUEST_BADGE, GUEST_TINT_VARIANTS, guestBadgeFor, guestTintFor } from "../js/render/guest-badges.js";
import {
  hopPose, impatience, kitchenGlanceDirection, LOOK_AROUND_TICKS, lookAroundDirection, settlePose, SETTLE_TICKS,
  shakeOffset, SHAKE_TICKS, turnSquash, TURN_TICKS, walkStepPose,
  GUEST_STRIDE_PX, OUTLINE_OFFSETS, SEAT_TOP_TEXEL, SIT_HIP_TEXEL, seatedPosture, seatedSitPose, standUpPose, STAND_TICKS,
  strideWalkIndex,
} from "../js/render/character-motion.js";
import {
  GREET_COOLDOWN_TICKS, GREET_RADIUS_PX, GUEST_HABIT, HABIT_SHOWCASE_AGE, HABIT_TIMING, habitPhase, propSide,
  catWelcomes, eatBite, EAT_BITE_TICKS, seatedHabitFor, sideGlance, sipRaise, TOAST_CLINK_AGE, toastRaise,
} from "../js/render/guest-habits.js";
import {
  fitViewportToHost, GUEST_SHEET, GUEST_VISUAL_HEIGHT_PX, PLAYER_SHEET, PLAYER_VISUAL_HEIGHT_PX,
} from "../js/render/pixi-world-renderer.js";
import { EN_STRINGS } from "../js/ui/locale-en.js";
import { setLocaleForTesting } from "../js/ui/i18n.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const balance = JSON.parse(await readFile(resolve(ROOT, "data/balance.json"), "utf8"));

const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    results.push(true);
    console.log(`PASS  ${name}${detail ? ` (${detail})` : ""}`);
  } catch (error) {
    results.push(false);
    console.log(`FAIL  ${name} — ${error.message}`);
  }
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// 시드마다 같은 결과가 나오는 작은 정수 RNG(검증용).
function seededNextInt(seed) {
  let state = seed >>> 0;
  return (bound) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state % bound;
  };
}

function partiesFor(day, guestCount, seed) {
  return planGuestParties({ day, guestCount, nextInt: seededNextInt(seed) });
}

check("party-plan-is-deterministic-and-adds-up", () => {
  let checked = 0;
  for (let seed = 1; seed <= 40; seed += 1) {
    for (const day of [1, 2, 3, 5, 8, 14]) {
      for (const count of [4, 6, 9, 12, 16]) {
        const first = partiesFor(day, count, seed);
        const second = partiesFor(day, count, seed);
        assert(JSON.stringify(first) === JSON.stringify(second), `시드 ${seed} ${day}일차 ${count}명이 두 번 다릅니다.`);
        const total = first.reduce((sum, party) => sum + party.size, 0);
        assert(total === count, `시드 ${seed} ${day}일차: 손님 합 ${total} ≠ ${count}`);
        for (const party of first) {
          assert(party.kinds.length === party.size, "일행 크기와 종류 수가 다릅니다.");
          assert(party.size <= 2, "테이블이 2인용인데 3명 일행이 나왔습니다.");
          assert(party.kinds.every((kind) => GUEST_KINDS.includes(kind)), `모르는 종류: ${party.kinds}`);
          if (party.size > 1) assert(party.kinds.every((kind) => kind === GUEST_KIND.PARTY), "일행인데 종류가 party가 아닙니다.");
        }
        checked += 1;
      }
    }
  }
  return `${checked} plans`;
});

check("day-one-teaches-gently", () => {
  for (let seed = 1; seed <= 40; seed += 1) {
    for (const count of [4, 6, 8]) {
      const parties = partiesFor(1, count, seed);
      const pairs = parties.filter((party) => party.size === 2);
      assert(pairs.length === 1, `1일차 일행이 ${pairs.length}쌍입니다(1쌍이어야 함).`);
      assert(parties.indexOf(pairs[0]) === 2, "1일차 일행은 세 번째로 와야 합니다.");
      const solos = parties.filter((party) => party.size === 1).map((party) => party.kinds[0]);
      assert(solos.every((kind) => kind === GUEST_KIND.NORMAL), `1일차에 특별 손님이 있습니다: ${solos}`);
    }
  }
  assert(regularsPerDay(1) === 0, "1일차에 단골이 옵니다.");
  return "pair at #3, plain solos";
});

check("kinds-arrive-on-their-days-with-limits", () => {
  const seen = new Map();
  for (let seed = 1; seed <= 200; seed += 1) {
    for (const day of [2, 3, 6, 9]) {
      const parties = partiesFor(day, 12, seed);
      const kinds = parties.flatMap((party) => party.kinds);
      const critics = kinds.filter((kind) => kind === GUEST_KIND.CRITIC).length;
      const regulars = kinds.filter((kind) => kind === GUEST_KIND.REGULAR).length;
      if (day < GUEST_KIND_RULES[GUEST_KIND.CRITIC].firstDay) assert(critics === 0, `${day}일차에 평론가가 왔습니다.`);
      assert(critics <= 2, `${day}일차 평론가 ${critics}명(최대 2명).`);
      assert(regulars <= regularsPerDay(day), `${day}일차 단골 ${regulars}명 > ${regularsPerDay(day)}명.`);
      // 단골 자리가 남았다면 바꿀 보통 손님(두 번째 이후 혼자 온 손님)이 없었어야 한다.
      if (regulars < regularsPerDay(day)) {
        assert(!parties.slice(1).some((party) => party.size === 1 && party.kinds[0] === GUEST_KIND.NORMAL),
          `${day}일차 단골이 모자란데 보통 손님이 남았습니다.`);
      }
      assert(parties[0].kinds[0] !== GUEST_KIND.REGULAR, "첫 손님이 단골입니다.");
      for (const kind of kinds) seen.set(kind, (seen.get(kind) ?? 0) + 1);
    }
  }
  for (const kind of GUEST_KINDS) assert((seen.get(kind) ?? 0) > 0, `${kind} 손님이 한 번도 오지 않았습니다.`);
  return [...seen].map(([kind, count]) => `${kind} ${count}`).join(", ");
});

check("party-plan-runs-on-the-demand-stream", () => {
  const draw = (seed) => {
    const registry = new RngRegistry(createRngRegistryState(seed));
    return planGuestParties({ day: 4, guestCount: 10, nextInt: (bound) => registry.nextInt("demand", bound) });
  };
  assert(JSON.stringify(draw(0x51)) === JSON.stringify(draw(0x51)), "같은 시드인데 일행 계획이 다릅니다.");
  const distinct = new Set(Array.from({ length: 12 }, (_unused, index) => JSON.stringify(draw(index + 1))));
  assert(distinct.size > 1, "시드가 달라도 일행 계획이 모두 같습니다.");
  return `${distinct.size} distinct of 12 seeds`;
});

const basePlan = Object.freeze({
  guestId: "guest.qa.0001",
  entityId: "entity.qa.0001",
  archetypeId: "guest.human_adventurer",
  planSequence: 0,
  arrivalAtMs: 1_000,
  recipePreference: ["recipe.a", "recipe.b"],
});

function planValid(plan) {
  return validateScheduledGuestPlan(plan, { durationMs: 180_000 }).ok;
}

check("plan-kind-fields-validate-and-old-plans-still-read", () => {
  assert(planValid(basePlan), "종류 없는 예전 계획이 거절되었습니다.");
  assert(guestKindOfPlan(basePlan) === GUEST_KIND.NORMAL, "예전 계획은 보통 손님이어야 합니다.");
  assert(planValid({ ...basePlan, guestKind: GUEST_KIND.HURRIED }), "급한 손님 계획이 거절되었습니다.");
  assert(planValid({ ...basePlan, guestKind: GUEST_KIND.PARTY, partyId: "party.4.2" }), "일행 계획이 거절되었습니다.");
  assert(planValid({
    ...basePlan, guestKind: GUEST_KIND.REGULAR, regularId: "regular.bram", favoriteRecipeId: "recipe.b",
  }), "단골 계획이 거절되었습니다.");
  const rejected = [
    { ...basePlan, guestKind: "vip" },
    { ...basePlan, guestKind: GUEST_KIND.PARTY },
    { ...basePlan, guestKind: GUEST_KIND.NORMAL, partyId: "party.4.2" },
    { ...basePlan, guestKind: GUEST_KIND.REGULAR, regularId: "regular.bram" },
    { ...basePlan, guestKind: GUEST_KIND.REGULAR, regularId: "regular.bram", favoriteRecipeId: "recipe.z" },
    { ...basePlan, guestKind: GUEST_KIND.CRITIC, favoriteRecipeId: "recipe.a" },
  ];
  rejected.forEach((plan, index) => assert(!planValid(plan), `잘못된 계획 ${index + 1}번이 통과했습니다.`));
  return `${rejected.length} bad plans rejected`;
});

check("guest-cap-leaves-room-for-route-bonuses", () => {
  assert(SCHEDULED_GUEST_LIMITS.maximumCount === 16, `손님 한도 ${SCHEDULED_GUEST_LIMITS.maximumCount}`);
  assert(balance.service.maximumGuestCount === 16,
    "balance.json 손님 한도가 16이 아닙니다.");
  return "16 guests, 12 seats";
});

check("kind-patience-and-sale-effects", () => {
  // orders.js가 기본 인내심에 종류 보정을 더한 뒤 20~60초로 자른다. 기본값에서 자르지 않고도 차이가 나야 한다.
  const patience = (kind) => ORDER_PATIENCE_LIMITS.baseMs + GUEST_KIND_RULES[kind].patienceDeltaMs;
  assert(patience(GUEST_KIND.HURRIED) < patience(GUEST_KIND.NORMAL), "급한 손님이 더 오래 기다립니다.");
  assert(patience(GUEST_KIND.PARTY) > patience(GUEST_KIND.NORMAL), "일행이 보통 손님보다 빨리 떠납니다.");
  for (const kind of GUEST_KINDS) {
    const value = patience(kind);
    assert(value >= ORDER_PATIENCE_LIMITS.minimumMs && value <= ORDER_PATIENCE_LIMITS.maximumMs,
      `${kind} 인내심 ${value}ms가 ${ORDER_PATIENCE_LIMITS.minimumMs}~${ORDER_PATIENCE_LIMITS.maximumMs}ms 밖입니다.`);
  }
  const hurried = guestKindSaleAdjustment({ plan: { guestKind: GUEST_KIND.HURRIED }, recipeId: "recipe.a", cookJudgment: COOK_JUDGMENT.SUCCESS });
  assert(hurried.salePriceBonusBp > 0, "급한 손님 팁이 없습니다.");
  const criticGood = guestKindSaleAdjustment({ plan: { guestKind: GUEST_KIND.CRITIC }, recipeId: "recipe.a", cookJudgment: COOK_JUDGMENT.SUCCESS });
  const criticPlain = guestKindSaleAdjustment({ plan: { guestKind: GUEST_KIND.CRITIC }, recipeId: "recipe.a", cookJudgment: "NORMAL" });
  assert(criticGood.reputationDelta > 0 && criticPlain.reputationDelta < 0, "평론가 평판이 조리 결과를 따르지 않습니다.");
  const regular = { guestKind: GUEST_KIND.REGULAR, regularId: "regular.mira", favoriteRecipeId: "recipe.b" };
  const favorite = guestKindSaleAdjustment({ plan: regular, recipeId: "recipe.b", cookJudgment: "NORMAL" });
  const other = guestKindSaleAdjustment({ plan: regular, recipeId: "recipe.a", cookJudgment: "NORMAL" });
  assert(favorite.favorite && favorite.reputationDelta > other.reputationDelta, "단골 요리 보너스가 없습니다.");
  const old = guestKindSaleAdjustment({ plan: basePlan, recipeId: "recipe.a", cookJudgment: COOK_JUDGMENT.SUCCESS });
  assert(old.salePriceBonusBp === 0 && old.reputationDelta === 0, "예전 계획에 효과가 붙었습니다.");
  return `patience hurried ${patience(GUEST_KIND.HURRIED)} / normal ${patience(GUEST_KIND.NORMAL)} / party ${patience(GUEST_KIND.PARTY)}`;
});

check("meal-dwell-is-hashed-and-bounded", () => {
  const values = Array.from({ length: 50 }, (_unused, index) => guestMealDwellMs(`guest.${index}`));
  for (const value of values) {
    assert(value >= GUEST_MEAL_DWELL_MS.minimumMs && value <= GUEST_MEAL_DWELL_MS.minimumMs + GUEST_MEAL_DWELL_MS.spreadMs,
      `체류 시간 ${value}ms가 범위 밖입니다.`);
  }
  assert(guestMealDwellMs("guest.7") === guestMealDwellMs("guest.7"), "같은 손님 체류 시간이 다릅니다.");
  assert(new Set(values).size > 10, "손님마다 체류 시간이 거의 같습니다.");
});

check("regular-faces-are-stable-per-run", () => {
  const archetypes = ["guest.b", "guest.a", "guest.c", "guest.d"];
  for (const member of REGULAR_CAST) {
    const face = regularArchetypeId("campaign.qa", member.regularId, archetypes);
    assert(face === regularArchetypeId("campaign.qa", member.regularId, [...archetypes].reverse()), "단골 얼굴이 목록 순서를 탑니다.");
    assert(archetypes.includes(face), "단골 얼굴이 목록 밖입니다.");
  }
});

check("guest-book-records-once-and-remembers-best-dish", () => {
  const campaign = { day: 3 };
  const sales = {
    day: 3,
    sales: [
      { recipeId: "recipe.b", cookJudgment: COOK_JUDGMENT.SUCCESS },
      { recipeId: "recipe.a", cookJudgment: "NORMAL" },
      { recipeId: "recipe.a", cookJudgment: "NORMAL" },
      { recipeId: "recipe.b", cookJudgment: COOK_JUDGMENT.SUCCESS },
    ],
  };
  assert(readGuestBook(undefined).recordedDays.length === 0, "예전 저장(장부 없음)을 읽지 못합니다.");
  assert(readGuestBook({ [GUEST_BOOK_NAMESPACE]: { broken: true } }).recordedDays.length === 0, "깨진 장부를 빈 장부로 보지 않습니다.");
  const first = planGuestBookRecord({ campaign, sales, extensions: { other: { keep: 1 } } });
  assert(first.ok, `장부 기록 실패: ${first.code}`);
  assert(first.plan.extensions.other?.keep === 1, "다른 extensions 값을 지웠습니다.");
  const book = first.plan.book;
  assert(book.soldByRecipe["recipe.a"] === 2 && book.perfectByRecipe["recipe.b"] === 2, "판매 수를 잘못 셌습니다.");
  assert(bestDishFromGuestBook(book) === "recipe.b", "완벽 조리 요리를 최고 요리로 고르지 않았습니다.");
  assert(bestDishFromGuestBook(book, ["recipe.a"]) === "recipe.a", "메뉴에 있는 요리 안에서 고르지 않았습니다.");
  assert(bestDishFromGuestBook(book, ["recipe.z"]) === null, "메뉴에 없는 요리를 골랐습니다.");
  const again = planGuestBookRecord({ campaign, sales, extensions: first.plan.extensions });
  assert(!again.ok && again.code === "GUEST_BOOK_DAY_ALREADY_RECORDED", "같은 날을 두 번 기록했습니다.");
  return "best dish recipe.b";
});

const seats = Object.freeze([
  { seatId: "seat.01.a", tableId: "table.01", tileX: 4, tileY: 4 },
  { seatId: "seat.01.b", tableId: "table.01", tileX: 6, tileY: 4 },
  { seatId: "seat.02.a", tableId: "table.02", tileX: 10, tileY: 4 },
  { seatId: "seat.02.b", tableId: "table.02", tileX: 12, tileY: 4 },
  { seatId: "seat.03.a", tableId: "table.03", tileX: 4, tileY: 10 },
  { seatId: "seat.03.b", tableId: "table.03", tileX: 6, tileY: 10 },
]);

check("party-shares-a-table-and-solos-spread-out", () => {
  const plans = [
    { guestId: "g1", partyId: "party.2.1", guestKind: GUEST_KIND.PARTY },
    { guestId: "g2", partyId: "party.2.1", guestKind: GUEST_KIND.PARTY },
    { guestId: "g3", guestKind: GUEST_KIND.NORMAL },
  ];
  const solo = chooseSeatPoint(seats, [], plans, plans[2]);
  assert(solo.seatId === "seat.01.a", `첫 손님 자리 ${solo.seatId}`);
  const afterSolo = [{ guestId: "g3", seatId: "seat.01.a", state: "SEATED" }];
  const leader = chooseSeatPoint(seats, afterSolo, plans, plans[0]);
  assert(leader.tableId === "table.02", `일행 첫 사람이 빈 테이블에 앉지 않았습니다: ${leader.seatId}`);
  const withLeader = [...afterSolo, { guestId: "g1", seatId: leader.seatId, state: "SEATED" }];
  const follower = chooseSeatPoint(seats, withLeader, plans, plans[1]);
  assert(follower.tableId === leader.tableId, `일행 둘째가 다른 테이블에 앉았습니다: ${follower.seatId}`);
  const nextSolo = chooseSeatPoint(seats, withLeader, plans, { guestId: "g4" });
  assert(nextSolo.tableId === "table.03", `혼자 온 손님이 빈 테이블을 두고 합석했습니다: ${nextSolo.seatId}`);
  return `${leader.seatId} + ${follower.seatId}`;
});

check("chatter-lines-are-deterministic-translated-and-quiet", () => {
  const counts = { arrive: 0 };
  for (const locale of ["ko", "en"]) {
    setLocaleForTesting(locale);
    for (const kind of GUEST_KINDS) {
      for (let index = 0; index < 40; index += 1) {
        const guestId = `guest.chat.${index}`;
        const lines = guestChatterLines({ guestId, kind, favoriteName: kind === GUEST_KIND.REGULAR ? "Stew" : null });
        const again = guestChatterLines({ guestId, kind, favoriteName: kind === GUEST_KIND.REGULAR ? "Stew" : null });
        assert(JSON.stringify(lines) === JSON.stringify(again), "같은 손님인데 말이 다릅니다.");
        assert(lines[CHATTER_MOMENT.ANGRY] && lines[CHATTER_MOMENT.WAIT_LONG], `${kind} 손님이 화나도 말이 없습니다.`);
        for (const text of Object.values(lines)) {
          if (text === null) continue;
          assert(text.length <= 24, `말풍선이 너무 깁니다: ${text}`);
          if (locale === "en") assert(!/[가-힣]/.test(text), `영어 화면에 한글 말풍선: ${text}`);
        }
        if (kind === GUEST_KIND.NORMAL && locale === "ko" && lines.arrive) counts.arrive += 1;
      }
    }
    for (const kind of GUEST_KINDS) {
      const label = guestKindLabel(kind);
      if (kind === GUEST_KIND.NORMAL) assert(label === null, "보통 손님에게 종류 이름이 붙었습니다.");
      else assert(label && (locale === "ko" || !/[가-힣]/.test(label)), `${kind} 종류 이름: ${label}`);
    }
    for (const member of REGULAR_CAST) {
      const name = regularDisplayName(member.regularId);
      assert(name, `단골 ${member.regularId} 이름이 없습니다.`);
      if (locale === "ko") assert(name === member.name, `단골 이름이 domain과 다릅니다: ${name} ≠ ${member.name}`);
    }
  }
  setLocaleForTesting("ko");
  assert(counts.arrive > 5 && counts.arrive < 35, `보통 손님 도착 인사가 ${counts.arrive}/40명(절반쯤이어야 함).`);
  assert(EN_STRINGS["역시 이 집 {0}!"].includes("{0}"), "단골 요리 문장 영어에 자리 표시가 없습니다.");
  return `plain guests greet ${counts.arrive}/40`;
});

check("kind-badges-and-tints-are-distinct", () => {
  const specials = GUEST_KINDS.filter((kind) => kind !== GUEST_KIND.NORMAL);
  assert(guestBadgeFor(GUEST_KIND.NORMAL) === null, "보통 손님에게 배지가 있습니다.");
  const colors = new Set(specials.map((kind) => guestBadgeFor(kind)?.color));
  assert(colors.size === specials.length, "종류 배지 색이 겹칩니다.");
  for (const kind of specials) {
    const glyph = GUEST_BADGE[kind].glyph;
    assert(glyph.length === 5 && glyph.every((row) => row.length === 5), `${kind} 배지 그림이 5×5가 아닙니다.`);
  }
  const tints = new Set(Array.from({ length: 60 }, (_unused, index) => guestTintFor(`guest.${index}`)));
  assert(tints.size >= GUEST_TINT_VARIANTS.length - 1, "손님 색조가 몇 가지로만 나옵니다.");
  assert(guestTintFor("guest.9") === guestTintFor("guest.9"), "같은 손님 색조가 다릅니다.");
  return `${specials.length} badges, ${tints.size} tints`;
});

// 몸짓(표시 전용): 걸음 들썩임, 조바심, 짧은 몸짓이 정해진 길이 안에서 끝나고 결정적인지 본다.
check("body-language-steps-fidgets-and-gestures", () => {
  const steps = Array.from({ length: 8 }, (_unused, index) => walkStepPose(index));
  assert(steps[0].contact && steps[4].contact && steps.filter((step) => step.contact).length === 2, "걸음 한 바퀴에 발이 두 번 닿아야 합니다.");
  assert(steps[0].lift === 0 && steps[2].lift > 0 && steps[0].squashY < 1, "발이 닿을 때 눌리고 사이에는 들려야 합니다.");
  assert(walkStepPose(2, { stomp: true }).lift > steps[2].lift && walkStepPose(0, { stomp: true }).squashY < steps[0].squashY,
    "화난 걸음은 더 높이 들고 더 세게 찍어야 합니다.");
  const taps = (ratio) => Array.from({ length: 600 }, (_unused, t) => impatience(ratio, t).lift).reduce((sum, lift) => sum + lift, 0);
  const glances = (ratio) => Array.from({ length: 1200 }, (_unused, t) => (impatience(ratio, t).glance ? 1 : 0)).reduce((sum, on) => sum + on, 0);
  assert(taps(0.9) === 0 && taps(0.1) > taps(0.5) && taps(0.5) > 0, "인내심이 줄수록 발을 더 자주 까딱여야 합니다.");
  assert(glances(0.1) > glances(0.9), "인내심이 줄수록 주방을 더 자주 봐야 합니다.");
  assert(Array.from({ length: 200 }, (_unused, t) => impatience(0.5, t).dx).every((dx) => dx === 0)
    && Array.from({ length: 200 }, (_unused, t) => impatience(0.1, t).dx).some((dx) => dx !== 0), "몸 들썩임은 인내심이 바닥일 때만 나와야 합니다.");
  assert(impatience(Number.NaN, 5).lift === 0, "인내심이 없는 손님(주문 전)은 조바심을 내지 않아야 합니다.");
  assert(kitchenGlanceDirection("RIGHT") === "LEFT" && kitchenGlanceDirection("LEFT") === "UP", "주방을 보는 방향이 다릅니다.");
  assert(turnSquash(TURN_TICKS).scaleX === 1 && turnSquash(0).scaleX < 1, "방향 전환 몸짓이 끝나지 않습니다.");
  assert(settlePose(SETTLE_TICKS).squashY === 1 && shakeOffset(SHAKE_TICKS) === 0, "앉기·떨기 몸짓이 끝나지 않습니다.");
  assert(hopPose(36, { hops: 3 }) === null && hopPose(6, { hops: 3, height: 5 }).lift > 0, "깡충 뛰기 길이가 다릅니다.");
  assert(lookAroundDirection(LOOK_AROUND_TICKS, "RIGHT") === null && lookAroundDirection(40, "RIGHT") === "LEFT", "둘러보기 순서가 다릅니다.");
  return "walk, fidget, glance, hop, settle, shake";
});

// 버릇(표시 전용): 종류마다 다른 버릇, 정해진 길이 안에서 되풀이, 건배는 잔을 들었다 부딪히고 내린다.
check("seated-habits-differ-by-kind-and-cycle", () => {
  const habitOf = (kind, extra = {}) => seatedHabitFor({ kind, guestId: "guest.h.1", ...extra });
  assert(habitOf("critic") === GUEST_HABIT.NOTES, "평론가가 수첩에 적지 않습니다.");
  assert(habitOf("party", { hasMate: true }) === GUEST_HABIT.TOAST && habitOf("party") === GUEST_HABIT.SIP,
    "일행은 같이 앉았을 때만 건배해야 합니다.");
  assert(habitOf("hurried") === GUEST_HABIT.WATCH, "급한 손님이 시계를 보지 않습니다.");
  assert(habitOf("regular") === GUEST_HABIT.SIP, "단골이 잔을 홀짝이지 않습니다.");
  assert(habitOf("normal") === GUEST_HABIT.FIRE, "장식이 없는데 보통 손님이 벽난로를 보지 않습니다.");
  const plain = Array.from({ length: 40 }, (_unused, index) => seatedHabitFor({ kind: "normal", guestId: `guest.${index}`, nearDecor: true }));
  const decorFans = plain.filter((habit) => habit === GUEST_HABIT.DECOR).length;
  assert(decorFans > 5 && decorFans < 35, `새 장식을 구경하는 보통 손님이 ${decorFans}/40명(절반쯤이어야 함).`);
  assert(plain.every((habit) => habit === GUEST_HABIT.DECOR || habit === GUEST_HABIT.FIRE), "보통 손님 버릇이 구경이 아닙니다.");
  for (const habit of Object.values(GUEST_HABIT)) {
    const timing = HABIT_TIMING[habit];
    assert(timing && timing.active < timing.period, `${habit} 버릇 길이가 이상합니다.`);
    const shown = Array.from({ length: timing.period * 3 }, (_unused, t) => habitPhase(habit, t)).filter(Boolean);
    assert(shown.length === timing.active * 3, `${habit} 버릇이 한 바퀴에 ${timing.active}틱씩 나오지 않습니다.`);
    assert(shown.every((phase) => phase.age >= 0 && phase.age < timing.active), `${habit} 버릇 나이가 범위 밖입니다.`);
    assert(JSON.stringify(habitPhase(habit, 1234)) === JSON.stringify(habitPhase(habit, 1234)), `${habit} 버릇이 결정적이지 않습니다.`);
    const pinned = HABIT_SHOWCASE_AGE[habit];
    assert(Number.isInteger(pinned) && pinned >= 0 && pinned < timing.active, `${habit} QA 사진 순간이 버릇 밖입니다.`);
  }
  const watches = (hurry) => Array.from({ length: 2600 }, (_unused, t) => habitPhase(GUEST_HABIT.WATCH, t, { hurry })).filter(Boolean).length;
  assert(watches(1) > watches(0), "인내심이 줄어도 급한 손님이 시계를 더 자주 보지 않습니다.");
  assert(habitPhase(GUEST_HABIT.NOTES, Number.NaN) === null && habitPhase("dance", 5) === null, "모르는 버릇이나 시각에 버릇이 나왔습니다.");
  return `${Object.keys(HABIT_TIMING).length} habits`;
});

// 구경할 때는 옆으로만 돌아본다(뒤통수는 등짐만 보여 읽히지 않는다). 고양이는 느긋한 손님에게만 간다.
check("glances-stay-sideways-and-cat-visits-relaxed-guests", () => {
  const seat = { x: 300, y: 200 };
  assert(sideGlance(seat, { x: 100, y: 40 }, "RIGHT") === "LEFT" && sideGlance(seat, { x: 520, y: 60 }, "LEFT") === "RIGHT",
    "벽난로 쪽으로 옆으로 돌아보지 않습니다.");
  assert(sideGlance(seat, { x: 310, y: 20 }, "LEFT") === "LEFT", "바로 위 볼거리에 뒤통수를 보입니다.");
  assert(catWelcomes("normal") && catWelcomes("regular") && catWelcomes("party"), "고양이가 느긋한 손님에게 가지 않습니다.");
  assert(!catWelcomes("critic") && !catWelcomes("hurried"), "고양이가 수첩·시계 버릇을 가립니다.");
  return "side glances, cat skips critic and hurried";
});

// 캐릭터 크기(2번 기둥): 1920x1080 창(홀 영역 약 1380x865)에서 그림 속 몸(64칸 중 52칸)이 화면 높이의
// 6~7.5%로 보이고, 홀은 정수 배율(2)로 그려 타일 픽셀이 또렷하다. 그림 파일은 그대로 nearest로 늘린다.
const SPRITE_BODY_ROWS = 52;
check("characters-read-at-6-to-7-percent-of-1080p", () => {
  const map = JSON.parse(readFileSync(resolve(ROOT, "data/maps/base-restaurant.json"), "utf8"));
  const tile = map.tileSize ?? 32;
  const fit = fitViewportToHost({ hostWidthPx: 1380, hostHeightPx: 865, worldWidth: map.width * tile, worldHeight: map.height * tile });
  assert(fit.integerZoom && fit.zoom === 2, `1080p 홀 배율이 정수 2가 아닙니다: ${fit.zoom}`);
  const share = (visual, sheet) => (SPRITE_BODY_ROWS * (visual / sheet.frameHeight) * fit.zoom) / 1080;
  const player = share(PLAYER_VISUAL_HEIGHT_PX, PLAYER_SHEET);
  const guest = share(GUEST_VISUAL_HEIGHT_PX, GUEST_SHEET);
  for (const [who, value] of [["주인장", player], ["손님", guest]]) {
    assert(value >= 0.06 && value <= 0.075, `${who} 키가 1080p 화면 높이의 ${(value * 100).toFixed(1)}%입니다(6~7.5%).`);
  }
  const renderer = readFileSync(resolve(ROOT, "js/render/pixi-world-renderer.js"), "utf8");
  assert(/defaultOptions\.scaleMode = "nearest"/.test(renderer) && /scaleMode: "nearest"/.test(renderer), "캐릭터 그림이 nearest로 늘어나지 않습니다.");
  return `chef ${(player * 100).toFixed(1)}%, guests ${(guest * 100).toFixed(1)}% at zoom ${fit.zoom}`;
});

// r12: 앉은 자세(의자 높이까지 내려앉고 다리 감추기), 일어날 때 몸짓, 종류별 자세, 걸은 거리로 넘기는 걷기, 먹기, 윤곽.
check("guests-sit-on-chairs-eat-and-stand-off-the-floor", () => {
  const scale = GUEST_VISUAL_HEIGHT_PX / GUEST_SHEET.frameHeight;
  // 의자(앉는 면이 발보다 2px 아래): 몸을 내리고 엉덩이 아래를 감춘다. 감춘 선은 앉는 면에 놓인다.
  const seated = seatedSitPose(16, 18, scale);
  assert(seated.sink >= 10 && seated.sink <= 14, `의자에 앉을 때 내려앉는 높이가 이상합니다: ${seated.sink}px`);
  assert(seated.cropRow >= SIT_HIP_TEXEL && seated.cropRow <= SIT_HIP_TEXEL + 1, `앉은 손님의 다리를 감추는 줄이 이상합니다: ${seated.cropRow}`);
  const cut = 16 + seated.sink - (57.6 - seated.cropRow) * scale;
  assert(Math.abs(cut - 19) <= 1, `감춘 선이 의자 앉는 면에 있지 않습니다: ${cut.toFixed(1)}`);
  // 앉기 시작할 때는 서 있는 그대로, 들썩이면 다리가 그만큼 드러난다.
  const start = seatedSitPose(16, 18, scale, { progress: 0 });
  assert(start.sink === 0 && start.cropRow >= 60, "앉기 시작할 때부터 다리가 잘려 있습니다.");
  assert(seatedSitPose(16, 18, scale, { lift: 4 }).cropRow > seated.cropRow, "깡충 뛸 때 감춘 선이 의자에서 떠오릅니다.");
  assert(seatedSitPose(16, 11, scale).sink < seated.sink, "의자보다 높은 둥근 의자에서 덜 내려앉아야 합니다.");
  assert(Object.keys(SEAT_TOP_TEXEL).length === 5, "의자 그림마다 앉는 면 높이가 있어야 합니다.");
  assert(standUpPose(1).squashY < 1 && standUpPose(6).squashY > 1 && standUpPose(STAND_TICKS).squashY === 1, "일어날 때 눌렸다 늘어나야 합니다.");
  // 종류별 자세: 급한 손님은 탁자 쪽으로(오른쪽을 보면 skew 음수), 단골은 뒤로 기댄다.
  assert(seatedPosture("hurried", 1).skew < 0 && seatedPosture("hurried", -1).skew > 0, "급한 손님이 탁자 쪽으로 몸을 내밀지 않습니다.");
  assert(seatedPosture("regular", 1).skew > 0 && seatedPosture("critic", 1).squashY > 1 && seatedPosture("normal", 1).skew === 0, "단골·평론가 자세가 다릅니다.");
  // 걷기: 같은 거리면 같은 칸, 한 바퀴 8칸.
  assert(strideWalkIndex(0, GUEST_STRIDE_PX) === 0 && strideWalkIndex(GUEST_STRIDE_PX * 3, GUEST_STRIDE_PX) === 3 && strideWalkIndex(GUEST_STRIDE_PX * 9, GUEST_STRIDE_PX) === 1, "걷기 칸이 걸은 거리를 따르지 않습니다.");
  // 먹기: 뜨고 → 입으로 → 씹고 → 내린다.
  const bites = Array.from({ length: EAT_BITE_TICKS }, (_unused, t) => eatBite(t));
  assert(bites.some((b) => b.scoop) && bites.some((b) => b.chew && b.raise > 0.5) && bites.some((b) => b.loaded && b.raise > 0), "한 입 먹는 순서가 빠졌습니다.");
  assert(eatBite(0).raise === 0 && eatBite(EAT_BITE_TICKS).raise === 0, "한 입이 끝나면 숟가락을 내려야 합니다.");
  assert(OUTLINE_OFFSETS.length === 4, "캐릭터 윤곽은 네 방향으로 깐다.");
  const renderer = readFileSync(resolve(ROOT, "js/render/pixi-world-renderer.js"), "utf8");
  assert(/_syncCharacterOutline\("player"/.test(renderer) && /_syncCharacterOutline\(key, sprite\)/.test(renderer), "주인장·손님에 윤곽을 두르지 않습니다.");
  return `sit sink ${seated.sink}px, legs hidden below row ${seated.cropRow}, stride ${GUEST_STRIDE_PX}px`;
});

check("toast-raises-clinks-and-lowers", () => {
  assert(toastRaise(0) === 0 && toastRaise(TOAST_CLINK_AGE) === 1, "부딪힐 때 잔이 가장 높이 있어야 합니다.");
  assert(toastRaise(-1) === 0 && toastRaise(HABIT_TIMING[GUEST_HABIT.TOAST].active) === 0, "건배가 끝나면 잔을 내려야 합니다.");
  const curve = Array.from({ length: 13 }, (_unused, age) => toastRaise(age));
  assert(curve.every((value, index) => index === 0 || value >= curve[index - 1]), "잔을 드는 동안 높이가 내려갑니다.");
  assert(sipRaise(26) > 0 && sipRaise(26) < 1 && sipRaise(HABIT_TIMING[GUEST_HABIT.SIP].active) === 0, "홀짝임은 입 높이까지만 들었다 내려야 합니다.");
  assert(propSide("LEFT") === -1 && propSide("RIGHT") === 1 && propSide("DOWN") === 1, "소품을 드는 쪽이 앉은 방향과 다릅니다.");
  return `clink at ${TOAST_CLINK_AGE}`;
});

check("regulars-greet-the-cook-by-name-and-remember-favourites", () => {
  assert(GREET_RADIUS_PX >= 40 && GREET_RADIUS_PX <= 96, `인사 거리 ${GREET_RADIUS_PX}px가 테이블 하나 거리 밖입니다.`);
  assert(GREET_COOLDOWN_TICKS >= 600, "단골이 너무 자주 인사합니다.");
  for (const locale of ["ko", "en"]) {
    setLocaleForTesting(locale);
    const seen = new Set();
    for (const member of REGULAR_CAST) {
      const name = regularDisplayName(member.regularId);
      const lines = guestChatterLines({ guestId: `guest.${member.regularId}`, kind: GUEST_KIND.REGULAR, favoriteName: "Stew", regularId: member.regularId });
      assert(lines.arrive.includes(name), `${name}의 인사에 이름이 없습니다: ${lines.arrive}`);
      assert(lines.pass && lines.passFavorite?.includes("Stew"), `${name}이(가) 주인장에게 말을 걸지 않거나 좋아하는 요리를 잊었습니다.`);
      for (const text of [lines.arrive, lines.pass, lines.passFavorite, lines.waitLong]) {
        assert(text.length <= 24, `단골 말풍선이 너무 깁니다: ${text}`);
        if (locale === "en") assert(!/[가-힣]/.test(text), `영어 화면에 한글 말풍선: ${text}`);
      }
      seen.add(lines.pass);
    }
    assert(seen.size === REGULAR_CAST.length, "단골 세 사람의 말버릇이 겹칩니다.");
    const noFavorite = guestChatterLines({ guestId: "guest.r", kind: GUEST_KIND.REGULAR, regularId: "regular.mira" });
    assert(noFavorite.pass && noFavorite.passFavorite === null, "좋아하는 요리가 없는 단골이 요리를 묻습니다.");
    const unknown = guestChatterLines({ guestId: "guest.r", kind: GUEST_KIND.REGULAR });
    assert(unknown.pass, "이름 없는 단골(예전 계획)이 말을 걸지 않습니다.");
    const critic = guestChatterLines({ guestId: "guest.c", kind: GUEST_KIND.CRITIC });
    assert(critic.pass === null && critic.passFavorite === null, "단골이 아닌 손님이 주인장에게 단골처럼 말을 겁니다.");
  }
  setLocaleForTesting("ko");
  return `${REGULAR_CAST.length} regulars`;
});

check("showcase-holds-a-lively-room-in-qa-only", () => {
  const showcase = readFileSync(resolve(ROOT, "js/qa/store-showcase.js"), "utf8");
  assert(/function bunchShowcaseArrivals/.test(showcase) && /function holdLivelyRoom/.test(showcase), "가게 사진이 손님을 모으고 시계를 멈추지 않습니다.");
  assert(/loop\.clock\.pause\(\)/.test(showcase.slice(showcase.indexOf("async function holdLivelyRoom"))), "활기찬 홀 사진이 시계를 붙들지 않습니다.");
  for (const file of ["js/app/bootstrap.js", "js/ui/prototype-hub-adapter.js", "js/render/pixi-world-renderer.js"]) {
    const source = readFileSync(resolve(ROOT, file), "utf8");
    assert(!/bunchShowcaseArrivals|holdLivelyRoom/.test(source), `${file}가 QA 전용 손님 모으기를 씁니다.`);
  }
  const renderer = readFileSync(resolve(ROOT, "js/render/pixi-world-renderer.js"), "utf8");
  assert(/this\.qaShowHabits = false;/.test(renderer), "버릇 QA 표시가 기본으로 꺼져 있지 않습니다.");
  return "bunch + hold in store-showcase only";
});

const passed = results.filter(Boolean).length;
console.log(`Guest life validation: ${passed === results.length ? "PASS" : "FAIL"} (${passed}/${results.length})`);
process.exit(passed === results.length ? 0 : 1);
