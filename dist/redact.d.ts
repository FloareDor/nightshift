/**
 * Strip secrets and personal data BEFORE anything leaves the user's app.
 * Errors and URLs routinely contain emails, tokens and card numbers.
 * We would rather over-redact than leak.
 */
export declare function redact(text: string): string;
/** Redacts query param values with sensitive names, then runs the general redaction. */
export declare function redactPath(path: string): string;
