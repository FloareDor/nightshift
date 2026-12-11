/**
 * Error grouping. One bug can throw thousands of errors with slightly different
 * messages ("cannot read 'id' of user 123" vs "... of user 456"). We normalize the
 * message and keep only the top frames (function + file, no line numbers, since
 * those move on every deploy) so all of them collapse into one group.
 *
 * Pure JS (no node:crypto) so it runs in the edge runtime too.
 */
export declare function normalizeMessage(msg: string): string;
export interface Frame {
    fn: string;
    file: string;
}
/** Parses V8 stack lines like "at fn (file:1:2)" and "at file:1:2". */
export declare function parseFrames(stack: string): Frame[];
export declare function normalizeFile(file: string): string;
/** FNV-1a 32 bit, hex. Good enough for grouping, not for security. */
export declare function fnv1a(s: string): string;
export declare function fingerprint(name: string, message: string, stack: string, routePath?: string): string;
