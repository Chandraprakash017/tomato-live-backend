import crypto from "node:crypto";
import AppError from "./AppError.js";

export function verifyWebhookSignature(
  rawBody,
  signatureHeader
) {
  const secret =
    process.env.PAYMENT_WEBHOOK_SECRET;

  if (!secret) {
    throw new AppError(
      "Webhook secret is not configured",
      500,
      "WEBHOOK_CONFIG_ERROR"
    );
  }

  if (
    !Buffer.isBuffer(rawBody) ||
    !signatureHeader
  ) {
    throw new AppError(
      "Missing webhook signature or body",
      401,
      "INVALID_SIGNATURE"
    );
  }

  const parts = Object.fromEntries(
    signatureHeader
      .split(",")
      .map((part) => part.trim().split("="))
  );

  const timestamp = parts.t;
  const signature = parts.v1;

  if (
    !timestamp ||
    !/^\d+$/.test(timestamp) ||
    !signature ||
    !/^[a-fA-F0-9]{64}$/.test(signature)
  ) {
    throw new AppError(
      "Invalid signature format",
      401,
      "INVALID_SIGNATURE"
    );
  }

  const currentTime = Math.floor(
    Date.now() / 1000
  );

  if (
    Math.abs(currentTime - Number(timestamp)) > 300
  ) {
    throw new AppError(
      "Webhook timestamp expired",
      401,
      "SIGNATURE_EXPIRED"
    );
  }

  const expectedSignature = crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest();

  const receivedSignature = Buffer.from(
    signature,
    "hex"
  );

  if (
    !crypto.timingSafeEqual(
      expectedSignature,
      receivedSignature
    )
  ) {
    throw new AppError(
      "Webhook signature verification failed",
      401,
      "INVALID_SIGNATURE"
    );
  }

  return true;
}