
import { NextResponse } from "next/server";
import Stripe from "stripe";
import { Prisma } from "@prisma/client";
import { getStripe } from "@/lib/stripe";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

const PAID_STATUSES = new Set(["active", "trialing"]);

const TERMINAL_STATUSES = new Set([
  "canceled",
  "incomplete_expired",
]);

async function syncSubscription(
  tx: Prisma.TransactionClient,
  subscription: Stripe.Subscription,
  expectedSubscriptionId: string | null,
  allowSwitch: boolean,
  deleted = false
) {
  const userId = subscription.metadata.userId;
  const plan = subscription.metadata.plan;

  if (!userId) {
    throw new Error("STRIPE_WEBHOOK_USER_ID_MISSING");
  }

  const user = await tx.user.findUnique({
    where: { id: userId },
    select: {
      stripeSubscriptionId: true,
      stripeCustomerId: true,
    },
  });

  if (!user) {
    throw new Error("STRIPE_WEBHOOK_USER_NOT_FOUND");
  }

  const stripeCustomerId =
    typeof subscription.customer === "string"
      ? subscription.customer
      : subscription.customer.id;

  if (
    !user.stripeCustomerId ||
    user.stripeCustomerId !== stripeCustomerId
  ) {
    throw new Error("STRIPE_WEBHOOK_CUSTOMER_MISMATCH");
  }

  if (deleted && user.stripeSubscriptionId !== subscription.id) {
    console.warn("STRIPE_WEBHOOK_OLD_SUBSCRIPTION_DELETION_IGNORED", {
      userId,
      subscriptionId: subscription.id,
    });
    return;
  }

  if (!deleted && user.stripeSubscriptionId !== subscription.id) {
    if (user.stripeSubscriptionId !== expectedSubscriptionId) {
      throw new Error("STRIPE_WEBHOOK_SUBSCRIPTION_CHANGED_CONCURRENTLY");
    }

    if (user.stripeSubscriptionId && !allowSwitch) {
      console.warn("STRIPE_WEBHOOK_SUBSCRIPTION_SWITCH_REJECTED", {
        userId,
        currentSubscriptionId: user.stripeSubscriptionId,
        incomingSubscriptionId: subscription.id,
      });
      throw new Error("STRIPE_WEBHOOK_ACTIVE_SUBSCRIPTION_EXISTS");
    }
  }

  const active =
    !deleted && PAID_STATUSES.has(subscription.status);

  const currentPeriodEnd =
    subscription.items.data[0]?.current_period_end;

  const result = await tx.user.updateMany({
    where: {
      id: userId,
      stripeSubscriptionId: expectedSubscriptionId,
    },
    data: {
      plan:
        active && (plan === "PRO" || plan === "AGENCY")
          ? plan
          : "FREE",
      stripeSubscriptionId: deleted ? null : subscription.id,
      subscriptionStatus: deleted ? "canceled" : subscription.status,
      currentPeriodEnd: currentPeriodEnd
        ? new Date(currentPeriodEnd * 1000)
        : null,
      cancelAtPeriodEnd: deleted
        ? false
        : subscription.cancel_at_period_end,
    },
  });

  if (result.count !== 1) {
    throw new Error("STRIPE_WEBHOOK_SUBSCRIPTION_UPDATE_CONFLICT");
  }
}

export async function POST(req: Request) {
  const signature = req.headers.get("stripe-signature");

  if (!signature) {
    return NextResponse.json(
      { error: "MISSING_SIGNATURE" },
      { status: 400 }
    );
  }

  const secret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!secret) {
    return NextResponse.json(
      { error: "WEBHOOK_SECRET_MISSING" },
      { status: 500 }
    );
  }

  let event: Stripe.Event;

  try {
    const body = await req.text();

    event = getStripe().webhooks.constructEvent(
      body,
      signature,
      secret
    );
  } catch (error) {
    console.error("STRIPE_SIGNATURE_INVALID", error);

    return NextResponse.json(
      { error: "INVALID_SIGNATURE" },
      { status: 400 }
    );
  }

  let subscription: Stripe.Subscription | null = null;
  let deleted = false;

  switch (event.type) {
    case "customer.subscription.created":
    case "customer.subscription.updated":
      subscription = event.data.object as Stripe.Subscription;
      break;

    case "customer.subscription.deleted":
      subscription = event.data.object as Stripe.Subscription;
      deleted = true;
      break;

    default:
      break;
  }

  try {
    let expectedSubscriptionId: string | null = null;
    let allowSwitch = false;

    if (subscription && !deleted) {
      subscription = await getStripe().subscriptions.retrieve(
        subscription.id
      );

      const userId = subscription.metadata.userId;

      if (!userId) {
        throw new Error("STRIPE_WEBHOOK_USER_ID_MISSING");
      }

      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          stripeSubscriptionId: true,
          stripeCustomerId: true,
        },
      });

      if (!user) {
        throw new Error("STRIPE_WEBHOOK_USER_NOT_FOUND");
      }

      const stripeCustomerId =
        typeof subscription.customer === "string"
          ? subscription.customer
          : subscription.customer.id;

      if (
        !user.stripeCustomerId ||
        user.stripeCustomerId !== stripeCustomerId
      ) {
        throw new Error("STRIPE_WEBHOOK_CUSTOMER_MISMATCH");
      }

      expectedSubscriptionId = user.stripeSubscriptionId;

      if (
        expectedSubscriptionId &&
        expectedSubscriptionId !== subscription.id
      ) {
        const previousSubscription =
          await getStripe().subscriptions.retrieve(
            expectedSubscriptionId
          );

        allowSwitch = TERMINAL_STATUSES.has(
          previousSubscription.status
        );

        if (!allowSwitch) {
          console.warn("STRIPE_WEBHOOK_SUBSCRIPTION_SWITCH_REJECTED", {
            userId,
            currentSubscriptionId: expectedSubscriptionId,
            incomingSubscriptionId: subscription.id,
            currentStatus: previousSubscription.status,
          });

          throw new Error("STRIPE_WEBHOOK_ACTIVE_SUBSCRIPTION_EXISTS");
        }
      }
    }

    await prisma.$transaction(
  async (tx) => {
    let staleEvent = false;

    if (subscription) {
      const newerEvent = await tx.stripeEvent.findFirst({
        where: {
          subscriptionId: subscription.id,
          OR: [
            { stripeCreatedAt: { gt: event.created } },
            ...(!deleted
              ? [
                  {
                    stripeCreatedAt: event.created,
                    type: "customer.subscription.deleted",
                  },
                ]
              : []),
          ],
        },
        select: { id: true },
      });

      staleEvent = Boolean(newerEvent);
    }

    await tx.stripeEvent.create({
      data: {
        id: event.id,
        type: event.type,
        subscriptionId: subscription?.id ?? null,
        stripeCreatedAt: event.created,
      },
    });

    if (staleEvent) {
      console.warn("STRIPE_WEBHOOK_STALE_EVENT_IGNORED", {
        eventId: event.id,
        eventType: event.type,
        subscriptionId: subscription?.id,
      });
      return;
    }

    if (subscription) {
      if (deleted) {
        const currentUser = await tx.user.findUnique({
          where: {
            id: subscription.metadata.userId,
          },
          select: {
            stripeSubscriptionId: true,
          },
        });

        expectedSubscriptionId =
          currentUser?.stripeSubscriptionId ?? null;
      }

      await syncSubscription(
        tx,
        subscription,
        expectedSubscriptionId,
        allowSwitch,
        deleted
      );
    }
  },
  {
    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
  }
    );

    return NextResponse.json({ received: true });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2034"
    ) {
      console.error("STRIPE_WEBHOOK_TRANSACTION_CONFLICT", {
        eventId: event.id,
        eventType: event.type,
      });

      return NextResponse.json(
        { error: "WEBHOOK_TRANSACTION_CONFLICT" },
        { status: 500 }
      );
    }

    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const existingEvent = await prisma.stripeEvent.findUnique({
        where: { id: event.id },
        select: { id: true },
      });

      if (existingEvent) {
        return NextResponse.json({
          received: true,
          duplicate: true,
        });
      }
    }

    console.error("STRIPE_WEBHOOK_PROCESSING_FAILED", error);

    return NextResponse.json(
      { error: "WEBHOOK_PROCESSING_FAILED" },
      { status: 500 }
    );
  }
}
