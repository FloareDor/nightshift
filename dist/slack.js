export async function postSlack(webhook, text) {
    if (!webhook)
        return;
    try {
        await fetch(webhook, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ text, unfurl_links: false }),
            signal: AbortSignal.timeout(5000),
        });
    }
    catch {
        // Slack being down should not fail the investigation
    }
}
