import { randomUUID } from "node:crypto";
import { NextFunction, Request, Response } from "express";
import { requestContext } from "../lib/context";

const SAFE = /^[\w.-]{8,64}$/;

export function requestId(req: Request, res: Response, next: NextFunction) {
  const incoming = req.headers["x-request-id"];
  const id = typeof incoming === "string" && SAFE.test(incoming) ? incoming : randomUUID();
  res.setHeader("X-Request-Id", id);
  requestContext.run({ requestId: id }, next);
}
