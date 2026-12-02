export const PLAN_LIMITS = {
  FREE: 5,
  PRO: 100,
  AGENCY: 400,
} as const;

export type Plan = keyof typeof PLAN_LIMITS;

export function getPlanLimit(plan: string): number {
  switch (plan) {
    case "FREE":
      return PLAN_LIMITS.FREE;
    case "PRO":
      return PLAN_LIMITS.PRO;
    case "AGENCY":
      return PLAN_LIMITS.AGENCY;
    default:
      return PLAN_LIMITS.FREE;
  }
}
