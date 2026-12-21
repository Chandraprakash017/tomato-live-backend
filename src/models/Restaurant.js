import mongoose from "mongoose";

const restaurantSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
    },

    name: {
      type: String,
      required: true,
    },

    location: {
      lat: {
        type: Number,
        required: true,
        min: -90,
        max: 90,
      },

      lng: {
        type: Number,
        required: true,
        min: -180,
        max: 180,
      },
    },
  },
  {
    timestamps: true,
  }
);

export default mongoose.model(
  "Restaurant",
  restaurantSchema
);