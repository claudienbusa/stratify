import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { prisma } from "@/lib/prisma";
import { getOrCreateUser } from "@/lib/user";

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

    const [contents, campaigns] = await Promise.all([
      prisma.content.findMany({
        where: { userId: user.id },
        orderBy: { createdAt: "desc" },
        take: 100,
        select: {
          id: true,
          originalText: true,
          platforms: true,
          results: true,
          brandVoice: true,
          lang: true,
          favorite: true,
          createdAt: true,
        },
      }),

      prisma.campaign.findMany({
        where: { userId: user.id },
        orderBy: { createdAt: "desc" },
        take: 100,
        select: {
          id: true,
          title: true,
          description: true,
          originalText: true,
          brandVoice: true,
          objective: true,
          lang: true,
          favorite: true,
          results: true,
          createdAt: true,
        },
      }),
    ]);

    const items = [
      ...contents.map((item) => ({
        id: `content:${item.id}`,
        recordId: item.id,
        kind: "content" as const,
        mode: "simple" as const,
        date: item.createdAt.toISOString(),
        preview:
          item.originalText.slice(0, 80) +
          (item.originalText.length > 80 ? "..." : ""),
        originalText: item.originalText,
        platforms: item.platforms,
        results: item.results,
        brandVoice: item.brandVoice,
        lang: item.lang,
        favorite: item.favorite,
      })),

      ...campaigns.map((item) => ({
        id: `campaign:${item.id}`,
        recordId: item.id,
        kind: "campaign" as const,
        mode: "campaign" as const,
        date: item.createdAt.toISOString(),
        preview: (
          item.originalText ||
          item.title ||
          item.description ||
          "Campagne"
        ).slice(0, 80),
        originalText: item.originalText,
        brandVoice: item.brandVoice,
        objective: item.objective,
        lang: item.lang,
        favorite: item.favorite,
        campaign: item.results,
      })),
    ].sort(
      (a, b) =>
        new Date(b.date).getTime() - new Date(a.date).getTime()
    );

    return NextResponse.json({ success: true, items });
  } catch (error) {
    console.error("HISTORY_GET_ERROR", error);

    return NextResponse.json(
      { error: "HISTORY_FETCH_FAILED" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: Request) {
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

    const body = await req.json();

    if (
      typeof body.recordId !== "string" ||
      !body.recordId ||
      typeof body.favorite !== "boolean" ||
      !["content", "campaign"].includes(body.kind)
    ) {
      return NextResponse.json(
        { error: "INVALID_HISTORY_UPDATE" },
        { status: 400 }
      );
    }

    const updated =
      body.kind === "content"
        ? await prisma.content.updateMany({
            where: {
              id: body.recordId,
              userId: user.id,
            },
            data: { favorite: body.favorite },
          })
        : await prisma.campaign.updateMany({
            where: {
              id: body.recordId,
              userId: user.id,
            },
            data: { favorite: body.favorite },
          });

    if (updated.count === 0) {
      return NextResponse.json(
        { error: "HISTORY_ITEM_NOT_FOUND" },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      favorite: body.favorite,
    });
  } catch (error) {
    console.error("HISTORY_PATCH_ERROR", error);

    return NextResponse.json(
      { error: "HISTORY_UPDATE_FAILED" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: Request) {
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

    const body = await req.json();

    if (body.all === true) {
      await prisma.$transaction([
        prisma.content.deleteMany({
          where: { userId: user.id },
        }),
        prisma.campaign.deleteMany({
          where: { userId: user.id },
        }),
      ]);

      return NextResponse.json({ success: true });
    }

    if (
      typeof body.recordId !== "string" ||
      !body.recordId ||
      !["content", "campaign"].includes(body.kind)
    ) {
      return NextResponse.json(
        { error: "INVALID_HISTORY_DELETE" },
        { status: 400 }
      );
    }

    const deleted =
      body.kind === "content"
        ? await prisma.content.deleteMany({
            where: {
              id: body.recordId,
              userId: user.id,
            },
          })
        : await prisma.campaign.deleteMany({
            where: {
              id: body.recordId,
              userId: user.id,
            },
          });

    if (deleted.count === 0) {
      return NextResponse.json(
        { error: "HISTORY_ITEM_NOT_FOUND" },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("HISTORY_DELETE_ERROR", error);

    return NextResponse.json(
      { error: "HISTORY_DELETE_FAILED" },
      { status: 500 }
    );
  }
}
