// 품질 점수(0~100)를 손님이 알아보는 세 등급으로 나눈다. 재료 qualityDistribution의 구간(0~49, 50~79, 80~100)과 같다.
// 등급은 요리 값에도 붙는다. 그래야 모험가가 희귀 재료를 가져온 날이 반갑다.
import { freezeDeep } from "../core/result.js";

export const QUALITY_GRADE = Object.freeze({
  COMMON: "COMMON",
  FINE: "FINE",
  RARE: "RARE",
});

export const QUALITY_GRADE_TABLE = freezeDeep({
  [QUALITY_GRADE.COMMON]: { minimumQuality: 0, label: "일반", color: "#999999", priceBonusBp: 0 },
  [QUALITY_GRADE.FINE]: { minimumQuality: 50, label: "고급", color: "#4a90d9", priceBonusBp: 1_000 },
  [QUALITY_GRADE.RARE]: { minimumQuality: 80, label: "희귀", color: "#d9a94a", priceBonusBp: 2_000 },
});

export function qualityGradeOf(quality) {
  if (!Number.isFinite(quality)) return QUALITY_GRADE.COMMON;
  if (quality >= QUALITY_GRADE_TABLE[QUALITY_GRADE.RARE].minimumQuality) return QUALITY_GRADE.RARE;
  if (quality >= QUALITY_GRADE_TABLE[QUALITY_GRADE.FINE].minimumQuality) return QUALITY_GRADE.FINE;
  return QUALITY_GRADE.COMMON;
}

export function qualityGradeInfo(quality) {
  const grade = qualityGradeOf(quality);
  return Object.freeze({ grade, ...QUALITY_GRADE_TABLE[grade] });
}

/** 재료의 qualityDistribution에서 희귀(80 이상) 구간 확률을 백분율 정수로. 안내 문구용. */
export function rareChancePercent(distribution) {
  if (!Array.isArray(distribution)) return 0;
  const rareMinimum = QUALITY_GRADE_TABLE[QUALITY_GRADE.RARE].minimumQuality;
  const weight = distribution
    .filter((bucket) => bucket.minQuality >= rareMinimum)
    .reduce((sum, bucket) => sum + bucket.weight, 0);
  return Math.round(weight * 100);
}
