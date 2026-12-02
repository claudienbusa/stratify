import { NextResponse } from "next/server";
import { getStripe } from "@/lib/stripe";
import { getOrCreateUser } from "@/lib/user";

export const runtime = "nodejs";

export async function POST() {
  try {
    const user = await getOrCreateUser();

    if (!user) {
      return NextResponse.json(
        { error: "UNAUTHORIZED" },
        { status: 401 }
      );
    }

    if (!user.stripeCustomerId) {
      return NextResponse.json(
        { error: "STRIPE_CUSTOMER_NOT_FOUND" },
        { status: 404 }
      );
    }

    const appUrl = process.env.NEXT_PUBLIC_APP_URL;

    if (!appUrl) {
      return NextResponse.json(
        { error: "APP_URL_MISSING" },
        { status: 500 }
      );
    }

    const stripe = getStripe();

    const session =
      await stripe.billingPortal.sessions.create({
        customer: user.stripeCustomerId,
        return_url: `${appUrl}/settings`,
      });

    return NextResponse.json({
      url: session.url,
    });
  } catch (error) {
    console.error("BILLING_PORTAL_CREATE_FAILED", error);

    return NextResponse.json(
      { error: "BILLING_PORTAL_CREATE_FAILED" },
      { status: 500 }
    );
  }
}
