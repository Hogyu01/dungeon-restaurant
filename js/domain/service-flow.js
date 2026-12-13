import { freezeDeep } from "../core/result.js";
import { ORDER_GUEST_STATE } from "./orders.js";
import { SALE_SLOT_STATE } from "./sale-slots.js";
import { TIMING_COOK_STATE } from "./timing-cook.js";

/**
 * 영업 중 "할 일 없는 시간"을 읽는 순수 projection. 상태를 바꾸지 않는다.
 *
 * - quiet: 받을 주문·들고 있는 요리·끓는 냄비가 없고, 들어오거나 자리에 앉아 주문을 기다리는 손님도 없다.
 *   이때는 시간을 빨리 감아도(시뮬레이션 시각·순서는 그대로, 실제 시간만 빨라짐) 결과가 같다.
 * - closeReason: 더 팔 수 있는 접시가 없어서(SOLD_OUT) 또는 오늘 손님이 다 왔고 기다리는 손님이 없어서
 *   (ALL_SERVED) 남은 영업 시간에 돈·평판이 바뀔 일이 없다. 이때 가게를 일찍 닫을 수 있다.
 *   품절 뒤에 오는 손님은 중립 품절(평판 변화 없음)로 돌아가고, 먹는 중인 손님은 이미 값을 냈으며,
 *   남은 손님 정리는 timer-zero와 같은 중립 cleanup이라 일찍 닫아도 돈·평판이 같다.
 *   (품절로 닫으면 아직 오지 않은 손님은 "놓친 손님"에 세지 않는다. 그래서 닫기 안내가 그 수를 미리 알린다.)
 */
export const SERVICE_CLOSE_REASON = Object.freeze({
  SOLD_OUT: "SOLD_OUT",
  ALL_SERVED: "ALL_SERVED",
});

/** 빨리 감기 배속. 조용할 때만 켜지고, 손님이 들어오면 바로 1배로 돌아간다. */
export const FAST_FORWARD_TIME_SCALE = 4;

// 아직 주문하기 전(들어오는 중, 자리로 가는 중, 앉아서 주문하는 중)인 손님.
const WAITING_GUEST_STATES = new Set([
  ORDER_GUEST_STATE.ENTERING,
  ORDER_GUEST_STATE.MOVING_TO_SEAT,
  ORDER_GUEST_STATE.SEATED,
  ORDER_GUEST_STATE.ORDERING,
]);

const SELLABLE_SLOT_STATES = new Set([SALE_SLOT_STATE.AVAILABLE, SALE_SLOT_STATE.ASSIGNED]);

/**
 * Service 상태만으로 정해지는 조기 종료 사실들. day-loop 전이가 호출자가 넘긴 값과 대조할 때도 쓴다.
 * 손님은 나갈 때 목록에서 빠지므로(guest-outcomes exitArrival) guests 길이가 곧 아직 안 나간 손님 수다.
 */
export function serviceEarlyEndFacts(service) {
  const guests = service?.guests ?? [];
  const pendingSeatQueue = service?.pendingSeatQueue ?? [];
  return {
    activeOrderCount: (service?.orders ?? []).filter((order) => order.state === "ACTIVE").length,
    carriedDishId: service?.carriedDishId ?? null,
    nonExitedGuestCount: guests.length + pendingSeatQueue.length,
    waitingGuestCount: guests.filter((guest) => WAITING_GUEST_STATES.has(guest.state)).length +
      pendingSeatQueue.length,
    cookRunning: service?.timingCook?.state === TIMING_COOK_STATE.RUNNING_ESCROW,
  };
}

/** 오늘 SaleSlot 중 아직 팔 수 있는(AVAILABLE·ASSIGNED) 접시 수. */
export function countSellableSlots(snapshot) {
  const day = snapshot?.campaign?.day ?? null;
  const slots = snapshot?.saleSlots?.day === day ? snapshot?.saleSlots?.slots ?? [] : [];
  return slots.filter((slot) => SELLABLE_SLOT_STATES.has(slot.state)).length;
}

/**
 * snapshot: GameStore snapshot. simulationTimeMs: 지금 시뮬레이션 시각. serviceStartMs: 오늘 영업이 시작된
 * 시뮬레이션 시각(타이머 끝 시각 - durationMs). 영업 중(SERVICE·RUNNING)이 아니면 null을 돌려준다.
 */
export function projectServiceFlow(snapshot, { simulationTimeMs, serviceStartMs }) {
  const service = snapshot?.service;
  if (!service || service.lifecycle !== "RUNNING" || snapshot.runtimePhase !== "SERVICE" ||
      !Number.isFinite(simulationTimeMs) || !Number.isFinite(serviceStartMs)) return null;
  const elapsedMs = Math.max(0, simulationTimeMs - serviceStartMs);
  const upcoming = (service.plans ?? [])
    .map((plan) => plan.arrivalAtMs)
    .filter((arrivalAtMs) => arrivalAtMs > elapsedMs)
    .sort((left, right) => left - right);
  const facts = serviceEarlyEndFacts(service);
  const sellableSlotCount = countSellableSlots(snapshot);
  const handsFree = facts.activeOrderCount === 0 && facts.carriedDishId === null && !facts.cookRunning;
  const quiet = handsFree && facts.waitingGuestCount === 0;
  const scheduledPlansComplete = upcoming.length === 0;
  let closeReason = null;
  if (handsFree && sellableSlotCount === 0) closeReason = SERVICE_CLOSE_REASON.SOLD_OUT;
  else if (quiet && scheduledPlansComplete) closeReason = SERVICE_CLOSE_REASON.ALL_SERVED;
  return freezeDeep({
    elapsedMs,
    remainingArrivals: upcoming.length,
    nextArrivalInMs: upcoming.length > 0 ? upcoming[0] - elapsedMs : null,
    ...facts,
    sellableSlotCount,
    quiet,
    closeReason,
    // 빨리 감기는 손님을 기다릴 때만 뜻이 있다(닫을 수 있으면 닫기를 권한다).
    canFastForward: quiet && closeReason === null && upcoming.length > 0,
    earlyEnd: {
      scheduledPlansComplete,
      ...facts,
      sellableSlotCount,
    },
  });
}
