import { nightshift } from "nightshift-oncall/next";

// Every server error goes through here. Nightshift groups it, strips secrets/PII,
// and sends one repository_dispatch per new error group to GitHub.
export const onRequestError = nightshift();
