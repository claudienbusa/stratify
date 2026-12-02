import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { getOrCreateUser } from "@/lib/user";
import { getPlanLimit } from "@/lib/plans";

export async function GET() {
  try {
    const { userId } = await auth();

    if (!userId) {
      return NextResponse.json(
        { error: "UNAUTHORIZED" },
        { status: 401 }
      );
    }

    const user = await getOrCreateUser();

    if (!user) {
      return NextResponse.json(
        { error: "UNAUTHORIZED" },
        { status: 401 }
      );
    }

    const now = new Date();
    const period = user.generationPeriod;

    const isCurrentMonth =
      period !== null &&
      period.getUTCFullYear() === now.getUTCFullYear() &&
      period.getUTCMonth() === now.getUTCMonth();

    const generations = isCurrentMonth
      ? user.generations
      : 0;

    return NextResponse.json({
      generations,
      limit: getPlanLimit(user.plan),
      plan: user.plan,
    });
  } catch (error) {
    console.error("USAGE_ERROR", error);

    return NextResponse.json(
      { error: "SERVER_ERROR" },
      { status: 500 }
    );
  }
}
