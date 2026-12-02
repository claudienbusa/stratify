import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { openai } from "@/lib/openai";
import { getLanguageName } from "@/lib/translations";
import { prisma } from "@/lib/prisma";
import { hookSchema } from "@/lib/validation";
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

    const rateLimit = await checkRateLimit(userId, "hook");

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

    const parsed = hookSchema.safeParse(body);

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

    const { text, lang = "fr" } = parsed.data;
    const languageName = getLanguageName(lang);

    const completion = await openai.chat.completions.create({
      model: "openai/gpt-oss-20b",
      messages: [
        {
          role: "system",
          content: `You are Stratify, an expert social media copywriter.

Improve ONLY the first sentence (the hook) of the given post to make it more attention-grabbing.

Keep the rest of the post exactly the same.
Write the improved hook entirely in ${languageName}. The selected language takes priority over the source language. Preserve the original meaning and facts.

${profileInstructions
  ? `BRAND INTELLIGENCE PROFILE:
${profileInstructions}

Adapt the hook to the brand identity, target audience, tone and writing style. Respect preferred and avoided vocabulary.`
  : ""}

Do not invent statistics, testimonials or factual claims.
Return the full post with only the improved hook.`,
        },
        { role: "user", content: text },
      ],
      temperature: 0.8,
    });

    const improved = completion.choices[0].message.content || text;

    reservedQuota = null;

    return NextResponse.json({
      success: true,
      improved,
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

    console.error("HOOK_ERROR", error);

    return NextResponse.json(
      { error: "SERVER_ERROR" },
      { status: 500 }
    );
  }
}
