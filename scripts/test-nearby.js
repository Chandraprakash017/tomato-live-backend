import "dotenv/config";

import redis from "../src/config/redis.js";

import {
  findNearbyRiders,
  getRiderLocation,
} from "../src/services/location.service.js";

async function runTests() {
  try {
    await redis.connect();

    const riderId =
      "6b2a90f09c201b2174f79732";

    console.log("\nTEST 1: Rider location");

    console.log(
      await getRiderLocation(riderId)
    );

    console.log("\nTEST 2: Nearby online riders");

    const nearby = await findNearbyRiders(
      31.2536,
      75.7054,
      5
    );

    console.log(nearby);

    console.log("\nWaiting 65 seconds...");

    await new Promise((resolve) =>
      setTimeout(resolve, 65000)
    );

    console.log("\nTEST 3: Rider after timeout");

    console.log(
      await getRiderLocation(riderId)
    );

    console.log("\nTEST 4: Nearby riders after timeout");

    console.log(
      await findNearbyRiders(
        31.2536,
        75.7054,
        5
      )
    );
  } finally {
    await redis.quit();
  }
}

runTests().catch(console.error);