import { z } from "zod";

import { askSupport } from "../services/support.service.js";

const supportSchema = z.object({
  order_id: z.string().regex(/^[a-fA-F0-9]{24}$/),

  question: z
    .string()
    .trim()
    .min(3)
    .max(500),
}).strict();

export async function supportAsk(req, res, next) {
  try {
    const data = supportSchema.parse(req.body);

    const result = await askSupport(
      data.order_id,
      data.question,
      req.user
    );

    return res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}