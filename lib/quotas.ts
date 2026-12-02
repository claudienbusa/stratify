import { prisma } from "@/lib/prisma";
import { getPlanLimit } from "@/lib/plans";

export type QuotaResult =
  | {
      allowed: true;
      generations: number;
      limit: number;
      plan: string;
      periodKey: string;
    }
  | {
      allowed: false;
      generations: number;
      limit: number;
      plan: string;
    };

export async function reserveGeneration(
  userId: string
): Promise<QuotaResult> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      plan: true,
      generations: true,
    },
  });

  if (!user) {
    throw new Error("USER_NOT_FOUND");
  }

  const limit = getPlanLimit(user.plan);

  const updated = await prisma.$queryRaw<
    { generations: number; periodKey: string }[]
  >`
    UPDATE "User"
    SET
      "generations" = CASE
        WHEN "generationPeriod" IS NULL
          OR date_trunc(
            'month',
            "generationPeriod"
          ) <> date_trunc(
            'month',
            CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
          )
        THEN 1
        ELSE "generations" + 1
      END,
      "generationPeriod" = date_trunc(
        'month',
        CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
      )
    WHERE
      "id" = ${userId}
      AND (
        "generationPeriod" IS NULL
        OR date_trunc(
          'month',
          "generationPeriod"
        ) <> date_trunc(
          'month',
          CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
        )
        OR "generations" < ${limit}
      )
    RETURNING
      "generations",
      to_char("generationPeriod", 'YYYY-MM-DD') AS "periodKey"
  `;

  if (updated.length === 0) {
    return {
      allowed: false,
      generations: user.generations,
      limit,
      plan: user.plan,
    };
  }

  return {
    allowed: true,
    generations: updated[0].generations,
    limit,
    plan: user.plan,
    periodKey: updated[0].periodKey,
  };
}

export async function releaseGeneration(
  userId: string,
  periodKey: string
): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "User"
    SET "generations" = GREATEST("generations" - 1, 0)
    WHERE
      "id" = ${userId}
      AND to_char(
        date_trunc('month', "generationPeriod"),
        'YYYY-MM-DD'
      ) = ${periodKey}
  `;
}
