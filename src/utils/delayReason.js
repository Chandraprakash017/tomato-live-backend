export function classifyDelay(order, tracking, offers = []) {
  const now = Date.now();

  const ageMinutes =
    (now - new Date(order.createdAt).getTime()) / 60000;

  if (["DELIVERED", "CANCELLED"].includes(order.status)) {
    return "NONE";
  }

  if (order.paymentStatus !== "PAID") {
    return "PAYMENT_PENDING";
  }

  if (
    ["PLACED", "ACCEPTED"].includes(order.status) &&
    ageMinutes > 15
  ) {
    return "RESTAURANT_DELAY";
  }

  if (
    !order.riderId &&
    ["ACCEPTED", "READY"].includes(order.status)
  ) {
    if (offers.some((offer) => offer.status === "EXPIRED")) {
      return "OFFER_TIMEOUT";
    }

    if (
      offers.some(
        (offer) =>
          offer.status === "PENDING" &&
          new Date(offer.expiresAt).getTime() > now
      )
    ) {
      return "AWAITING_RIDER_ACCEPTANCE";
    }

    return "RIDER_UNAVAILABLE";
  }

  if (
    order.riderId &&
    !tracking.rider_location?.online
  ) {
    return "RIDER_OFFLINE";
  }

  if (order.status === "PICKED_UP" && ageMinutes > 45) {
    return "DELIVERY_DELAY";
  }

  return "UNKNOWN";
}