import "dotenv/config";
import Redis from "ioredis";

export function createQueueConnection() {
  const connection = new Redis(
    process.env.REDIS_URL,
    {
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
    }
  );

  connection.on("error", (error) => {
    console.error(
      "Queue Redis error:",
      error.message
    );
  });

  return connection;
}