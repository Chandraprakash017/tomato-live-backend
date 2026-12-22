import "dotenv/config";
import User from "./models/User.js";
import Rider from "./models/Rider.js";
import Restaurant from "./models/Restaurant.js";
import app from "./app.js";
import { connectDB } from "./config/database.js";
import redis from "./config/redis.js";
import Order from "./models/Order.js";
import PaymentEvent from "./models/PaymentEvent.js";

const PORT = process.env.PORT || 5000;

const startServer = async () => {
  try {
    await connectDB();
    await Promise.all([
  User.init(),
  Rider.init(),
  Restaurant.init(),
  Order.init(),
  PaymentEvent.init(),
]);

    await redis.connect();

    app.listen(PORT, () => {
      console.log(
        `Tomato Live running on http://localhost:${PORT}`
      );
    });
  } catch (error) {
    console.error(
      "Server startup failed:",
      error.message
    );

    process.exit(1);
  }
};

startServer();