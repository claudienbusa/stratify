      import { NextResponse } from "next/server";
import { getStripe } from "@/lib/stripe";
import { getOrCreateUser } from "@/lib/user";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

const BLOCKING_STATUSES = new Set([
  "active",
  "trialing",
  "past_due",
  "unpaid",
  "paused",
  "incomplete",
]);

export async function POST(req: Request) {
  try {
    const user = await getOrCreateUser();

    if (!user) {
      return NextResponse.json(
        { error: "UNAUTHORIZED" },
        { status: 401 }
      );
    }

    const body = await req.json().catch(() => null);
    const plan = body?.plan;

    if (plan !== "PRO" && plan !== "AGENCY") {
      return NextResponse.json(
        { error: "INVALID_PLAN" },
        { status: 400 }
      );
    }

    const priceId =
      plan === "PRO"
        ? process.env.STRIPE_PRICE_PRO
        : process.env.STRIPE_PRICE_AGENCY;

    const appUrl = process.env.NEXT_PUBLIC_APP_URL;

    if (!priceId || !appUrl) {
      return NextResponse.json(
        { error: "STRIPE_CONFIGURATION_MISSING" },
        { status: 500 }
      );
    }

    const stripe = getStripe();

    let customerId = user.stripeCustomerId;

    if (!customerId) {
      const customer = await stripe.customers.create(
        {
          email: user.email,
          name: user.name ?? undefined,
          metadata: {
            userId: user.id,
            clerkId: user.clerkId,
          },
        },
        {
          idempotencyKey: `stratify-customer-${user.id}`,
        }
      );

      customerId = customer.id;

      await prisma.user.update({
        where: { id: user.id },
        data: { stripeCustomerId: customerId },
      });
    }

    let startingAfter: string | undefined;

    while (true) {
      const subscriptions =
        await stripe.subscriptions.list({
          customer: customerId,
          status: "all",
          limit: 100,
          ...(startingAfter
            ? { starting_after: startingAfter }
            : {}),
        });

      const existingSubscription =
        subscriptions.data.find((subscription) =>
          BLOCKING_STATUSES.has(subscription.status)
        );

      if (existingSubscription) {
        return NextResponse.json(
          {
            error: "SUBSCRIPTION_ALREADY_EXISTS",
            message:
              "Un abonnement existe déjà. Utilisez le portail de facturation pour le gérer.",
          },
          { status: 409 }
        );
      }

      if (!subscriptions.has_more) {
        break;
      }

      const lastSubscription =
        subscriptions.data[subscriptions.data.length - 1];

      if (!lastSubscription) {
        break;
      }

      startingAfter = lastSubscription.id;
    }

    const session =
      await stripe.checkout.sessions.create({
        mode: "subscription",
        customer: customerId,
        line_items: [
          {
            price: priceId,
            quantity: 1,
          },
        ],
        success_url: `${appUrl}/settings?checkout=success`,
        cancel_url: `${appUrl}/pricing?checkout=cancelled`,
        client_reference_id: user.id,
        metadata: {
          userId: user.id,
          plan,
        },
        subscription_data: {
          metadata: {
            userId: user.id,
            plan,
          },
        },
      });

    return NextResponse.json({
      url: session.url,
    });
  } catch (error) {
    console.error("CHECKOUT_CREATE_FAILED", error);

    return NextResponse.json(
      { error: "CHECKOUT_CREATE_FAILED" },
      { status: 500 }
    );
  }
}
