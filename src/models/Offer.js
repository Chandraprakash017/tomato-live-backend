import mongoose from "mongoose";

const offerSchema = new mongoose.Schema(
  {
    orderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Order",
      required: true,
    },

    riderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Rider",
      required: true,
    },

    status: {
      type: String,
      enum: [
        "PENDING",
        "ACCEPTED",
        "EXPIRED",
        "REJECTED",
        "CANCELLED",
      ],
      default: "PENDING",
    },

    distanceKm: {
      type: Number,
      required: true,
      min: 0,
    },

    expiresAt: {
      type: Date,
      required: true,
    },

    acceptedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

offerSchema.index(
  { orderId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: "PENDING",
    },
  }
);

offerSchema.index(
  { orderId: 1, riderId: 1 },
  { unique: true }
);

offerSchema.index({
  riderId: 1,
  status: 1,
  expiresAt: 1,
});

offerSchema.index({
  status: 1,
  expiresAt: 1,
});

export default mongoose.model(
  "Offer",
  offerSchema
);