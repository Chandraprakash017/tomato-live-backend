import Order from "../models/Order.js";
import Rider from "../models/Rider.js";
import Offer from "../models/Offer.js";
import mongoose from "mongoose";

import {
  findNearbyRiders,
} from "./location.service.js";

import {
  enqueueDispatch,
  enqueueOfferExpiry,
} from "../queues/dispatch.queue.js";

const OFFER_TIMEOUT_SECONDS = Number(
  process.env.OFFER_TIMEOUT_SECONDS || 30
);

const DISPATCH_RADIUS_KM = Number(
  process.env.DISPATCH_RADIUS_KM || 5
);

export async function dispatchOrder(orderId) {
  const order = await Order.findById(orderId).lean();

  if (
    !order ||
    order.riderId ||
    order.paymentStatus !== "PAID" ||
    !["ACCEPTED", "READY"].includes(order.status)
  ) {
    return { dispatched: false };
  }

  // Check existing pending offer
  const existingOffer = await Offer.findOne({
    orderId,
    status: "PENDING",
  });

  if (existingOffer) {
    await enqueueOfferExpiry(
      existingOffer._id,
      Math.max(
        0,
        existingOffer.expiresAt.getTime() - Date.now()
      )
    );

    return {
      dispatched: false,
      reason: "OFFER_ALREADY_PENDING",
    };
  }

  // Find nearby online riders
  const nearbyRiders = await findNearbyRiders(
    order.pickupLocation.lat,
    order.pickupLocation.lng,
    DISPATCH_RADIUS_KM
  );

  // Exclude previously attempted riders
  const previousOffers = await Offer.find({
    orderId,
  }).select("riderId").lean();

  const attemptedRiders = new Set(
    previousOffers.map(
      (offer) => offer.riderId.toString()
    )
  );

  const candidates = nearbyRiders.filter(
    (rider) =>
      !attemptedRiders.has(rider.riderId)
  );

  if (!candidates.length) {
    return {
      dispatched: false,
      reason: "NO_AVAILABLE_RIDER",
    };
  }

  // Pre-filter riders with active capacity
  const availableRiders = await Rider.find({
    _id: {
      $in: candidates.map(
        (rider) => rider.riderId
      ),
    },

    isAvailable: true,

    $expr: {
      $lt: ["$activeOrders", "$capacity"],
    },
  }).lean();

  const availableIds = new Set(
    availableRiders.map(
      (rider) => rider._id.toString()
    )
  );

  const eligibleCandidates = candidates.filter(
    (rider) => availableIds.has(rider.riderId)
  );

  // Check candidates in nearest-first order
  for (const candidate of eligibleCandidates) {
    let result;

    try {
      result = await mongoose.connection.transaction(
        async (session) => {
          // Recheck order eligibility
          const currentOrder = await Order.findOne({
            _id: orderId,
            riderId: null,
            paymentStatus: "PAID",

            status: {
              $in: ["ACCEPTED", "READY"],
            },
          }).session(session);

          if (!currentOrder) {
            return { stop: true };
          }

          const pendingOffer = await Offer.findOne({
            orderId,
            status: "PENDING",
          }).session(session);

          if (pendingOffer) {
            return {
              existing: true,
              offer: pendingOffer,
            };
          }

          // Serialize competing dispatch transactions
          // through a write to the same rider document.
          const rider = await Rider.findOneAndUpdate(
            {
              _id: candidate.riderId,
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
                dispatchVersion: 1,
              },
            },
            {
              new: true,
              session,
            }
          );

          if (!rider) {
            return { unavailable: true };
          }

          // Count unexpired pending offers
          const pendingCount =
            await Offer.countDocuments({
              riderId: candidate.riderId,
              status: "PENDING",

              expiresAt: {
                $gt: new Date(),
              },
            }).session(session);

          const availableCapacity =
            rider.capacity -
            rider.activeOrders -
            pendingCount;

          if (availableCapacity <= 0) {
            return { unavailable: true };
          }

          // Create offer inside the transaction
          const [offer] = await Offer.create(
            [
              {
                orderId,

                riderId: candidate.riderId,

                distanceKm: candidate.distanceKm,

                status: "PENDING",

                expiresAt: new Date(
                  Date.now() +
                  OFFER_TIMEOUT_SECONDS * 1000
                ),
              },
            ],
            { session }
          );

          return { offer };
        }
      );
    } catch (error) {
      if (error.code === 11000) {
        const pending = await Offer.findOne({
          orderId,
          status: "PENDING",
        });

        if (pending) {
          await enqueueOfferExpiry(
            pending._id,
            Math.max(
              0,
              pending.expiresAt.getTime() -
              Date.now()
            )
          );

          return {
            dispatched: false,
            reason: "CONCURRENT_OFFER_CONFLICT",
          };
        }

        continue;
      }

      throw error;
    }

    if (result.stop) {
      return { dispatched: false };
    }

    if (result.unavailable) {
      continue;
    }

    if (result.offer) {
      const offer = result.offer;

      // Schedule expiry only after transaction commit
      await enqueueOfferExpiry(
        offer._id,
        Math.max(
          0,
          offer.expiresAt.getTime() - Date.now()
        )
      );

      if (result.existing) {
        return {
          dispatched: false,
          reason: "OFFER_ALREADY_PENDING",
        };
      }

      console.log(
        `Offer ${offer._id} created for rider ${candidate.riderId}`
      );

      return {
        dispatched: true,
        offerId: offer._id.toString(),
        riderId: candidate.riderId,
      };
    }
  }

  return {
    dispatched: false,
    reason: "NO_AVAILABLE_CAPACITY",
  };
}
export async function expireOffer(offerId) {
  const offer = await Offer.findById(offerId);

  if (!offer) {
    return { expired: false };
  }

  // Already accepted or cancelled
  if (
    !["PENDING", "EXPIRED"].includes(offer.status)
  ) {
    return { expired: false };
  }

  if (offer.status === "PENDING") {
    const now = new Date();

    // Prevent premature expiration
    if (offer.expiresAt > now) {
      throw new Error("Offer is not due for expiry");
    }

    const expiredOffer =
      await Offer.findOneAndUpdate(
        {
          _id: offerId,
          status: "PENDING",
          expiresAt: { $lte: now },
        },
        {
          $set: {
            status: "EXPIRED",
          },
        },
        {
          new: true,
        }
      );

    if (!expiredOffer) {
      return { expired: false };
    }
  }

  // Dispatch to next eligible rider
  await enqueueDispatch(
    offer.orderId.toString(),
    `after-${offerId}`
  );

  console.log(`Offer ${offerId} expired`);

  return {
    expired: true,
    orderId: offer.orderId.toString(),
  };
}