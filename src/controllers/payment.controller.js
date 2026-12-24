import { z } from "zod";
import {
  publishTrackingEvent,
} from "../services/trackingEvents.service.js";
import {
  verifyWebhookSignature,
} from "../utils/verifyWebhook.js";

import {
  processPayment,
} from "../services/payment.service.js";

const paymentSchema = z.object({
  id: z.string().trim().min(1).max(200),

  type: z.literal("payment.succeeded"),

  data: z.object({
    order_id: z.string().regex(/^[a-fA-F0-9]{24}$/),

    amount: z.number().positive().max(500000000),
  }).strict(),
}).strict();

export async function paymentWebhook(req, res, next) {
  try {
    verifyWebhookSignature(
      req.rawBody,
      req.get("X-Signature")
    );

    const event = paymentSchema.parse(req.body);

    const result = await processPayment(event);

    // Notify tracking clients after successful payment
    if (!result.duplicate) {
      await publishTrackingEvent(
        event.data.order_id,
        "PAYMENT_UPDATED"
      ).catch((error) => {
        console.error(
          "Payment event failed:",
          error.message
        );
      });
    }

    return res.status(200).json(result);

  } catch (error) {
    next(error);
  }
}