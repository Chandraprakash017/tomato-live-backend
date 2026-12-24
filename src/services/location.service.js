import redis from "../config/redis.js";
import {
  publishRiderEvent,
} from "./trackingEvents.service.js";

const GEO_KEY = "riders:geo";
const HEARTBEAT_KEY = "riders:heartbeat";

const OFFLINE_SECONDS = Number(
  process.env.RIDER_OFFLINE_SECONDS || 60
);

export async function updateRiderLocation(
  riderId,
  lat,
  lng
) {
  const timestamp = Date.now();

  const results = await redis
    .multi()
    .geoadd(GEO_KEY, lng, lat, riderId)
    .zadd(HEARTBEAT_KEY, timestamp, riderId)
    .exec();

  for (const [error] of results) {
    if (error) throw error;
  }

  // Publish live location update
  await publishRiderEvent(riderId).catch((error) => {
    console.error(
      "Location event failed:",
      error.message
    );
  });

  return {
    riderId,
    lat,
    lng,
    lastSeen: new Date(timestamp).toISOString(),
    online: true,
  };
}

export async function getRiderLocation(riderId) {
  const [positions, lastSeen] = await Promise.all([
    redis.geopos(GEO_KEY, riderId),
    redis.zscore(HEARTBEAT_KEY, riderId),
  ]);

  const position = positions[0];

  if (!position || lastSeen === null) {
    return null;
  }

  return {
    riderId,
    lng: Number(position[0]),
    lat: Number(position[1]),
    lastSeen: new Date(
      Number(lastSeen)
    ).toISOString(),

    online:
      Date.now() - Number(lastSeen) <
      OFFLINE_SECONDS * 1000,
  };
}

export async function findNearbyRiders(
  lat,
  lng,
  radiusKm = Number(
    process.env.DISPATCH_RADIUS_KM || 5
  )
) {
  const nearby = await redis.geosearch(
    GEO_KEY,
    "FROMLONLAT",
    lng,
    lat,
    "BYRADIUS",
    radiusKm,
    "km",
    "ASC",
    "WITHDIST"
  );

  if (nearby.length === 0) {
    return [];
  }

  const riderIds = nearby.map(
    ([riderId]) => riderId
  );

  const heartbeats = await redis.zmscore(
    HEARTBEAT_KEY,
    ...riderIds
  );

  const cutoff =
    Date.now() - OFFLINE_SECONDS * 1000;

  return nearby
    .map(([riderId, distance], index) => ({
      riderId,
      distanceKm: Number(distance),
      lastSeen: heartbeats[index],
    }))
    .filter(
      (rider) =>
        rider.lastSeen !== null &&
        Number(rider.lastSeen) > cutoff
    )
    .map(({ riderId, distanceKm }) => ({
      riderId,
      distanceKm,
    }));
}