import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { brandProfileSchema } from "@/lib/validation";
import { prisma } from "@/lib/prisma";
import { getOrCreateUser } from "@/lib/user";

const emptyProfile = {
  brandName: "",
  description: "",
  industry: "",
  targetAudience: "",
  tone: "",
  writingStyle: "",
  values: "",
  preferredWords: "",
  avoidedWords: "",
  customInstructions: "",
};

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

    const profile = await prisma.brandProfile.findUnique({
      where: { userId: user.id },
    });

    return NextResponse.json({
      profile: profile ?? emptyProfile,
    });
  } catch (error) {
    console.error("BRAND_PROFILE_GET_ERROR", error);

    return NextResponse.json(
      { error: "SERVER_ERROR" },
      { status: 500 }
    );
  }
}

export async function PUT(req: Request) {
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

    const body: unknown = await req.json();
    const parsed = brandProfileSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "INVALID_PROFILE",
          details: parsed.error.flatten(),
        },
        { status: 400 }
      );
    }

    const profile = await prisma.brandProfile.upsert({
      where: { userId: user.id },
      create: {
        ...parsed.data,
        userId: user.id,
      },
      update: parsed.data,
    });

    return NextResponse.json({
      success: true,
      profile,
    });
  } catch (error) {
    console.error("BRAND_PROFILE_PUT_ERROR", error);

    return NextResponse.json(
      { error: "SERVER_ERROR" },
      { status: 500 }
    );
  }
}
