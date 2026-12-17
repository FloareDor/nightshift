<img src="https://raw.githubusercontent.com/FloareDor/nightshift/main/assets/logo.svg" width="64" alt="nightshift owl">

# nightshift

[![npm](https://img.shields.io/npm/v/nightshift-oncall)](https://www.npmjs.com/package/nightshift-oncall) [![ci](https://github.com/FloareDor/nightshift/actions/workflows/ci.yml/badge.svg)](https://github.com/FloareDor/nightshift/actions/workflows/ci.yml) [![license: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

A small, open-source debugging agent for Next.js. When your app throws in production, nightshift finds the commit that caused it and opens a PR with a failing test and a fix. If the cause isn't in the code, it says so and doesn't open a PR.

It runs in your GitHub Actions with your Claude plan or your own API key.

![nightshift demo](https://raw.githubusercontent.com/FloareDor/nightshift/main/assets/demo.gif)

[Demo video](https://github.com/FloareDor/nightshift/raw/main/assets/demo.mp4) · [A real PR it opened](https://github.com/FloareDor/nightshift-e2e/pull/7)

## Setup

Needs Next.js 15+ and GitHub Actions.

```bash
npx nightshift-oncall init
```

It adds a hook and a workflow to your repo and walks you through the keys. To use your Claude plan, run `claude setup-token` and paste the token when asked.

## How it works

```mermaid
flowchart LR
  err([Error in production]) --> hook[Next.js hook<br/>strips secrets]
  hook -->|repository_dispatch| triage

  subgraph actions [Your GitHub Actions]
    triage[triage<br/>one issue per error] --> investigate[investigate<br/>agent writes test + fix<br/>read-only]
    investigate --> gate{test fails without fix,<br/>passes with it?}
    gate -->|yes| pr[publish<br/>opens a PR]
    gate -->|no| issue[publish<br/>posts findings on the issue]
    feedback([You reject, edit or comment]) --> learn[learn<br/>writes a lesson]
    learn --> lessons[.nightshift/lessons.md<br/>via a PR you merge]
  end

  lessons -.->|next run| investigate
```

1. A Next.js hook catches server errors, strips secrets and sends them to your GitHub Actions.
2. An agent reads the code and git history, writes a test that reproduces the bug, then a fix.
3. nightshift runs the test without and with the fix. Only if it fails, then passes, does it open a PR.
4. Otherwise it posts what it found on a GitHub issue. Either way, it can post to Slack.
5. When you reject or edit its fix, or comment on the issue, it writes a short lesson for next time. Lessons go into `.nightshift/lessons.md` through a PR you merge.

To change how it works, edit markdown files in `.nightshift/`: rules for the agent, the PR text, and its lessons.

It never merges. More detail: [how it works](https://github.com/FloareDor/nightshift/blob/main/docs/how-it-works.md), [configuration](https://github.com/FloareDor/nightshift/blob/main/docs/configuration.md).

## Why not just use a general agent?

Any coding agent can write the fix. nightshift is the setup around it, done for Next.js errors:

- It catches the error in your app, strips secrets, and keeps one issue per error.
- It opens a PR only if a new test fails without the fix and passes with it.
- The job that runs the model can't push, and the job that pushes never runs the model.
- It runs in GitHub Actions only when something breaks, so there's no server to keep running.
- It's free. You pay only for the model: your API key, or your Claude plan.

## Status

Early. Next.js only, server errors only. If it gets something wrong on your app, please open an issue.

## License

MIT
