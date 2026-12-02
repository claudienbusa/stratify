
"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useClerk } from "@clerk/nextjs";
import { translations, Lang } from "@/lib/translations";

const LANG_KEY = "stratify_lang";

type BrandProfile = {
  brandName: string;
  description: string;
  industry: string;
  targetAudience: string;
  tone: string;
  writingStyle: string;
  values: string;
  preferredWords: string;
  avoidedWords: string;
  customInstructions: string;
};

const emptyProfile: BrandProfile = {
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

export default function SettingsPage() {
  const { signOut } = useClerk();

  const [lang, setLang] = useState<Lang>("fr");
  const t = translations[lang] || translations.fr;

  const [plan, setPlan] = useState("FREE");
  const [generations, setGenerations] = useState(0);
  const [limit, setLimit] = useState(5);
  const [loading, setLoading] = useState(true);
  const [usageError, setUsageError] = useState(false);

  const [brandProfile, setBrandProfile] =
    useState<BrandProfile>(emptyProfile);
  const [brandLoading, setBrandLoading] = useState(true);
  const [brandSaving, setBrandSaving] = useState(false);
  const [brandMessage, setBrandMessage] = useState("");

  useEffect(() => {
    const saved = localStorage.getItem(LANG_KEY) as Lang | null;

    if (saved && translations[saved]) {
      setLang(saved);
    }

    let active = true;

    async function loadUsage() {
      try {
        const response = await fetch("/api/usage", {
          method: "GET",
          cache: "no-store",
        });

        if (!response.ok) {
          throw new Error("Impossible de récupérer les statistiques");
        }

        const data = (await response.json()) as {
          generations?: number;
          limit?: number;
          plan?: string;
        };

        if (!active) return;

        setGenerations(
          typeof data.generations === "number" ? data.generations : 0
        );
        setLimit(typeof data.limit === "number" ? data.limit : 5);
        setPlan(typeof data.plan === "string" ? data.plan : "FREE");
        setUsageError(false);
      } catch (error) {
        console.error("SETTINGS_USAGE_ERROR", error);

        if (active) setUsageError(true);
      } finally {
        if (active) setLoading(false);
      }
    }

    async function loadBrandProfile() {
      try {
        const response = await fetch("/api/brand-profile", {
          method: "GET",
          cache: "no-store",
        });

        if (!response.ok) {
          throw new Error("Impossible de charger le profil de marque");
        }

        const data = (await response.json()) as {
          profile?: Partial<BrandProfile>;
        };

        if (active && data.profile) {
          setBrandProfile({
            ...emptyProfile,
            ...data.profile,
          });
        }
      } catch (error) {
        console.error("BRAND_PROFILE_LOAD_ERROR", error);

        if (active) {
          setBrandMessage(
            "Impossible de charger le profil. Actualise la page."
          );
        }
      } finally {
        if (active) setBrandLoading(false);
      }
    }

    loadUsage();
    loadBrandProfile();

    return () => {
      active = false;
    };
  }, []);

  const changeLang = (newLang: Lang) => {
    setLang(newLang);
    localStorage.setItem(LANG_KEY, newLang);
  };

  const updateBrandField = (
    field: keyof BrandProfile,
    value: string
  ) => {
    setBrandProfile((current) => ({
      ...current,
      [field]: value,
    }));
  };

  const saveBrandProfile = async () => {
    setBrandSaving(true);
    setBrandMessage("");

    try {
      const response = await fetch("/api/brand-profile", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(brandProfile),
      });

      const data = (await response.json()) as {
        error?: string;
        profile?: Partial<BrandProfile>;
      };

      if (!response.ok) {
        throw new Error(data.error || "SAVE_FAILED");
      }

      if (data.profile) {
        setBrandProfile({
          ...emptyProfile,
          ...data.profile,
        });
      }

      setBrandMessage(
        lang === "fr"
          ? "Profil de marque enregistré avec succès."
          : "Brand profile saved successfully."
      );
    } catch (error) {
      console.error("BRAND_PROFILE_SAVE_ERROR", error);

      setBrandMessage(
        lang === "fr"
          ? "Erreur lors de l'enregistrement. Réessaie."
          : "Could not save your profile. Please try again."
      );
    } finally {
      setBrandSaving(false);
    }
  };

  const progress =
    limit > 0 ? Math.min((generations / limit) * 100, 100) : 0;

  const isFrench = lang === "fr";

  const inputClass =
    "w-full rounded-xl px-4 py-3 text-sm bg-slate-950 border border-slate-700 text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500";

  const labelClass =
    "block text-sm font-medium text-slate-300 mb-2";

  return (
    <div className="min-h-screen bg-slate-950 text-white">
      <header className="border-b border-slate-800">
        <div className="max-w-3xl mx-auto px-4 h-14 flex items-center justify-between">
          <Link href="/" className="font-bold text-violet-400">
            Stratify
          </Link>

          <div className="flex items-center gap-3">
            <select
              value={lang}
              onChange={(e) => changeLang(e.target.value as Lang)}
              className="text-xs bg-transparent border border-slate-700 rounded px-2 py-1"
            >
              <option value="fr">Français</option>
              <option value="en">English</option>
              <option value="es">Español</option>
              <option value="pt">Português</option>
              <option value="zh">中文</option>
              <option value="hi">हिन्दी</option>
              <option value="ar">العربية</option>
              <option value="de">Deutsch</option>
              <option value="ja">日本語</option>
              <option value="id">Bahasa</option>
            </select>

            <Link
              href="/dashboard"
              className="text-xs px-3 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-900"
            >
              {String(t.studio)}
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 py-10">
        <h1 className="text-2xl font-bold mb-8">
          {isFrench ? "Paramètres" : "Settings"}
        </h1>

        <section className="rounded-2xl border border-slate-800 bg-slate-900/50 p-6 mb-6">
          <h2 className="font-semibold mb-4">
            {isFrench ? "Ton plan" : "Your plan"}
          </h2>

          <div className="flex items-center justify-between">
            <div>
              <div className="text-xl font-bold text-violet-400">
                {plan}
              </div>

              <div className="text-sm text-slate-400 mt-1">
                {loading
                  ? isFrench
                    ? "Chargement..."
                    : "Loading..."
                  : `${generations} / ${limit} ${
                      isFrench
                        ? "générations ce mois"
                        : "generations this month"
                    }`}
              </div>
            </div>

            <Link
              href="/pricing"
              className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-sm font-medium"
            >
              {isFrench ? "Changer de plan" : "Change plan"}
            </Link>
          </div>

          <div className="mt-4 h-2 bg-slate-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-violet-500 rounded-full transition-all"
              style={{ width: `${progress}%` }}
            />
          </div>

          {usageError && (
            <p className="text-sm text-red-400 mt-3">
              {isFrench
                ? "Impossible de charger tes statistiques. Réessaie en actualisant la page."
                : "Could not load your usage. Please refresh the page."}
            </p>
          )}
        </section>

        <section className="rounded-2xl border border-violet-500/30 bg-gradient-to-br from-violet-950/40 to-slate-900/80 p-6 mb-6">
          <div className="mb-6">
            <div className="text-xs uppercase tracking-widest text-violet-400 font-semibold mb-2">
              STRATIFY INTELLIGENCE
            </div>

            <h2 className="text-xl font-bold mb-2">
              Brand Intelligence
            </h2>

            <p className="text-sm text-slate-400 leading-relaxed">
              {isFrench
                ? "Définis l'identité de ta marque. Stratify utilisera automatiquement ces informations pour personnaliser tes contenus générés par l'IA."
                : "Define your brand identity. Stratify will automatically use this information to personalize your AI-generated content."}
            </p>
          </div>

          {brandLoading ? (
            <p className="text-sm text-slate-400">
              {isFrench ? "Chargement du profil..." : "Loading profile..."}
            </p>
          ) : (
            <div className="space-y-5">
              <div>
                <label className={labelClass}>
                  {isFrench ? "Nom de la marque" : "Brand name"}
                </label>
                <input
                  className={inputClass}
                  value={brandProfile.brandName}
                  onChange={(e) =>
                    updateBrandField("brandName", e.target.value)
                  }
                  placeholder={
                    isFrench
                      ? "Ex. : Stratify, Ma Boutique..."
                      : "E.g. Stratify, My Business..."
                  }
                  maxLength={120}
                />
              </div>

              <div>
                <label className={labelClass}>
                  {isFrench ? "Description de la marque" : "Brand description"}
                </label>
                <textarea
                  className={inputClass}
                  rows={3}
                  value={brandProfile.description}
                  onChange={(e) =>
                    updateBrandField("description", e.target.value)
                  }
                  placeholder={
                    isFrench
                      ? "Que propose ton entreprise ? Qu'est-ce qui la rend unique ?"
                      : "What does your business offer? What makes it unique?"
                  }
                  maxLength={2000}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className={labelClass}>
                    {isFrench ? "Secteur d'activité" : "Industry"}
                  </label>
                  <input
                    className={inputClass}
                    value={brandProfile.industry}
                    onChange={(e) =>
                      updateBrandField("industry", e.target.value)
                    }
                    placeholder={
                      isFrench ? "Ex. : Technologie" : "E.g. Technology"
                    }
                    maxLength={150}
                  />
                </div>

                <div>
                  <label className={labelClass}>
                    {isFrench ? "Public cible" : "Target audience"}
                  </label>
                  <input
                    className={inputClass}
                    value={brandProfile.targetAudience}
                    onChange={(e) =>
                      updateBrandField("targetAudience", e.target.value)
                    }
                    placeholder={
                      isFrench
                        ? "À qui t'adresses-tu ?"
                        : "Who are your customers?"
                    }
                    maxLength={500}
                  />
                </div>
              </div>

              <div>
                <label className={labelClass}>
                  {isFrench ? "Ton de communication" : "Communication tone"}
                </label>
                <input
                  className={inputClass}
                  value={brandProfile.tone}
                  onChange={(e) =>
                    updateBrandField("tone", e.target.value)
                  }
                  placeholder={
                    isFrench
                      ? "Ex. : Professionnel, chaleureux, audacieux..."
                      : "E.g. Professional, friendly, bold..."
                  }
                  maxLength={300}
                />
              </div>

              <div>
                <label className={labelClass}>
                  {isFrench ? "Style rédactionnel" : "Writing style"}
                </label>
                <textarea
                  className={inputClass}
                  rows={2}
                  value={brandProfile.writingStyle}
                  onChange={(e) =>
                    updateBrandField("writingStyle", e.target.value)
                  }
                  placeholder={
                    isFrench
                      ? "Ex. : Direct, pédagogique, concis, narratif..."
                      : "E.g. Direct, educational, concise, storytelling..."
                  }
                  maxLength={500}
                />
              </div>

              <div>
                <label className={labelClass}>
                  {isFrench ? "Valeurs et positionnement" : "Values and positioning"}
                </label>
                <textarea
                  className={inputClass}
                  rows={3}
                  value={brandProfile.values}
                  onChange={(e) =>
                    updateBrandField("values", e.target.value)
                  }
                  placeholder={
                    isFrench
                      ? "Quelles sont les valeurs et les engagements de ta marque ?"
                      : "What are your brand's values and commitments?"
                  }
                  maxLength={1000}
                />
              </div>

              <div>
                <label className={labelClass}>
                  {isFrench ? "Mots et expressions à privilégier" : "Preferred words and expressions"}
                </label>
                <textarea
                  className={inputClass}
                  rows={2}
                  value={brandProfile.preferredWords}
                  onChange={(e) =>
                    updateBrandField("preferredWords", e.target.value)
                  }
                  placeholder={
                    isFrench
                      ? "Les mots que l'IA devrait utiliser..."
                      : "Words your AI content should use..."
                  }
                  maxLength={1000}
                />
              </div>

              <div>
                <label className={labelClass}>
                  {isFrench ? "Mots et expressions à éviter" : "Words and expressions to avoid"}
                </label>
                <textarea
                  className={inputClass}
                  rows={2}
                  value={brandProfile.avoidedWords}
                  onChange={(e) =>
                    updateBrandField("avoidedWords", e.target.value)
                  }
                  placeholder={
                    isFrench
                      ? "Les mots et formulations à ne jamais utiliser..."
                      : "Words and phrases to avoid..."
                  }
                  maxLength={1000}
                />
              </div>

              <div>
                <label className={labelClass}>
                  {isFrench ? "Instructions personnalisées pour l'IA" : "Custom AI instructions"}
                </label>
                <textarea
                  className={inputClass}
                  rows={4}
                  value={brandProfile.customInstructions}
                  onChange={(e) =>
                    updateBrandField("customInstructions", e.target.value)
                  }
                  placeholder={
                    isFrench
                      ? "Ajoute toutes les consignes particulières que Stratify doit respecter..."
                      : "Add any special instructions Stratify should follow..."
                  }
                  maxLength={2000}
                />
              </div>

              {brandMessage && (
                <p
                  role="status"
                  className={`text-sm ${
                    brandMessage.toLowerCase().includes("erreur") ||
                    brandMessage.toLowerCase().includes("could not") ||
                    brandMessage.toLowerCase().includes("impossible")
                      ? "text-red-400"
                      : "text-emerald-400"
                  }`}
                >
                  {brandMessage}
                </p>
              )}

              <button
                type="button"
                onClick={saveBrandProfile}
                disabled={brandSaving}
                className="w-full rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 disabled:cursor-not-allowed px-5 py-3 font-semibold text-sm transition-colors"
              >
                {brandSaving
                  ? isFrench
                    ? "Enregistrement..."
                    : "Saving..."
                  : isFrench
                    ? "Enregistrer mon identité de marque"
                    : "Save my brand identity"}
              </button>
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-slate-800 bg-slate-900/50 p-6 mb-6">
          <h2 className="font-semibold mb-4">
            {isFrench ? "Langue" : "Language"}
          </h2>

          <select
            value={lang}
            onChange={(e) => changeLang(e.target.value as Lang)}
            className="w-full rounded-xl px-4 py-2.5 text-sm bg-slate-900 border border-slate-700"
          >
            <option value="fr">Français</option>
            <option value="en">English</option>
            <option value="es">Español</option>
            <option value="pt">Português</option>
            <option value="zh">中文</option>
            <option value="hi">हिन्दी</option>
            <option value="ar">العربية</option>
            <option value="de">Deutsch</option>
            <option value="ja">日本語</option>
            <option value="id">Bahasa</option>
          </select>
        </section>

        <section className="rounded-2xl border border-slate-800 bg-slate-900/50 p-6">
          <h2 className="font-semibold mb-4">
            {isFrench ? "Compte" : "Account"}
          </h2>

          <button
            type="button"
            onClick={() => signOut({ redirectUrl: "/sign-in" })}
            className="px-4 py-2 rounded-lg border border-red-900 text-red-400 hover:bg-red-950/40 text-sm"
          >
            {isFrench ? "Se déconnecter" : "Sign out"}
          </button>
        </section>
      </main>
    </div>
  );
}
