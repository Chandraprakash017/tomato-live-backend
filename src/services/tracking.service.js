import { getOrderById } from "./order.service.js";

import {
  getRiderLocation,
} from "./location.service.js";

import {
  calculateDistance,
  calculateETA,
} from "../utils/distance.js";

export async function getTrackingSnapshot(
  orderId,
  user
) {
  const order = await getOrderById(orderId, user);

  let riderLocation = null;
  let distanceKm = null;
  let etaMinutes = null;

  const isTerminal = [
    "DELIVERED",
    "CANCELLED",
  ].includes(order.status);

  if (order.status === "DELIVERED") {
    distanceKm = 0;
    etaMinutes = 0;
  }

  if (order.riderId && !isTerminal) {
    riderLocation = await getRiderLocation(
      order.riderId.toString()
    );

    if (riderLocation?.online) {
      if (order.status === "PICKED_UP") {
        distanceKm = calculateDistance(
          riderLocation,
          order.deliveryLocation
        );

        etaMinutes = calculateETA(distanceKm);

      } else {
        const distanceToRestaurant =
          calculateDistance(
            riderLocation,
            order.pickupLocation
          );

        const distanceToCustomer =
          calculateDistance(
            order.pickupLocation,
            order.deliveryLocation
          );

        distanceKm =
          distanceToRestaurant +
          distanceToCustomer;

        const preparationTime =
          order.status === "READY" ? 0 : 5;

        etaMinutes =
          calculateETA(distanceKm) +
          preparationTime;
      }
    }
  }

  return {
    order_id: order._id.toString(),

    status: order.status,

    payment_status: order.paymentStatus,

    rider_id: order.riderId?.toString() || null,

    rider_location: riderLocation,

    pickup_location: order.pickupLocation,

    delivery_location: order.deliveryLocation,

    distance_km:
      distanceKm === null
        ? null
        : Number(distanceKm.toFixed(2)),

    eta_minutes: etaMinutes,

    updated_at: new Date().toISOString(),
  };
}