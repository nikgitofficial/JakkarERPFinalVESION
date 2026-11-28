import { NextFunction, Request, RequestHandler, Response } from "express";

/** Express 4 does not catch rejected promises; wrap async handlers. */
export const wrap =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>): RequestHandler =>
  (req, res, next) => { fn(req, res, next).catch(next); };
