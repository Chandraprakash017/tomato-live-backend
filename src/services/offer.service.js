import mongoose from "mongoose";
import {
  publishTrackingEvent,
} from "./trackingEvents.service.js";
import Offer from "../models/Offer.js";
import Order from "../models/Order.js";
import Rider from "../models/Rider.js";
import AppError from "../utils/AppError.js";

import {
  getRiderLocation,
} from "./location.service.js";

function validateId(id) {
  if (!/^[a-fA-F0-9]{24}$/.test(id)) {
    throw new AppError(
      "Invalid ID",
      400,
      "INVALID_ID"
    );
  }
}

export async function getRiderOffers(riderId) {
  validateId(riderId);

  const offers = await Offer.find({
    riderId,
    status: "PENDING",
    expiresAt: { $gt: new Date() },
  })
    .sort({ createdAt: 1 })
    .lean();

  // Exclude offers for cancelled or assigned orders
  const eligibleOrders = await Order.find({
    _id: {
      $in: offers.map((offer) => offer.orderId),
    },
    riderId: null,
    paymentStatus: "PAID",
    status: { $in: ["ACCEPTED", "READY"] },
  }).select("_id").lean();

  const eligibleIds = new Set(
    eligibleOrders.map((order) =>
      order._id.toString()
    )
  );

  return offers
    .filter((offer) =>
      eligibleIds.has(offer.orderId.toString())
    )
    .map((offer) => ({
      offer_id: offer._id.toString(),
      order_id: offer.orderId.toString(),
      distance_km: offer.distanceKm,
      expires_at: offer.expiresAt,
    }));
}

export async function acceptRiderOffer(
  riderId,
  offerId
) {
  validateId(riderId);
  validateId(offerId);

  const result = await mongoose.connection.transaction(async (session) => {

      // 1. Find offer
      const offer = await Offer.findById(
        offerId
      ).session(session);

      if (!offer) {
        throw new AppError(
          "Offer not found",
          404,
          "OFFER_NOT_FOUND"
        );
      }

      // 2. Verify ownership
      if (offer.riderId.toString() !== riderId) {
        throw new AppError(
          "This offer belongs to another rider",
          403,
          "FORBIDDEN"
        );
      }

      // 3. Handle repeated acceptance
      if (offer.status === "ACCEPTED") {
        const assignedOrder =
          await Order.findById(
            offer.orderId
          ).session(session);

        if (
          assignedOrder?.riderId?.toString() ===
          riderId
        ) {
          return {
            accepted: true,
            replayed: true,
            offer_id: offerId,
            order_id: offer.orderId.toString(),
            rider_id: riderId,
          };
        }
      }

      // 4. Verify expiration
      if (
        offer.status === "EXPIRED" ||
        (
          offer.status === "PENDING" &&
          offer.expiresAt.getTime() <= Date.now()
        )
      ) {
        throw new AppError(
          "Offer has expired",
          409,
          "OFFER_EXPIRED"
        );
      }

      if (offer.status !== "PENDING") {
        throw new AppError(
          "Offer is no longer available",
          409,
          "OFFER_UNAVAILABLE"
        );
      }

      // 5. Verify rider is online
      const location = await getRiderLocation(
        riderId
      );

      if (!location?.online) {
        throw new AppError(
          "Rider is offline",
          409,
          "RIDER_OFFLINE"
        );
      }

      const now = new Date();

      // 6. Atomically accept offer
      const acceptedOffer =
        await Offer.findOneAndUpdate(
          {
            _id: offerId,
            riderId,
            status: "PENDING",
            expiresAt: { $gt: now },
          },
          {
            $set: {
              status: "ACCEPTED",
              acceptedAt: now,
            },
          },
          {
            new: true,
            session,
          }
        );

      if (!acceptedOffer) {
        throw new AppError(
          "Offer is no longer available",
          409,
          "OFFER_CONFLICT"
        );
      }

      // 7. Atomically assign order
      const order = await Order.findOneAndUpdate(
        {
          _id: offer.orderId,

          riderId: null,

          paymentStatus: "PAID",

          status: {
            $in: ["ACCEPTED", "READY"],
          },
        },
        {
          $set: {
            riderId,
            assignedAt: now,
          },
        },
        {
          new: true,
          session,
        }
      );

      if (!order) {
        throw new AppError(
          "Order is already assigned or unavailable",
          409,
          "ORDER_ASSIGNMENT_CONFLICT"
        );
      }

      // 8. Atomically reserve rider capacity
      const rider = await Rider.findOneAndUpdate(
        {
          _id: riderId,

          isAvailable: true,

          $expr: {
            $lt: [
              "$activeOrders",
              "$capacity",
            ],
          },
        },
        {
          $inc: {
            activeOrders: 1,
          },
        },
        {
          new: true,
          session,
        }
      );

      if (!rider) {
        throw new AppError(
          "Rider capacity exceeded or unavailable",
          409,
          "RIDER_CAPACITY_EXCEEDED"
        );
      }

      return {
        accepted: true,
        replayed: false,
        offer_id: offerId,
        order_id: order._id.toString(),
        rider_id: riderId,
        active_orders: rider.activeOrders,
              capacity: rider.capacity,
    };
  });

  if (!result.replayed) {
    await publishTrackingEvent(
      result.order_id,
      "RIDER_ASSIGNED"
    ).catch((error) => {
      console.error(
        "Assignment event failed:",
        error.message
      );
    });
  }

  return result;
}