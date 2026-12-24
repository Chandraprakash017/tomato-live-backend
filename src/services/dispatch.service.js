import Order from "../models/Order.js";
import Rider from "../models/Rider.js";
import Offer from "../models/Offer.js";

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

  // 1. Validate order eligibility
  if (
    !order ||
    order.riderId ||
    order.paymentStatus !== "PAID" ||
    !["ACCEPTED", "READY"].includes(order.status)
  ) {
    return { dispatched: false };
  }

  // 2. Check existing pending offer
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

  // 3. Find nearby online riders
  const nearbyRiders = await findNearbyRiders(
    order.pickupLocation.lat,
    order.pickupLocation.lng,
    DISPATCH_RADIUS_KM
  );

  // 4. Exclude previously offered riders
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

  // 5. Check rider availability and capacity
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

  // Redis already sorted riders by distance
  const selectedRider = candidates.find(
    (rider) => availableIds.has(rider.riderId)
  );

  // 6. Retry if no rider is available
 if (!selectedRider) {
  return {
    dispatched: false,
    reason: "NO_AVAILABLE_RIDER",
  };
}


  // 7. Create offer
  let offer;

  try {
    offer = await Offer.create({
      orderId,

      riderId: selectedRider.riderId,

      distanceKm: selectedRider.distanceKm,

      status: "PENDING",

      expiresAt: new Date(
        Date.now() + OFFER_TIMEOUT_SECONDS * 1000
      ),
    });
  } catch (error) {
    if (error.code === 11000) {
      const pendingOffer = await Offer.findOne({
        orderId,
        status: "PENDING",
      });

      if (pendingOffer) {
        await enqueueOfferExpiry(
          pendingOffer._id,
          Math.max(
            0,
            pendingOffer.expiresAt.getTime() -
              Date.now()
          )
        );
      } else {
        await enqueueDispatch(
          orderId,
          `conflict-${Date.now()}`,
          1000
        );
      }

      return {
        dispatched: false,
        reason: "CONCURRENT_OFFER_CONFLICT",
      };
    }

    throw error;
  }

  // 8. Schedule offer expiration
  await enqueueOfferExpiry(
    offer._id,
    OFFER_TIMEOUT_SECONDS * 1000
  );

  console.log(
    `Offer ${offer._id} created for rider ${selectedRider.riderId}`
  );

  return {
    dispatched: true,
    offerId: offer._id.toString(),
    riderId: selectedRider.riderId,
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