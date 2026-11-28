import { AsyncLocalStorage } from "node:async_hooks";

export interface RequestContext { requestId: string }

/** Carries the request id through async calls so logs and audit rows can be tied back to one request. */
export const requestContext = new AsyncLocalStorage<RequestContext>();
export const currentRequestId = (): string | null => requestContext.getStore()?.requestId ?? null;
