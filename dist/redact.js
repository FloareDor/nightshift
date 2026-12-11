/**
 * Strip secrets and personal data BEFORE anything leaves the user's app.
 * Errors and URLs routinely contain emails, tokens and card numbers.
 * We would rather over-redact than leak.
 */
const SENSITIVE_PARAMS = /^(token|access_token|refresh_token|id_token|key|api_key|apikey|secret|password|pass|pwd|auth|authorization|session|sessionid|code|signature|sig|email)$/i;
const PATTERNS = [
    [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "<jwt>"],
    [/\b(sk|pk|rk)_(live|test)_[A-Za-z0-9]{8,}\b/g, "<stripe-key>"],
    [/\b(ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{16,}\b/g, "<github-token>"],
    [/\bsk-[A-Za-z0-9_-]{16,}\b/g, "<api-key>"],
    [/\bxox[abposr]-[A-Za-z0-9-]{10,}\b/g, "<slack-token>"],
    [/\bAKIA[0-9A-Z]{16}\b/g, "<aws-key>"],
    [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer <token>"],
    [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<email>"],
    [/\b(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s"']+/gi, "<db-url>"],
];
function luhn(digits) {
    let sum = 0;
    let dbl = false;
    for (let i = digits.length - 1; i >= 0; i--) {
        let d = digits.charCodeAt(i) - 48;
        if (dbl) {
            d *= 2;
            if (d > 9)
                d -= 9;
        }
        sum += d;
        dbl = !dbl;
    }
    return sum % 10 === 0;
}
export function redact(text) {
    if (!text)
        return text;
    let out = text;
    for (const [re, rep] of PATTERNS)
        out = out.replace(re, rep);
    // card numbers: 13-19 digits, optional spaces/dashes, must pass luhn
    out = out.replace(/\b(?:\d[ -]?){12,18}\d\b/g, (m) => {
        const digits = m.replace(/[ -]/g, "");
        return luhn(digits) ? "<card>" : m;
    });
    // long random-looking strings (generic secrets)
    out = out.replace(/\b[A-Za-z0-9_\-]{40,}\b/g, (m) => (/[a-z]/.test(m) && /[A-Z0-9]/.test(m) ? "<secret>" : m));
    return out;
}
/** Redacts query param values with sensitive names, then runs the general redaction. */
export function redactPath(path) {
    const q = path.indexOf("?");
    if (q === -1)
        return redact(path);
    const base = path.slice(0, q);
    const params = path
        .slice(q + 1)
        .split("&")
        .map((kv) => {
        const [k, ...rest] = kv.split("=");
        if (!rest.length)
            return kv;
        return SENSITIVE_PARAMS.test(decodeURIComponentSafe(k)) ? `${k}=<redacted>` : kv;
    })
        .join("&");
    return redact(`${base}?${params}`);
}
function decodeURIComponentSafe(s) {
    try {
        return decodeURIComponent(s);
    }
    catch {
        return s;
    }
}
