import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { openai } from "@/lib/openai";
import { getLanguageName } from "@/lib/translations";
import { prisma } from "@/lib/prisma";
import { hashtagsSchema } from "@/lib/validation";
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

    const rateLimit = await checkRateLimit(userId, "hashtags");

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

    const parsed = hashtagsSchema.safeParse(body);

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

    const { text, platform = "linkedin", lang = "fr" } = parsed.data;
    const languageName = getLanguageName(lang);

    const completion = await openai.chat.completions.create({
      model: "openai/gpt-oss-20b",
      messages: [
        {
          role: "system",
          content: `You are Stratify, an expert social media hashtag strategist.

Generate 6 to 10 relevant, high-quality hashtags for a ${platform} post. Use the language ${languageName} for the hashtags whenever appropriate.

${profileInstructions
  ? `BRAND INTELLIGENCE PROFILE:
${profileInstructions}

Use this profile to select hashtags aligned with the brand's industry, audience, positioning and vocabulary. Avoid expressions listed as prohibited.`
  : ""}

Rules:
- Mix popular and niche hashtags.
- Keep hashtags relevant to the actual post.
- No spaces inside hashtags.
- Avoid generic or misleading hashtags.
- Do not invent trends or claim that a hashtag is trending.
- Return ONLY a JSON object with a "hashtags" array.
Example: {"hashtags": ["#Marketing", "#ContentStrategy", "#Freelance"]}`,
        },
        { role: "user", content: text },
      ],
      response_format: { type: "json_object" },
      temperature: 0.6,
    });

    let hashtags: string[] = [];

    try {
      const parsedResult = JSON.parse(
        completion.choices[0].message.content || "{}"
      );

      if (Array.isArray(parsedResult.hashtags)) {
        hashtags = parsedResult.hashtags
          .filter((item: unknown): item is string => typeof item === "string")
          .slice(0, 10);
      }
    } catch {
      hashtags = [];
    }

    reservedQuota = null;

    return NextResponse.json({
      success: true,
      hashtags,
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

    console.error("HASHTAGS_ERROR", error);

    return NextResponse.json(
      { error: "SERVER_ERROR" },
      { status: 500 }
    );
  }
}
