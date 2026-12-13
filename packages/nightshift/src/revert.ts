/**
 * "Revert abc123 first" is only good advice when it is true: the commit shipped in the live
 * deploy, it was not in the deploy before (so rolling back undoes it), and `git revert` applies
 * cleanly on the current branch. Checked in a throwaway worktree, never in the agent's checkout.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exec } from "./exec.js";

export interface RevertInfo {
  sha: string;
  /** the culprit is part of the deploy that was live when the error happened */
  inLiveDeploy: boolean;
  /** ...and was not in the deploy before it, so rolling back to that deploy removes it */
  introducedByLiveDeploy: boolean;
  /** `git revert` applies on HEAD without conflicts */
  clean: boolean;
  /** previous production deploy (rollback target) */
  previousDeploySha?: string;
}

const SHA = /^[0-9a-f]{7,40}$/;

export async function checkRevert(
  cwd: string,
  culprit: string | undefined,
  liveSha?: string,
  previousLiveSha?: string,
): Promise<RevertInfo | undefined> {
  if (!culprit || !SHA.test(culprit)) return undefined;
  const full = (await exec(`git rev-parse --verify -q ${culprit}^{commit}`, { cwd })).out.trim();
  if (!/^[0-9a-f]{40}$/.test(full)) return undefined;
  const isAncestor = async (a: string, b: string) =>
    (await exec(`git merge-base --is-ancestor ${a} ${b}`, { cwd })).code === 0;
  const live = liveSha && SHA.test(liveSha) ? liveSha : "HEAD";
  const inLiveDeploy = await isAncestor(full, live);
  const introducedByLiveDeploy =
    inLiveDeploy && !!previousLiveSha && SHA.test(previousLiveSha) && !(await isAncestor(full, previousLiveSha));

  const dir = mkdtempSync(join(tmpdir(), "nightshift-revert-"));
  let clean = false;
  try {
    const add = await exec(`git worktree add -q --detach ${dir} HEAD`, { cwd });
    if (add.code === 0) {
      const r = await exec(
        `git -c user.name=nightshift -c user.email=nightshift@localhost revert --no-edit --no-commit ${full}`,
        { cwd: dir },
      );
      clean = r.code === 0;
    }
  } finally {
    await exec(`git worktree remove --force ${dir}`, { cwd });
    rmSync(dir, { recursive: true, force: true });
  }
  return { sha: full, inLiveDeploy, introducedByLiveDeploy, clean, previousDeploySha: previousLiveSha };
}

/** Should the message lead with "revert first"? */
export function shouldSuggestRevert(r: RevertInfo | undefined, modelSays?: boolean): boolean {
  if (!r?.clean || !r.inLiveDeploy) return false;
  return !!modelSays || r.introducedByLiveDeploy;
}
