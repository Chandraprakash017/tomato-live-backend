import crypto from "node:crypto";
import {
  publishTrackingEvent,
} from "./trackingEvents.service.js";
import Order from "../models/Order.js";
import Restaurant from "../models/Restaurant.js";
import AppError from "../utils/AppError.js";
import mongoose from "mongoose";
import Rider from "../models/Rider.js";
import {
  validateTransition
} from "../utils/orderStateMachine.js";

export async function createOrder(
  customerId,
  data,
  idempotencyKey
) {
  if (
    !idempotencyKey ||
    idempotencyKey.length > 128
  ) {
    throw new AppError(
      "Valid Idempotency-Key header is required",
      400,
      "INVALID_IDEMPOTENCY_KEY"
    );
  }

  const requestHash = crypto
    .createHash("sha256")
    .update(JSON.stringify(data))
    .digest("hex");

  const filter = {
    customerId,
    idempotencyKey,
  };

  function replayOrder(existingOrder) {
    if (existingOrder.requestHash !== requestHash) {
      throw new AppError(
        "Idempotency key already used with different data",
        409,
        "IDEMPOTENCY_CONFLICT"
      );
    }

    return {
      order: existingOrder,
      replayed: true,
    };
  }

  const existingOrder = await Order.findOne(filter);

  if (existingOrder) {
    return replayOrder(existingOrder);
  }

  const restaurant = await Restaurant.findById(
    data.restaurantId
  );

  if (!restaurant) {
    throw new AppError(
      "Restaurant not found",
      404,
      "RESTAURANT_NOT_FOUND"
    );
  }

  const total = data.items.reduce(
    (sum, item) =>
      sum + Math.round(item.price * 100) * item.quantity,
    0
  ) / 100;

  try {
    const order = await Order.create({
      customerId,
      restaurantId: restaurant._id,
      items: data.items,
      total,
      pickupLocation: restaurant.location,
      deliveryLocation: data.deliveryLocation,
      idempotencyKey,
      requestHash,
      status: "PLACED",
      paymentStatus: "PENDING",
      statusHistory: [
        {
          status: "PLACED",
          timestamp: new Date(),
          changedBy: customerId,
        },
      ],
    });

    return {
      order,
      replayed: false,
    };
  } catch (error) {
    if (error.code === 11000) {
      const duplicate = await Order.findOne(filter);

      if (duplicate) {
        return replayOrder(duplicate);
      }
    }

    throw error;
  }
}
function validateOrderId(orderId) {
  if (!/^[a-fA-F0-9]{24}$/.test(orderId)) {
    throw new AppError(
      "Invalid order ID",
      400,
      "INVALID_ORDER_ID"
    );
  }
}

export function canAccessOrder(order, user) {
  const userId = user._id.toString();

  switch (user.role) {
    case "admin":
      return true;

    case "customer":
      return order.customerId.toString() === userId;

    case "restaurant":
      return order.restaurantId.toString() === userId;

    case "rider":
      return order.riderId?.toString() === userId;

    default:
      return false;
  }
}

export async function getOrderById(orderId, user) {
  validateOrderId(orderId);

  const order = await Order.findById(orderId);

  if (!order) {
    throw new AppError(
      "Order not found",
      404,
      "ORDER_NOT_FOUND"
    );
  }

  if (!canAccessOrder(order, user)) {
    throw new AppError(
      "You cannot access this order",
      403,
      "FORBIDDEN"
    );
  }

  return order;
}

const rolePermissions = {
  customer: ["CANCELLED"],
  restaurant: ["ACCEPTED", "READY", "CANCELLED"],
  rider: ["PICKED_UP", "DELIVERED"],
  admin: ["CANCELLED"],
};

export async function updateOrderStatus(
  orderId,
  nextStatus,
  user
) {
  validateOrderId(orderId);

  const result = await mongoose.connection.transaction(async (session) => {
      const order = await Order.findById(
        orderId
      ).session(session);

      if (!order) {
        throw new AppError(
          "Order not found",
          404,
          "ORDER_NOT_FOUND"
        );
      }

      if (!canAccessOrder(order, user)) {
        throw new AppError(
          "Access denied",
          403,
          "FORBIDDEN"
        );
      }

      const allowed =
        rolePermissions[user.role] || [];

      if (!allowed.includes(nextStatus)) {
        throw new AppError(
          "You cannot perform this status update",
          403,
          "FORBIDDEN"
        );
      }

      validateTransition(
        order.status,
        nextStatus
      );

      if (
        nextStatus === "ACCEPTED" &&
        order.paymentStatus !== "PAID"
      ) {
        throw new AppError(
          "Payment must be completed first",
          409,
          "PAYMENT_REQUIRED"
        );
      }

      if (
        ["PICKED_UP", "DELIVERED"].includes(
          nextStatus
        ) &&
        !order.riderId
      ) {
        throw new AppError(
          "No rider assigned",
          409,
          "RIDER_NOT_ASSIGNED"
        );
      }

      const now = new Date();

      const updates = {
        status: nextStatus,
      };

      if (nextStatus === "DELIVERED") {
        updates.deliveredAt = now;
      }

      if (nextStatus === "CANCELLED") {
        updates.cancelledAt = now;
      }

      const updatedOrder =
        await Order.findOneAndUpdate(
          {
            _id: orderId,
            status: order.status,
          },
          {
            $set: updates,
            $push: {
              statusHistory: {
                status: nextStatus,
                timestamp: now,
                changedBy: user._id,
              },
            },
          },
          {
            new: true,
            session,
            runValidators: true,
          }
        );

      if (!updatedOrder) {
        throw new AppError(
          "Order status changed concurrently",
          409,
          "STATUS_CONFLICT"
        );
      }

      if (
        ["DELIVERED", "CANCELLED"].includes(
          nextStatus
        ) &&
        order.riderId
      ) {
        const result = await Rider.updateOne(
          {
            _id: order.riderId,
            activeOrders: { $gt: 0 },
          },
          {
            $inc: { activeOrders: -1 },
          },
          { session }
        );

        if (result.modifiedCount !== 1) {
          throw new AppError(
            "Rider capacity state is inconsistent",
            409,
            "RIDER_CAPACITY_CONFLICT"
          );
        }
      }

          return updatedOrder;
  });

  await publishTrackingEvent(
    orderId,
    "STATUS_UPDATED"
  ).catch((error) => {
    console.error("Status event failed:", error.message);
  });

  return result;
}