import * as DMPModule from 'diff-match-patch';

export const DIFF_DELETE = -1 as const;
export const DIFF_EQUAL = 0 as const;
export const DIFF_INSERT = 1 as const;

export type DiffOp = -1 | 0 | 1;
export type DiffTuple = [DiffOp, string];

interface DMPInstance {
  diff_main(text1: string, text2: string): DiffTuple[];
  diff_cleanupSemantic(diffs: DiffTuple[]): void;
}

type DMPConstructor = new () => DMPInstance;

function createDMP(): DMPInstance {
  const mod = DMPModule as unknown as {
    diff_match_patch?: DMPConstructor;
    default?: DMPConstructor | { diff_match_patch?: DMPConstructor };
  };
  const Ctor =
    mod.diff_match_patch ||
    (typeof mod.default === 'function' ? mod.default : mod.default?.diff_match_patch);
  if (!Ctor) {
    throw new Error('diff-match-patch constructor not available');
  }
  return new Ctor();
}

/**
 * Strip YAML frontmatter for prose-only comparison when desired.
 */
export function stripFrontmatter(raw: string): string {
  return raw.replace(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '').trimStart();
}

export function computeCharDiff(textA: string, textB: string): DiffTuple[] {
  const dmp = createDMP();
  const diffs = dmp.diff_main(textA, textB);
  dmp.diff_cleanupSemantic(diffs);
  return diffs;
}

export interface ParagraphBlock {
  index: number;
  textA: string;
  textB: string;
  diffs: DiffTuple[];
  hasChanges: boolean;
}

/**
 * Align two texts by blank-line paragraphs so writers can cherry-pick individual
 * paragraphs from a parallel branch or AI revision into the current manuscript.
 */
export function buildParagraphDiffBlocks(textA: string, textB: string): ParagraphBlock[] {
  const parasA = textA
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  const parasB = textB
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  // Align paragraphs using LCS on normalized strings / similarity fallback
  const n = parasA.length;
  const m = parasB.length;
  const maxLen = Math.max(n, m);

  if (maxLen === 0) return [];

  // Use a simple Needleman-Wunsch style alignment scored by shared-character similarity
  const score = (a: string, b: string): number => {
    if (a === b) return 10;
    const setA = new Set(a);
    let shared = 0;
    for (const ch of b) {
      if (setA.has(ch)) shared++;
    }
    const ratio = shared / Math.max(a.length, b.length, 1);
    return ratio > 0.35 ? ratio * 6 : -1;
  };

  const dp: number[][] = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0));
  const bt: number[][] = Array.from({ length: n + 1 }, () => Array(m + 1).fill(0));

  for (let i = 1; i <= n; i++) {
    dp[i][0] = i * -2;
    bt[i][0] = 1; // up (delete from A)
  }
  for (let j = 1; j <= m; j++) {
    dp[0][j] = j * -2;
    bt[0][j] = 2; // left (insert from B)
  }

  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const diag = dp[i - 1][j - 1] + score(parasA[i - 1], parasB[j - 1]);
      const up = dp[i - 1][j] - 2;
      const left = dp[i][j - 1] - 2;
      if (diag >= up && diag >= left) {
        dp[i][j] = diag;
        bt[i][j] = 0;
      } else if (up >= left) {
        dp[i][j] = up;
        bt[i][j] = 1;
      } else {
        dp[i][j] = left;
        bt[i][j] = 2;
      }
    }
  }

  const pairs: Array<[string, string]> = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && bt[i][j] === 0) {
      pairs.push([parasA[i - 1], parasB[j - 1]]);
      i--;
      j--;
    } else if (i > 0 && (j === 0 || bt[i][j] === 1)) {
      pairs.push([parasA[i - 1], '']);
      i--;
    } else {
      pairs.push(['', parasB[j - 1]]);
      j--;
    }
  }
  pairs.reverse();

  return pairs.map(([a, b], idx) => {
    const diffs = computeCharDiff(a, b);
    const hasChanges = diffs.some(([op]) => op !== DIFF_EQUAL);
    return {
      index: idx,
      textA: a,
      textB: b,
      diffs,
      hasChanges,
    };
  });
}
