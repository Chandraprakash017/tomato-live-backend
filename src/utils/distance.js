const EARTH_RADIUS_KM = 6371;

function toRadians(degrees) {
  return degrees * (Math.PI / 180);
}

export function calculateDistance(from, to) {
  const lat1 = toRadians(from.lat);
  const lat2 = toRadians(to.lat);

  const deltaLat = toRadians(to.lat - from.lat);
  const deltaLng = toRadians(to.lng - from.lng);

  const a =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(lat1) *
      Math.cos(lat2) *
      Math.sin(deltaLng / 2) ** 2;

  const c = 2 * Math.asin(
    Math.sqrt(Math.min(1, a))
  );

  return EARTH_RADIUS_KM * c;
}

export function calculateETA(distanceKm) {
  const AVERAGE_SPEED_KMH = 25;
  const ROAD_DISTANCE_FACTOR = 1.3;

  const roadDistance =
    distanceKm * ROAD_DISTANCE_FACTOR;

  const minutes =
    (roadDistance / AVERAGE_SPEED_KMH) * 60;

  return Math.ceil(minutes);
}