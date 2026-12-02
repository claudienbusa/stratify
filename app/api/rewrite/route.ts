import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { openai } from "@/lib/openai";
import { getLanguageName } from "@/lib/translations";
import { prisma } from "@/lib/prisma";
import { rewriteSchema } from "@/lib/validation";
import { checkRateLimit } from "@/lib/rate-limit";
import { getOrCreateUser } from "@/lib/user";
import {
  reserveGeneration,
  releaseGeneration,
} from "@/lib/quotas";

export async function POST(req: Request) {
  let reservedQuota: {
    userId: string;
    periodKey: string;
  } | null = null;

  try {
    const { userId } = await auth();

    if (!userId) {
      return NextResponse.json(
        { error: "UNAUTHORIZED" },
        { status: 401 }
      );
    }

    const rateLimit = await checkRateLimit(userId, "rewrite");

    if (!rateLimit.success) {
      const retryAfter = Math.max(
        1,
        Math.ceil((rateLimit.reset - Date.now()) / 1000)
      );

      return NextResponse.json(
        { error: "RATE_LIMITED", retryAfter },
        {
          status: 429,
          headers: { "Retry-After": String(retryAfter) },
        }
      );
    }

    let body: unknown;

    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: "INVALID_JSON" },
        { status: 400 }
      );
    }

    const parsed = rewriteSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "INVALID_INPUT" },
        { status: 400 }
      );
    }

    const user = await getOrCreateUser();

    if (!user) {
      return NextResponse.json(
        { error: "UNAUTHORIZED" },
        { status: 401 }
      );
    }

    const brandProfile = await prisma.brandProfile.findUnique({
      where: { userId: user.id },
    });

    const profileInstructions = brandProfile
      ? [
          ["Nom de marque", brandProfile.brandName],
          ["Description", brandProfile.description],
          ["Secteur", brandProfile.industry],
          ["Public cible", brandProfile.targetAudience],
          ["Ton de communication", brandProfile.tone],
          ["Style rédactionnel", brandProfile.writingStyle],
          ["Valeurs et positionnement", brandProfile.values],
          ["Mots à privilégier", brandProfile.preferredWords],
          ["Mots à éviter", brandProfile.avoidedWords],
          ["Instructions supplémentaires", brandProfile.customInstructions],
        ]
          .filter(([, value]) => Boolean(value?.trim()))
          .map(([label, value]) => `${label} : ${value}`)
          .join("\n")
      : "";

    const quota = await reserveGeneration(user.id);

    if (!quota.allowed) {
      return NextResponse.json(
        {
          error: "GENERATION_LIMIT_REACHED",
          generations: quota.generations,
          limit: quota.limit,
          plan: quota.plan,
        },
        { status: 429 }
      );
    }

    reservedQuota = {
      userId: user.id,
      periodKey: quota.periodKey,
    };

    const { text, tone, lang = "fr" } = parsed.data;
    const languageName = getLanguageName(lang);

    const completion = await openai.chat.completions.create({
      model: "openai/gpt-oss-20b",
      messages: [
        {
          role: "system",
          content: `You are Stratify, an expert social media content editor.

Write the rewritten post entirely in ${languageName}. The selected language takes priority over the source language. Preserve the original meaning and important facts.

Requested tone: ${tone || "plus percutant"}.

${profileInstructions
  ? `BRAND INTELLIGENCE PROFILE:
${profileInstructions}

Apply this brand identity consistently. Respect the preferred vocabulary and avoid the prohibited expressions.`
  : ""}

Do not invent statistics, testimonials, customer results or factual claims.
Keep the content natural, clear and appropriate for its social media context.
Return ONLY the rewritten post, nothing else.`,
        },
        { role: "user", content: text },
      ],
      temperature: 0.8,
    });

    const rewritten = completion.choices[0].message.content || "";

    reservedQuota = null;

    return NextResponse.json({
      success: true,
      rewritten,
      quota: {
        generations: quota.generations,
        limit: quota.limit,
        plan: quota.plan,
      },
    });
  } catch (error) {
    if (reservedQuota) {
      try {
        await releaseGeneration(
          reservedQuota.userId,
          reservedQuota.periodKey
        );
      } catch (releaseError) {
        console.error("QUOTA_RELEASE_ERROR", releaseError);
      }
    }

    console.error("REWRITE_ERROR", error);

    return NextResponse.json(
      { error: "SERVER_ERROR" },
      { status: 500 }
    );
  }
}
