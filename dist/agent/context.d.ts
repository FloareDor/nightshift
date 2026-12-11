import type { Deployment } from "../github.js";
import type { ErrorEvent } from "../types.js";
export interface Context {
    timeline: string;
    liveDiffStat: string;
    frameLocations: string;
    previousLiveSha?: string;
}
export declare function buildContext(event: ErrorEvent, cwd: string, deployments: Deployment[]): Promise<Context>;
