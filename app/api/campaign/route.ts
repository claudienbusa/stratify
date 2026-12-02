import { getLanguageCode, getLanguageName } from "@/lib/translations";

import { NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { openai } from "@/lib/openai";
import { prisma } from "@/lib/prisma";
import { getOrCreateUser } from "@/lib/user";
import {
  reserveGeneration,
  releaseGeneration,
} from "@/lib/quotas";
import { checkRateLimit } from "@/lib/rate-limit";



const GOALS: Record<string, string> = {
  engagement: "maximize likes, comments and shares",
  authority: "build expertise, credibility and thought leadership",
  conversion: "drive clicks, leads or sales",
};

export async function POST(req: Request) {
  let reservedQuota: { userId: string; periodKey: string } | null = null;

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

    const rateLimit = await checkRateLimit(user.id, "campaign");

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

    let body: Record<string, unknown>;

    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: "INVALID_JSON" },
        { status: 400 }
      );
    }

    const text =
      typeof body.text === "string" ? body.text.trim() : "";

    const objective =
      typeof body.objective === "string"
        ? body.objective
        : "engagement";

    const brandVoice =
      typeof body.brandVoice === "string"
        ? body.brandVoice.trim()
        : "";

    const lang =
      typeof body.lang === "string" ? body.lang : "fr";

    if (text.length < 50 || text.length > 10000) {
      return NextResponse.json(
        { error: "INVALID_TEXT_LENGTH" },
        { status: 400 }
      );
    }

    if (brandVoice.length > 1000) {
      return NextResponse.json(
        { error: "BRAND_VOICE_TOO_LONG" },
        { status: 400 }
      );
    }

    const goal = GOALS[objective] || GOALS.engagement;
    const languageName = getLanguageName(lang);

    // Retrieve the user's saved Brand Intelligence profile.
    const brandProfile = await prisma.brandProfile.findUnique({
      where: { userId: user.id },
    });

    const profileInstructions = brandProfile
      ? [
          ["Brand name", brandProfile.brandName],
          ["Brand description", brandProfile.description],
          ["Industry", brandProfile.industry],
          ["Target audience", brandProfile.targetAudience],
          ["Communication tone", brandProfile.tone],
          ["Writing style", brandProfile.writingStyle],
          ["Brand values and positioning", brandProfile.values],
          ["Preferred words and expressions", brandProfile.preferredWords],
          ["Words and expressions to avoid", brandProfile.avoidedWords],
          ["Additional brand instructions", brandProfile.customInstructions],
        ]
          .filter(([, value]) => Boolean(value?.trim()))
          .map(([label, value]) => `${label}: ${value}`)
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

    reservedQuota = { userId: user.id, periodKey: quota.periodKey };

    const voice = [
      profileInstructions
        ? `\n\nBRAND INTELLIGENCE PROFILE:\n${profileInstructions}\nUse this profile consistently throughout all seven campaign days.`
        : "",
      brandVoice
        ? `\n\nADDITIONAL BRAND VOICE: Follow this direction strictly: "${brandVoice}".`
        : "",
    ].join("");

    const completion = await openai.chat.completions.create({
      model: "openai/gpt-oss-20b",
      messages: [
        {
          role: "system",
          content: `You are Stratify, an expert content strategist.

Create a complete 7-day social media campaign from one source content.
Main goal: ${goal}${voice}

IMPORTANT: Write the entire campaign (title, strategy, all posts) in ${languageName}.

Respond ONLY with valid JSON in this exact shape:
{
  "campaignTitle": "string",
  "strategy": "1-2 sentence strategy summary",
  "days": [
    {
      "day": 1,
      "theme": "Teaser",
      "platform": "linkedin",
      "post": "full ready-to-publish post",
      "goal": "why this post exists",
      "bestTime": "Tue 9am"
    }
  ]
}

Rules:
- Exactly 7 days
- Day 1: Teaser
- Days 2-3: Value
- Day 4: Social proof or story
- Day 5: Deep dive / education
- Day 6: Question or engagement
- Day 7: Clear CTA
- Alternate platforms: linkedin, twitter, instagram, tiktok
- Every post must be ready to publish
- Keep the brand identity consistent across all seven days
- Respect preferred words and avoid prohibited expressions
- Never invent testimonials, statistics, customer results or factual claims
- Write everything in ${languageName}`,
        },
        {
          role: "user",
          content: `Source content:\n\n${text}`,
        },
      ],
      response_format: { type: "json_object" },
      temperature: 0.7,
    });

    const campaign = JSON.parse(
      completion.choices[0].message.content || "{}"
    );

    if (
      typeof campaign.campaignTitle !== "string" ||
      !Array.isArray(campaign.days)
    ) {
      throw new Error("INVALID_CAMPAIGN_RESPONSE");
    }

    await prisma.campaign.create({
      data: {
        title: campaign.campaignTitle,
        description:
          typeof campaign.strategy === "string"
            ? campaign.strategy
            : null,
        originalText: text,
        brandVoice: brandVoice || null,
        objective: Object.hasOwn(GOALS, objective)
          ? objective
          : "engagement",
        lang: getLanguageCode(lang),
        results: campaign,
        userId: user.id,
      },
    });

    reservedQuota = null;

    return NextResponse.json({
      success: true,
      campaign,
      quota: {
        generations: quota.generations,
        limit: quota.limit,
        plan: quota.plan,
      },
    });
  } catch (e) {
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

    console.error("CAMPAIGN_ERROR", e);

    return NextResponse.json(
      { error: "SERVER_ERROR" },
      { status: 500 }
    );
  }
}
