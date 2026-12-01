import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import { createHmac, timingSafeEqual } from "node:crypto";
import { OrderStatus, PaymentMethod, PaymentStatus } from "@prisma/client";
import type { AuthenticatedUser } from "../auth/auth.types";
import { PrismaService } from "../prisma/prisma.service";
import { OrdersService } from "../orders/orders.service";
import type { CreateOrderDto } from "../orders/orders.dto";

function storefrontOrigin() {
  const configured = process.env.STOREFRONT_ORIGIN
    ?.split(",")
    .map((origin) => origin.trim())
    .find(Boolean);
  const parsed = new URL(configured || "http://localhost:3000");
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ServiceUnavailableException("STOREFRONT_ORIGIN must be an HTTP or HTTPS URL");
  }
  return parsed.origin;
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(private readonly prisma: PrismaService, private readonly orders: OrdersService) {}

  async createSafepayCheckout(user: AuthenticatedUser, input: CreateOrderDto) {
    const apiKey = process.env.SAFEPAY_API_KEY?.trim();
    const secret = process.env.SAFEPAY_SECRET_KEY?.trim();
    if (!apiKey || !secret) throw new ServiceUnavailableException("Safepay payments are not configured. Add the API key and secret to backend/.env.");
    if (input.paymentMethod !== PaymentMethod.SAFEPAY) throw new BadRequestException("Select Safepay to continue");

    const environment = process.env.SAFEPAY_ENV?.trim().toLowerCase() === "production" ? "production" : "sandbox";
    const apiHost = environment === "production" ? "https://api.getsafepay.com" : "https://sandbox.api.getsafepay.com";
    const checkoutHost = environment === "production" ? "https://getsafepay.com" : apiHost;
    const order = await this.orders.create(user, input);
    try {
      const trackerResponse = await fetch(`${apiHost}/order/payments/v3/`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-SFPY-MERCHANT-SECRET": secret,
        },
        body: JSON.stringify({
          merchant_api_key: apiKey,
          intent: "CYBERSOURCE",
          mode: "payment",
          entry_mode: "raw",
          currency: order.currency,
          amount: order.total.mul(100).toNumber(),
          metadata: { order_id: order.id },
          include_fees: false,
        }),
        signal: AbortSignal.timeout(20000),
      });
      const trackerBody = await trackerResponse.json() as {
        data?: { tracker?: { token?: string } };
        status?: { message?: string; errors?: unknown[] };
      };
      const tracker = trackerBody.data?.tracker?.token;
      if (!trackerResponse.ok || !tracker) {
        const providerError = [trackerBody.status?.message, ...(trackerBody.status?.errors ?? [])]
          .filter((item): item is string => typeof item === "string")
          .join("; ")
          .slice(0, 300);
        this.logger.error(`Safepay tracker creation failed with HTTP ${trackerResponse.status}${providerError ? `: ${providerError}` : ""}`);
        throw new ServiceUnavailableException("Safepay could not start checkout. No payment was taken.");
      }

      const tokenResponse = await fetch(`${apiHost}/client/passport/v1/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-SFPY-MERCHANT-SECRET": secret },
        body: JSON.stringify({ merchant_api_key: apiKey }),
        signal: AbortSignal.timeout(20000),
      });
      const tokenBody = await tokenResponse.json() as { data?: string };
      if (!tokenResponse.ok || !tokenBody.data) {
        this.logger.error(`Safepay authentication token creation failed with HTTP ${tokenResponse.status}`);
        throw new ServiceUnavailableException("Safepay could not authorize checkout. No payment was taken.");
      }

      await this.prisma.order.update({ where: { id: order.id }, data: { safepayTrackerId: tracker } });
      const origin = storefrontOrigin();
      const checkout = new URL(`${checkoutHost}/embedded/`);
      checkout.searchParams.set("tbt", tokenBody.data);
      checkout.searchParams.set("tracker", tracker);
      checkout.searchParams.set("environment", environment);
      checkout.searchParams.set("source", "hosted");
      checkout.searchParams.set("redirect_url", `${origin}/?payment=safepay&order=${encodeURIComponent(order.orderNumber)}`);
      checkout.searchParams.set("cancel_url", `${origin}/?payment=cancelled&order=${encodeURIComponent(order.orderNumber)}`);
      return { url: checkout.toString(), orderNumber: order.orderNumber };
    } catch (error) {
      await this.orders.updateStatus(order.id, { status: OrderStatus.CANCELLED }).catch((cancelError: unknown) => {
        this.logger.error("Could not release inventory after Safepay checkout setup failed", cancelError instanceof Error ? cancelError.stack : String(cancelError));
      });
      if (error instanceof ServiceUnavailableException) throw error;
      this.logger.error("Safepay checkout creation failed", error instanceof Error ? error.stack : String(error));
      throw new ServiceUnavailableException("Safepay could not start checkout. Check the API credentials and outbound HTTPS connection. No payment was taken.");
    }
  }

  async cancelSafepayOrder(user: AuthenticatedUser, orderNumber: string) {
    const order = await this.orders.findForCustomer(user.id, orderNumber);
    if (order.paymentMethod !== PaymentMethod.SAFEPAY) throw new BadRequestException("This is not a Safepay order");
    if (order.status === OrderStatus.PENDING && order.paymentStatus === PaymentStatus.UNPAID) {
      await this.orders.updateStatus(order.id, { status: OrderStatus.CANCELLED });
    }
    return { cancelled: true };
  }

  async getSafepayOrderStatus(user: AuthenticatedUser, identifier: string) {
    const order = await this.orders.findForCustomer(user.id, identifier);
    if (order.paymentMethod !== PaymentMethod.SAFEPAY) throw new BadRequestException("This is not a Safepay order");
    if (order.paymentStatus === PaymentStatus.PAID || !order.safepayTrackerId) return order;

    const apiKey = process.env.SAFEPAY_API_KEY?.trim();
    const secret = process.env.SAFEPAY_SECRET_KEY?.trim();
    if (!apiKey || !secret) throw new ServiceUnavailableException("Safepay payments are not configured");
    const environment = process.env.SAFEPAY_ENV?.trim().toLowerCase() === "production" ? "production" : "sandbox";
    const apiHost = environment === "production" ? "https://api.getsafepay.com" : "https://sandbox.api.getsafepay.com";
    let response: Response;
    try {
      response = await fetch(`${apiHost}/reporter/api/v1/payments/${encodeURIComponent(order.safepayTrackerId)}`, {
        headers: { "X-SFPY-MERCHANT-SECRET": secret },
        signal: AbortSignal.timeout(10000),
      });
    } catch (error) {
      this.logger.warn(`Safepay status lookup failed: ${error instanceof Error ? error.message : String(error)}`);
      return order;
    }
    if (!response.ok) {
      this.logger.warn(`Safepay status lookup returned HTTP ${response.status}`);
      return order;
    }

    const body = await response.json() as {
      data?: {
        token?: string;
        state?: string;
        metadata?: { order_id?: string | { value?: string } };
        client?: { api_key?: string };
        purchase_totals?: { quote_amount?: { amount?: number; currency?: string } };
      };
    };
    const payment = body.data;
    const metadataOrderId = typeof payment?.metadata?.order_id === "string"
      ? payment.metadata.order_id
      : payment?.metadata?.order_id?.value;
    const quote = payment?.purchase_totals?.quote_amount;
    if (
      payment?.token !== order.safepayTrackerId ||
      payment.state !== "TRACKER_ENDED" ||
      metadataOrderId !== order.id ||
      (payment.client?.api_key && payment.client.api_key !== apiKey) ||
      quote?.amount !== Number(order.total) * 100 ||
      quote.currency?.toUpperCase() !== order.currency.toUpperCase()
    ) return order;

    const confirmed = await this.prisma.order.updateMany({
      where: {
        id: order.id,
        userId: user.id,
        status: OrderStatus.PENDING,
        paymentStatus: PaymentStatus.UNPAID,
        paymentMethod: PaymentMethod.SAFEPAY,
        safepayTrackerId: order.safepayTrackerId,
      },
      data: { paymentStatus: PaymentStatus.PAID, status: OrderStatus.CONFIRMED },
    });
    if (confirmed.count === 1) {
      const confirmedOrder = await this.prisma.order.findUnique({ where: { id: order.id }, include: { items: true } });
      if (confirmedOrder) await this.orders.sendStatusNotification(confirmedOrder, OrderStatus.PENDING);
    }
    return this.orders.findForCustomer(user.id, identifier);
  }

  async handleSafepayWebhook(signature: string | undefined, rawBody: Buffer) {
    const webhookSecret = process.env.SAFEPAY_WEBHOOK_SECRET?.trim();
    if (!webhookSecret) throw new ServiceUnavailableException("Safepay webhooks are not configured");
    if (!signature) throw new BadRequestException("Missing Safepay signature");
    let event: { merchant_api_key?: string; type?: string; data?: { tracker?: string; success?: boolean; state?: string; amount?: number; currency?: string; metadata?: string | { order_id?: string } } };
    try { event = JSON.parse(rawBody.toString("utf8")) as typeof event; }
    catch { throw new BadRequestException("Invalid Safepay webhook payload"); }
    const expectedRaw = createHmac("sha512", webhookSecret).update(rawBody).digest();
    const expectedJson = createHmac("sha512", webhookSecret).update(JSON.stringify(event)).digest();
    let received: Buffer;
    try { received = Buffer.from(signature.trim().replace(/^sha512=/i, ""), "hex"); } catch { throw new BadRequestException("Invalid Safepay signature"); }
    const matches = (expected: Buffer) => received.length === expected.length && timingSafeEqual(received, expected);
    if (!matches(expectedRaw) && !matches(expectedJson)) {
      throw new BadRequestException("Invalid Safepay signature");
    }

    const apiKey = process.env.SAFEPAY_API_KEY?.trim();
    if (apiKey && event.merchant_api_key !== apiKey) throw new BadRequestException("Safepay merchant key does not match");
    if (event.type !== "payment.succeeded") return { received: true };
    const payment = event.data;
    let metadata: { order_id?: string } | undefined;
    if (typeof payment?.metadata === "string") {
      try { metadata = JSON.parse(payment.metadata) as { order_id?: string }; }
      catch { this.logger.warn("Ignoring a Safepay event with invalid order metadata"); return { received: true }; }
    } else {
      metadata = payment?.metadata;
    }
    const orderId = metadata?.order_id;
    if (!payment?.tracker || !orderId || payment.success === false || payment.state !== "TRACKER_ENDED") {
      this.logger.warn("Ignoring an incomplete Safepay payment event");
      return { received: true };
    }
    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, paymentMethod: true, paymentStatus: true, status: true, safepayTrackerId: true, total: true, currency: true },
    });
    if (!order || order.paymentMethod !== PaymentMethod.SAFEPAY || order.safepayTrackerId !== payment.tracker || order.total.mul(100).toNumber() !== payment.amount || order.currency.toUpperCase() !== payment.currency?.toUpperCase()) {
      this.logger.error(`Safepay payment verification failed for order ${orderId}`);
      return { received: true };
    }
    const confirmed = await this.prisma.order.updateMany({
      where: { id: order.id, status: OrderStatus.PENDING, paymentStatus: PaymentStatus.UNPAID, paymentMethod: PaymentMethod.SAFEPAY, safepayTrackerId: payment.tracker },
      data: { paymentStatus: PaymentStatus.PAID, status: OrderStatus.CONFIRMED },
    });
    if (confirmed.count === 1) {
      const confirmedOrder = await this.prisma.order.findUnique({ where: { id: order.id }, include: { items: true } });
      if (confirmedOrder) await this.orders.sendStatusNotification(confirmedOrder, OrderStatus.PENDING);
    }
    return { received: true };
  }

}
