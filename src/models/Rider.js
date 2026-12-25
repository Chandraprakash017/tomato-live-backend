import mongoose from "mongoose";

const riderSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
    },

    capacity: {
      type: Number,
      required: true,
      default: 2,
      min: 1,
    },
    dispatchVersion: {
  type: Number,
  default: 0,
},

    activeOrders: {
      type: Number,
      default: 0,
      min: 0,
    },

    isAvailable: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  }
);

export default mongoose.model("Rider", riderSchema);