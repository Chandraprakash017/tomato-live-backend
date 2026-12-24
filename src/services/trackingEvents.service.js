import redis from "../config/redis.js";

export async function publishTrackingEvent(
  orderId,
  eventType
) {
  await redis.publish(
    `tracking:order:${orderId}`,
    JSON.stringify({
      type: eventType,
      orderId: String(orderId),
      timestamp: new Date().toISOString(),
    })
  );
}

export async function publishRiderEvent(riderId) {
  await redis.publish(
    `tracking:rider:${riderId}`,
    JSON.stringify({
      type: "LOCATION_UPDATED",
      riderId: String(riderId),
      timestamp: new Date().toISOString(),
    })
  );
}