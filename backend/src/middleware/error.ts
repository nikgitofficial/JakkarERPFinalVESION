import { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { isProd } from "../config/env";
import { currentRequestId } from "../lib/context";
import { AppError } from "../lib/errors";
import { errFields, logger } from "../lib/logger";
import { captureError } from "../services/monitor";

export function notFound(_req: Request, _res: Response, next: NextFunction) {
  next(new AppError(404, "Route not found"));
}

function send(res: Response, status: number, body: Record<string, unknown>) {
  return res.status(status).json({ ...body, requestId: currentRequestId() ?? undefined });
}

export function errorHandler(err: any, req: Request, res: Response, next: NextFunction) {
  if (res.headersSent) return next(err);

  if (err instanceof ZodError) {
    return send(res, 400, {
      error: "Please check the highlighted fields",
      fields: Object.fromEntries(err.issues.map((i) => [i.path.join("."), i.message])),
    });
  }
  if (err instanceof AppError) return send(res, err.status, { error: err.message, details: err.details });

  // body-parser
  if (err?.type === "entity.parse.failed") return send(res, 400, { error: "The request body isn't valid JSON" });
  if (err?.type === "entity.too.large") return send(res, 413, { error: "The request is too large" });

  // Postgres
  switch (err?.code) {
    case "23505": return send(res, 409, { error: "That value already exists" });
    case "23514": return send(res, 409, { error: "That change would break a data rule" });
    case "23503": return send(res, 409, { error: "That record is still in use, or refers to something that no longer exists" });
    case "22P02": return send(res, 400, { error: "A value in the request isn't in the right format" });
    case "22003": return send(res, 400, { error: "A number in the request is out of range" });
    case "22007":
    case "22008": return send(res, 400, { error: "A date in the request isn't valid" });
    case "P0001": return send(res, 409, { error: String(err.message ?? "That change isn't allowed") });
    case "40001":
    case "40P01":
      logger.warn("transaction conflict", { code: err.code, path: req.originalUrl });
      return send(res, 503, { error: "The system was busy with another change. Please try again." });
    case "57014": return send(res, 503, { error: "That took too long. Please try again." });
  }

  void captureError(err, { method: req.method, path: req.originalUrl, requestId: currentRequestId() });
  logger.error("unhandled error", { method: req.method, path: req.originalUrl, ...errFields(err) });
  return send(res, 500, { error: isProd ? "Something went wrong" : String(err?.message ?? err) });
}
