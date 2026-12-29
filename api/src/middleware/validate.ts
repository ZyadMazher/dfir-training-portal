import type { NextFunction, Request, Response } from "express";
import { z } from "zod";

export function requireUuidParam(name: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const parsed = z.string().uuid().safeParse(req.params[name]);
    if (!parsed.success) {
      return res.status(400).json({ error: `Invalid ${name}` });
    }
    return next();
  };
}
