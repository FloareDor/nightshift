import type { Deployment } from "./github.js";
import type { ErrorEvent } from "./types.js";
export declare function parseEvent(raw: unknown): ErrorEvent;
/** Reads the event from a file: either a GitHub event (client_payload.e) or a bare ErrorEvent. */
export declare function readEventFile(path: string): ErrorEvent;
/** Deployments handed from the triage job to the investigate job (only the fields we use). */
export declare function parseDeployments(raw: string | undefined): Deployment[];
