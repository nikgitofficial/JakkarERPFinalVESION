import { Router } from "express";
import { AppError } from "../lib/errors";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Rejects a malformed id in the URL with a 400 before it ever reaches Postgres. */
export function uuidParams(router: Router, ...names: string[]) {
  for (const name of names) {
    router.param(name, (_req, _res, next, value) =>
      UUID.test(String(value)) ? next() : next(new AppError(400, "That link isn't valid")));
  }
}
