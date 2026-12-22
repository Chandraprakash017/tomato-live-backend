import { z } from "zod";
import {
  createOrder,
  getOrderById,
  updateOrderStatus,
} from "../services/order.service.js";

const locationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
}).strict();

const createOrderSchema = z.object({
  restaurantId: z.string().regex(/^[a-fA-F0-9]{24}$/),

  items: z.array(
    z.object({
      name: z.string().trim().min(1).max(150),
      quantity: z.number().int().min(1).max(100),
      price: z.number().positive().max(100000),
    }).strict()
  ).min(1).max(50),

  deliveryLocation: locationSchema,
}).strict();

export async function placeOrder(req, res, next) {
  try {
    const data = createOrderSchema.parse(req.body);

    const idempotencyKey = req.get("Idempotency-Key");

    const { order, replayed } = await createOrder(
      req.user._id,
      data,
      idempotencyKey
    );

    res.status(replayed ? 200 : 201).json({
      id: order._id.toString(),
      customerId: order.customerId,
      restaurantId: order.restaurantId,
      riderId: order.riderId,
      items: order.items,
      total: order.total,
      status: order.status,
      paymentStatus: order.paymentStatus,
      pickupLocation: order.pickupLocation,
      deliveryLocation: order.deliveryLocation,
      createdAt: order.createdAt,
      replayed,
    });
  } catch (error) {
    next(error);
  }
}
const statusSchema = z.object({
  status: z.enum([
    "PLACED",
    "ACCEPTED",
    "READY",
    "PICKED_UP",
    "DELIVERED",
    "CANCELLED",
  ]),
}).strict();

function formatOrder(order) {
  return {
    id: order._id.toString(),
    customerId: order.customerId,
    restaurantId: order.restaurantId,
    riderId: order.riderId,
    items: order.items,
    total: order.total,
    status: order.status,
    paymentStatus: order.paymentStatus,
    pickupLocation: order.pickupLocation,
    deliveryLocation: order.deliveryLocation,
    statusHistory: order.statusHistory,
    assignedAt: order.assignedAt,
    deliveredAt: order.deliveredAt,
    cancelledAt: order.cancelledAt,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

export async function getOrder(req, res, next) {
  try {
    const order = await getOrderById(
      req.params.id,
      req.user
    );

    res.status(200).json(formatOrder(order));
  } catch (error) {
    next(error);
  }
}

export async function changeOrderStatus(
  req,
  res,
  next
) {
  try {
    const { status } = statusSchema.parse(
      req.body
    );

    const order = await updateOrderStatus(
      req.params.id,
      status,
      req.user
    );

    res.status(200).json(formatOrder(order));
  } catch (error) {
    next(error);
  }
}