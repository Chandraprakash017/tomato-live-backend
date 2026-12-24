import "dotenv/config";
import jwt from "jsonwebtoken";

const BASE_URL = "http://localhost:5001";

const riders = [
  {
    id: "6b2a90f09c201b2174f79732",
    lat: 31.2540,
    lng: 75.7060,
  },
  {
    id: "6b2a90f09c201b2174f79733",
    lat: 31.2700,
    lng: 75.7200,
  },
  {
    id: "6b2a90f09c201b2174f79734",
    lat: 31.3500,
    lng: 75.8000,
  },
];

function generateToken(riderId) {
  return jwt.sign(
    {
      sub: riderId,
      role: "rider",
    },
    process.env.JWT_SECRET,
    {
      expiresIn: "1h",
      algorithm: "HS256",
    }
  );
}

async function sendLocation(
  riderId,
  lat,
  lng,
  token
) {
  const response = await fetch(
    `${BASE_URL}/api/riders/${riderId}/location`,
    {
      method: "POST",

      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },

      body: JSON.stringify({ lat, lng }),
    }
  );

  console.log("HTTP Status:", response.status);
  console.log("Response:", await response.json());
}

async function runTests() {
  console.log("\nTEST 1: Update rider locations");

  for (const rider of riders) {
    await sendLocation(
      rider.id,
      rider.lat,
      rider.lng,
      generateToken(rider.id)
    );
  }

  console.log("\nTEST 2: Update another rider's location");

  await sendLocation(
    riders[1].id,
    31.2540,
    75.7060,
    generateToken(riders[0].id)
  );

  console.log("\nTEST 3: Invalid coordinates");

  await sendLocation(
    riders[0].id,
    100,
    200,
    generateToken(riders[0].id)
  );

  console.log("\nTEST 4: Invalid token");

  await sendLocation(
    riders[0].id,
    31.2540,
    75.7060,
    "invalid-token"
  );
}

runTests().catch(console.error);