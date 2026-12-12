import { freezeDeep } from "../core/result.js";
import { ORDER_GUEST_STATE } from "./orders.js";
import { SALE_SLOT_STATE } from "./sale-slots.js";
import { TIMING_COOK_STATE } from "./timing-cook.js";

/**
 * 영업 중 "할 일 없는 시간"을 읽는 순수 projection. 상태를 바꾸지 않는다.
 *
 * - quiet: 받을 주문·들고 있는 요리·끓는 냄비가 없고, 들어오거나 자리에 앉아 주문을 기다리는 손님도 없다.
 *   이때는 시간을 빨리 감아도(시뮬레이션 시각은 그대로, 실제 시간만 빨라짐) 결과가 같다.
 * - closeReason: 더 팔 수 있는 접시가 없어서(SOLD_OUT) 또는 오늘 손님이 다 왔고 기다리는 손님이 없어서
 *   (ALL_SERVED) 남은 영업 시간에 돈·평판이 바뀔 일이 없다. 이때 가게를 일찍 닫을 수 있다.
 *   품절 뒤에 오는 손님은 중립 품절(평판 변화 없음)로 돌아가므로 일찍 닫아도 돈·평판이 같다.
 */
export const SERVICE_CLOSE_REASON = Object.freeze({
  SOLD_OUT: "SOLD_OUT",
  ALL_SERVED: "ALL_SERVED",
});

// 아직 주문하기 전(들어오는 중, 자리로 가는 중, 앉아서 주문하는 중)인 손님.
const WAITING_GUEST_STATES = new Set([
  ORDER_GUEST_STATE.ENTERING,
  ORDER_GUEST_STATE.MOVING_TO_SEAT,
  ORDER_GUEST_STATE.SEATED,
  ORDER_GUEST_STATE.ORDERING,
]);

const SELLABLE_SLOT_STATES = new Set([SALE_SLOT_STATE.AVAILABLE, SALE_SLOT_STATE.ASSIGNED]);

/**
 * snapshot: GameStore snapshot. simulationTimeMs: 지금 시뮬레이션 시각. serviceStartMs: 오늘 영업이 시작된
 * 시뮬레이션 시각(타이머 끝 시각 - durationMs). 영업 중이 아니면 null을 돌려준다.
 */
export function projectServiceFlow(snapshot, { simulationTimeMs, serviceStartMs }) {
  const service = snapshot?.service;
  if (!service || !Number.isFinite(simulationTimeMs) || !Number.isFinite(serviceStartMs)) return null;
  const elapsedMs = Math.max(0, simulationTimeMs - serviceStartMs);
  const upcoming = (service.plans ?? [])
    .map((plan) => plan.arrivalAtMs)
    .filter((arrivalAtMs) => arrivalAtMs > elapsedMs)
    .sort((left, right) => left - right);
  const guests = service.guests ?? [];
  const waitingGuestCount = guests.filter((guest) => WAITING_GUEST_STATES.has(guest.state)).length +
    (service.pendingSeatQueue ?? []).length;
  const activeOrderCount = (service.orders ?? []).filter((order) => order.state === "ACTIVE").length;
  const carriedDishId = service.carriedDishId ?? null;
  const cookRunning = service.timingCook?.state === TIMING_COOK_STATE.RUNNING_ESCROW;
  const day = snapshot.campaign?.day ?? null;
  const slots = snapshot.saleSlots?.day === day ? snapshot.saleSlots?.slots ?? [] : [];
  const sellableSlotCount = slots.filter((slot) => SELLABLE_SLOT_STATES.has(slot.state)).length;
  const handsFree = activeOrderCount === 0 && carriedDishId === null && !cookRunning;
  const quiet = handsFree && waitingGuestCount === 0;
  const scheduledPlansComplete = upcoming.length === 0;
  let closeReason = null;
  if (handsFree && sellableSlotCount === 0) closeReason = SERVICE_CLOSE_REASON.SOLD_OUT;
  else if (quiet && scheduledPlansComplete) closeReason = SERVICE_CLOSE_REASON.ALL_SERVED;
  return freezeDeep({
    elapsedMs,
    remainingArrivals: upcoming.length,
    nextArrivalInMs: upcoming.length > 0 ? upcoming[0] - elapsedMs : null,
    waitingGuestCount,
    activeOrderCount,
    carriedDishId,
    cookRunning,
    sellableSlotCount,
    quiet,
    closeReason,
    // 빨리 감기는 손님을 기다릴 때만 뜻이 있다(닫을 수 있으면 닫기를 권한다).
    canFastForward: quiet && closeReason === null && upcoming.length > 0,
    earlyEnd: {
      scheduledPlansComplete,
      activeOrderCount,
      carriedDishId,
      nonExitedGuestCount: guests.length + (service.pendingSeatQueue ?? []).length,
      sellableSlotCount,
      waitingGuestCount,
      cookRunning,
    },
  });
}
