import crypto from "node:crypto";
import mongoose from "mongoose";

import Order from "../models/Order.js";
import PaymentEvent from "../models/PaymentEvent.js";
import AppError from "../utils/AppError.js";

export async function processPayment(event) {
  const { id, type, data } = event;

  const payloadHash = crypto
    .createHash("sha256")
    .update(JSON.stringify(event))
    .digest("hex");

  function replayPayment(existingEvent) {
    if (
      existingEvent.payloadHash !== payloadHash
    ) {
      throw new AppError(
        "Payment event ID reused with different data",
        409,
        "PAYMENT_EVENT_CONFLICT"
      );
    }

    return {
      received: true,
      duplicate: true,
    };
  }

  try {
    return await mongoose.connection.transaction(
      async (session) => {
        const existingEvent =
          await PaymentEvent.findOne({
            eventId: id,
          }).session(session);

        if (existingEvent) {
          return replayPayment(existingEvent);
        }

        const order = await Order.findById(
          data.order_id
        ).session(session);

        if (!order) {
          throw new AppError(
            "Order not found",
            404,
            "ORDER_NOT_FOUND"
          );
        }

        if (
          Math.round(order.total * 100) !==
          Math.round(data.amount * 100)
        ) {
          throw new AppError(
            "Payment amount does not match order total",
            409,
            "PAYMENT_AMOUNT_MISMATCH"
          );
        }

        if (order.status === "CANCELLED") {
          throw new AppError(
            "Cannot pay for a cancelled order",
            409,
            "ORDER_CANCELLED"
          );
        }

        if (order.paymentStatus === "PAID") {
          throw new AppError(
            "Order is already paid",
            409,
            "ORDER_ALREADY_PAID"
          );
        }

        await PaymentEvent.create(
          [
            {
              eventId: id,
              type,
              orderId: order._id,
              amount: data.amount,
              payloadHash,
            },
          ],
          { session }
        );

        const result = await Order.updateOne(
          {
            _id: order._id,
            paymentStatus: "PENDING",
            status: { $ne: "CANCELLED" },
          },
          {
            $set: {
              paymentStatus: "PAID",
            },
          },
          { session }
        );

        if (result.modifiedCount !== 1) {
          throw new AppError(
            "Payment state changed concurrently",
            409,
            "PAYMENT_CONFLICT"
          );
        }

        return {
          received: true,
          duplicate: false,
          orderId: order._id.toString(),
          paymentStatus: "PAID",
        };
      }
    );
  } catch (error) {
    if (error.code === 11000) {
      const existingEvent =
        await PaymentEvent.findOne({
          eventId: id,
        });

      if (existingEvent) {
        return replayPayment(existingEvent);
      }
    }

    throw error;
  }
}