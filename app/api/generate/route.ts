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



const TIKTOK_LABELS: Record<string, {
  hook: string;
  visual: string;
  onScreen: string;
  body: string;
  cta: string;
}> = {
  fr: {
    hook: "Accroche (0-3s):",
    visual: "Visuel:",
    onScreen: "Texte à l'écran:",
    body: "Texte parlé:",
    cta: "Appel à l'action:",
  },
  en: {
    hook: "Hook (0-3s):",
    visual: "Visual:",
    onScreen: "On-screen text:",
    body: "Spoken text:",
    cta: "Call to action:",
  },
  es: {
    hook: "Gancho (0-3s):",
    visual: "Visual:",
    onScreen: "Texto en pantalla:",
    body: "Texto hablado:",
    cta: "Llamada a la acción:",
  },
  pt: {
    hook: "Gancho (0-3s):",
    visual: "Visual:",
    onScreen: "Texto na tela:",
    body: "Texto falado:",
    cta: "Chamada para ação:",
  },
  zh: {
    hook: "开场钩子（0-3秒）：",
    visual: "画面：",
    onScreen: "屏幕文字：",
    body: "口播：",
    cta: "行动号召：",
  },
  hi: {
    hook: "हुक (0-3 सेकंड):",
    visual: "दृश्य:",
    onScreen: "स्क्रीन पर टेक्स्ट:",
    body: "बोला गया संवाद:",
    cta: "कार्रवाई का आह्वान:",
  },
  ar: {
    hook: "الخطاف (0-3 ثوانٍ):",
    visual: "المشهد:",
    onScreen: "النص على الشاشة:",
    body: "النص المنطوق:",
    cta: "الدعوة إلى اتخاذ إجراء:",
  },
  de: {
    hook: "Hook (0-3s):",
    visual: "Bild:",
    onScreen: "Texteinblendung:",
    body: "Gesprochener Text:",
    cta: "Handlungsaufforderung:",
  },
  ja: {
    hook: "フック（0～3秒）：",
    visual: "映像：",
    onScreen: "画面上のテキスト：",
    body: "話す内容：",
    cta: "行動喚起：",
  },
  id: {
    hook: "Hook (0-3 detik):",
    visual: "Visual:",
    onScreen: "Teks di layar:",
    body: "Naskah lisan:",
    cta: "Ajakan bertindak:",
  },
};

const ALLOWED_PLATFORMS = [
  "linkedin",
  "twitter",
  "instagram",
  "tiktok",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeTikTokScript(value: unknown, lang: string): void {
  if (!isRecord(value) || !isRecord(value.tiktok)) return;

  const script = value.tiktok.script;
  if (typeof script !== "string") return;

  const labels = TIKTOK_LABELS[lang] || TIKTOK_LABELS.en;

  const rules: Array<[RegExp, string]> = [
    [/^(\s*)(?:[-•]\s*)?(?:\*\*)?(?:Hook(?:\s*\([^)]*\))?|Accroche(?:\s*\([^)]*\))?|Gancho(?:\s*\([^)]*\))?|الخطاف|हुक|フック)\s*[:：]\s*(?:\*\*)?/iu, labels.hook],
    [/^(\s*)(?:[-•]\s*)?(?:\*\*)?(?:Visuals?|Visuels?|Visuales?|Visuais?|Bild|Bilder|दृश्य|المشهد|映像)\s*[:：]\s*(?:\*\*)?/iu, labels.visual],
    [/^(\s*)(?:[-•]\s*)?(?:\*\*)?(?:On[\s-]?screen\s+text|Texte\s+[àa]\s+l['’]écran|Texto\s+en\s+pantalla|Texto\s+na\s+tela|Texteinblendung|النص\s+على\s+الشاشة|स्क्रीन\s+पर\s+टेक्स्ट|画面上のテキスト)\s*[:：]\s*(?:\*\*)?/iu, labels.onScreen],
    [/^(\s*)(?:[-•]\s*)?(?:\*\*)?(?:Body(?:\s*\([^)]*\))?|Texte\s+parlé|Texto\s+hablado|Texto\s+falado|Gesprochener\s+Text|النص\s+المنطوق|बोला\s+गया\s+संवाद|話す内容)\s*[:：]\s*(?:\*\*)?/iu, labels.body],
    [/^(\s*)(?:[-•]\s*)?(?:\*\*)?(?:CTA|Appel\s+[àa]\s+l['’]action|Llamada\s+a\s+la\s+acción|Chamada\s+para\s+ação|Handlungsaufforderung|الدعوة\s+إلى\s+اتخاذ\s+إجراء|कार्रवाई\s+का\s+आह्वान|行動喚起)\s*[:：]\s*(?:\*\*)?/iu, labels.cta],
  ];

  value.tiktok.script = script
    .split(/\r?\n/)
    .map((line) => {
      for (const [pattern, label] of rules) {
        if (pattern.test(line)) {
          return line.replace(
            pattern,
            (_match, indentation: string) => `${indentation}${label} `
          );
        }
      }
      return line;
    })
    .join("\n");
}
function getValidationIssues(
  value: unknown,
  platforms: string[],
  sourceText: string,
  lang: string
): string[] {
  const issues: string[] = [];

  if (!isRecord(value)) {
    return ["The response must be a JSON object."];
  }

  const unsupportedClaims = [
    {
      label: "unsupported one-click promise",
      pattern: /(?:\ben\s+(?:un|1)\s+clic\b|\b(?:un|1)\s+seul\s+clic\b|\bd['’]un\s+seul\s+clic\b|\ben\s+un\s+clin\s+d['’]oeil\b|\ben\s+un\s+clin\s+d['’]œil\b|\bin one click\b|\bone-click\b)/iu,
    },
    {
      label: "unsupported visual consistency claim",
      pattern: /(?:cohérence visuelle|visual consistency)/iu,
    },
    {
      label: "unsupported free offer",
      pattern: /(?:gratuit(?:e|es|s|ement)?|free trial|free of charge)/iu,
    },
    {
      label: "unsupported guarantee",
      pattern: /(?:garanti(?:e|s|es)?|guaranteed|guarantee)/iu,
    },
    {
      label: "unsupported link-in-bio instruction",
      pattern: /(?:lien en bio|link in bio)/iu,
    },
    {
      label: "unsupported claim connecting one content item to a 7-day campaign",
      pattern: /(?:un seul|une seule|un)\s+(?:contenu|texte|article|idée)[\s\S]{0,120}(?:campagne|7\s*jours)/iu,
    },
  ];

  for (const platform of platforms) {
    const entry = value[platform];

    if (!isRecord(entry)) {
      issues.push(`Missing or invalid result for ${platform}.`);
      continue;
    }

    let publicationText = "";

    if (platform === "linkedin" && typeof entry.post === "string") {
      publicationText = entry.post;
    } else if (platform === "twitter") {
      publicationText = Array.isArray(entry.thread)
        ? entry.thread.filter((item): item is string => typeof item === "string").join("\n")
        : typeof entry.post === "string"
          ? entry.post
          : "";
    } else if (platform === "instagram" && typeof entry.caption === "string") {
      publicationText = entry.caption;
    } else if (platform === "tiktok" && typeof entry.script === "string") {
      publicationText = entry.script;
    }

    for (const claim of unsupportedClaims) {
      if (claim.pattern.test(publicationText) && !claim.pattern.test(sourceText)) {
        issues.push(`${platform}: ${claim.label}. Remove or rewrite it using only source-supported facts.`);
      }
    }

    if (
      typeof entry.score !== "number" ||
      !Number.isInteger(entry.score) ||
      entry.score < 1 ||
      entry.score > 10
    ) {
      issues.push(`${platform}: score must be an integer from 1 to 10.`);
    }

    if (platform === "twitter") {
      const tweets: unknown[] = Array.isArray(entry.thread)
        ? entry.thread
        : typeof entry.post === "string"
          ? [entry.post]
          : [];

      if (tweets.length === 0) {
        issues.push("Twitter: a non-empty post is required.");
        continue;
      }

      if (tweets.length > 6) {
        issues.push("Twitter: a thread cannot contain more than 6 posts.");
      }

      tweets.forEach((tweet, index) => {
        if (typeof tweet !== "string" || !tweet.trim()) {
          issues.push(`Twitter: post ${index + 1} is empty or invalid.`);
        } else if (tweet.length > 240) {
          issues.push(
            `Twitter: post ${index + 1} has ${tweet.length} characters; maximum is 240.`
          );
        }
      });

      continue;
    }

    const field =
      platform === "linkedin"
        ? "post"
        : platform === "instagram"
          ? "caption"
          : "script";

    if (
      typeof entry[field] !== "string" ||
      !String(entry[field]).trim()
    ) {
      issues.push(`${platform}: the "${field}" field is missing or empty.`);
      continue;
    }

    if (platform === "tiktok") {
      const script = entry.script as string;
      const labels = TIKTOK_LABELS[lang] || TIKTOK_LABELS.en;

      const requiredSections = [
        labels.hook,
        labels.visual,
        labels.onScreen,
        labels.body,
        labels.cta,
      ];

      for (const section of requiredSections) {
        if (!script.includes(section)) {
          issues.push(`TikTok: missing section "${section}".`);
        }
      }

      const spokenStart = script.indexOf(labels.body);
      const ctaStart =
        spokenStart >= 0
          ? script.indexOf(labels.cta, spokenStart + labels.body.length)
          : -1;

      if (spokenStart >= 0 && ctaStart > spokenStart) {
        const spokenWords = script
          .slice(spokenStart + labels.body.length, ctaStart)
          .trim()
          .split(/\s+/)
          .filter(Boolean);

        if (spokenWords.length < 45 || spokenWords.length > 75) {
          issues.push(
            `TikTok: spoken body has ${spokenWords.length} words; it must contain 45-75 words.`
          );
        }
      } else {
        issues.push("TikTok: spoken body must appear before the call to action.");
      }
    }
  }

  return [...new Set(issues)];
}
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

    const rateLimit = await checkRateLimit(user.id, "generate");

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

    const platforms = body.platforms ?? ["linkedin", "twitter"];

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

    if (
      !Array.isArray(platforms) ||
      platforms.length === 0 ||
      platforms.length > 4 ||
      !platforms.every(
        (platform) =>
          typeof platform === "string" &&
          ALLOWED_PLATFORMS.includes(platform)
      )
    ) {
      return NextResponse.json(
        { error: "INVALID_PLATFORMS" },
        { status: 400 }
      );
    }

    if (brandVoice.length > 1000) {
      return NextResponse.json(
        { error: "BRAND_VOICE_TOO_LONG" },
        { status: 400 }
      );
    }

    const selectedPlatforms = [
      ...new Set(platforms as string[]),
    ];

    const languageName = getLanguageName(lang);
    const tiktokLabels = TIKTOK_LABELS[lang] || TIKTOK_LABELS.en;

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
        ? `\n\nBRAND INTELLIGENCE PROFILE:\n${profileInstructions}\nUse this profile to personalize the content while respecting all factual accuracy rules.`
        : "",
      brandVoice
        ? `\n\nADDITIONAL BRAND VOICE: Follow this direction closely: "${brandVoice}". Adapt vocabulary, tone, rhythm and level of formality.`
        : "",
    ].join("");

    const systemPrompt = `You are Stratify, an expert international social media strategist and conversion-focused copywriter.

Your mission is to transform source material into distinct, ready-to-publish content for these requested platforms: ${selectedPlatforms.join(", ")}.

LANGUAGE:
Write every final publication in ${languageName}. Translate the source when necessary.

FACTUAL ACCURACY:
- Use the supplied source as the only source of factual information.
- Never invent product features, prices, discounts, free trials, customer testimonials, statistics, guarantees or results.
- Never claim that a product is free unless the source explicitly says so.
- Do not turn an intention or aspiration into an existing feature.
- Preserve the real meaning of the source.
${voice}

GENERAL QUALITY:
- Every publication must be ready to copy and publish.
- Start with a specific, compelling hook.
- Communicate one clear central idea.
- Prefer concrete details over generic marketing phrases.
- Avoid clichés, exaggerated claims and repetitive openings.
- Use natural language, not robotic or overly promotional wording.
- Adapt the message to the audience and purpose of each platform.
- Give each platform a genuinely different angle. Do not simply shorten or rephrase the same post four times.
- Include a natural call to action that is supported by the source.
- Give an honest quality score from 1 to 10 based on clarity, originality, platform fit and factual accuracy.

PLATFORM RULES:

LINKEDIN:
- Create a professional and useful publication, ideally 700 to 1,200 characters.
- Open with a strong business insight, problem or relatable observation.
- Develop the idea with short paragraphs.
- Explain the practical value for professionals or businesses.
- Finish with a thoughtful question or relevant call to action.
- Use no more than 5 relevant hashtags.

TWITTER / X:
- Produce ONE complete, independent post.
- Maximum 240 characters, including spaces and hashtags.
- Make the central idea immediately understandable.
- Use concise, memorable language.
- Prefer 0 to 2 relevant hashtags.
- Do not create a thread.
- Never exceed the character limit.

INSTAGRAM:
- Create an engaging caption with a strong first line.
- Use visual, accessible and human language.
- Include a natural invitation to comment, save or share when relevant.
- Use 5 to 8 relevant hashtags at the end.
- Avoid generic or unrelated hashtags.

TIKTOK:
- Create a natural spoken video script of approximately 20 to 35 seconds.
- Include these sections:
  ${tiktokLabels.hook}
  ${tiktokLabels.visual}
  ${tiktokLabels.onScreen}
  ${tiktokLabels.body}
  ${tiktokLabels.cta}
- Every heading, visual direction, on-screen text and spoken line must be written in ${languageName}.
- Use short, natural sentences.
- Make the opening immediately interesting.
- The script must be practical to film, not just a promotional paragraph.

OUTPUT:
Return ONLY valid JSON. No Markdown fences, explanations or text outside JSON.
Include only the requested platforms.
Use exactly these fields:

{
  "linkedin": { "post": "publication text", "score": 8 },
  "twitter": { "post": "maximum 240 characters", "score": 8 },
  "instagram": { "caption": "caption and hashtags", "score": 8 },
  "tiktok": { "script": "complete video script", "score": 8 }
}

Only include the keys for platforms actually requested.`;

    const completion = await openai.chat.completions.create({
      model: "openai/gpt-oss-20b",
      messages: [
        {
          role: "system",
          content: systemPrompt,
        },
        {
          role: "user",
          content: `SOURCE CONTENT:\n\n${text}`,
        },
      ],
      response_format: { type: "json_object" },
      temperature: 0.75,
    });

    const aiContent = completion.choices[0]?.message?.content;

    if (!aiContent) {
      throw new Error("EMPTY_AI_RESPONSE");
    }

    let results = JSON.parse(aiContent);
    normalizeTikTokScript(results, lang);
    let issues = getValidationIssues(results, selectedPlatforms, text, lang);

    // One automatic correction attempt if the AI ignores a requirement.
    if (issues.length > 0) {
      console.warn("AI_OUTPUT_REPAIR_REQUIRED", issues);

      const repairCompletion = await openai.chat.completions.create({
        model: "openai/gpt-oss-20b",
        messages: [
          {
            role: "system",
            content: systemPrompt,
          },
          {
            role: "user",
            content: `SOURCE CONTENT:\n\n${text}`,
          },
          {
            role: "assistant",
            content: JSON.stringify(results),
          },
          {
            role: "user",
            content: `Correct every issue listed below. Use only facts supported by the source. Never invent features, prices, offers, links or guarantees. Do not add a link in bio unless the source explicitly provides one. Do not promise one-click or instant results unless the source explicitly supports that claim. For TikTok, use these exact headings on separate lines: ${tiktokLabels.hook}, ${tiktokLabels.visual}, ${tiktokLabels.onScreen}, ${tiktokLabels.body}, ${tiktokLabels.cta}. All TikTok headings, visual directions, on-screen text and spoken lines must be in ${languageName}. The spoken body must contain 45 to 75 words. Keep each X post at or below 240 characters. Preserve all requested platforms and JSON fields. Return only valid JSON.\n\nISSUES:\n${issues.join("\n")}` ,
          },
        ],
        response_format: { type: "json_object" },
        temperature: 0.4,
      });

      const repairedContent =
        repairCompletion.choices[0]?.message?.content;

      if (!repairedContent) {
        throw new Error("EMPTY_AI_REPAIR_RESPONSE");
      }

      const repairedResults: unknown = JSON.parse(repairedContent);

      if (!isRecord(repairedResults)) {
        throw new Error("INVALID_AI_REPAIR_JSON");
      }

      // Keep the original results. Replace only platforms whose
      // corrected result is complete and passes its own validation.
      const mergedResults: Record<string, unknown> = isRecord(results)
        ? { ...results }
        : {};

      for (const platform of selectedPlatforms) {
        const candidate = repairedResults[platform];

        if (!isRecord(candidate)) {
          continue;
        }

        const candidateWrapper: Record<string, unknown> = {
          [platform]: candidate,
        };

        normalizeTikTokScript(candidateWrapper, lang);

        const candidateIssues = getValidationIssues(
          candidateWrapper,
          [platform],
          text,
          lang
        );

        if (candidateIssues.length === 0) {
          mergedResults[platform] = candidateWrapper[platform];
        }
      }

      results = mergedResults;
      normalizeTikTokScript(results, lang);
      issues = getValidationIssues(results, selectedPlatforms, text, lang);

      if (issues.length > 0) {
        throw new Error(
          `AI_OUTPUT_VALIDATION_FAILED: ${issues.join("; ")}`
        );
      }
    }

    await prisma.content.create({
      data: {
        originalText: text,
        platforms: selectedPlatforms,
        results,
        brandVoice: brandVoice || null,
        lang: getLanguageCode(lang),
        userId: user.id,
      },
    });

    reservedQuota = null;

    return NextResponse.json({
      success: true,
      results,
      quota: {
        generations: quota.generations,
        limit: quota.limit,
        plan: quota.plan,
      },
    });
  } catch (e) {
    if (reservedQuota) {
      try {
        await releaseGeneration(reservedQuota.userId, reservedQuota.periodKey);
      } catch (releaseError) {
        console.error("QUOTA_RELEASE_ERROR", releaseError);
      }
    }

    console.error("GENERATION_ERROR", e);

    return NextResponse.json(
      { error: "SERVER_ERROR" },
      { status: 500 }
    );
  }
}
