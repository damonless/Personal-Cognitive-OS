export interface BraceDepthState {
  braceDepth: number;
  typeBraceDepth: number;
  foundBodyOpen: boolean;
}

interface PpFrame {
  readonly entryBraceDepth: number;
  readonly entryTypeBraceDepth: number;
  readonly entryFoundBodyOpen: boolean;
  readonly branchBraceDepths: number[];
  readonly branchTypeBraceDepths: number[];
  anyFoundBodyOpen: boolean;
  hasElse: boolean;
  inDeadBranch: boolean;
  readonly parentDead: boolean;
}

const PP_DIRECTIVE_RE = /^\s*#\s*(if|ifdef|ifndef|elif|else|endif)\b/;

export class PreprocessorBraceTracker {
  private readonly stack: PpFrame[] = [];
  private unclosedIfdefBraceDelta = 0;

  isDead(): boolean {
    const top = this.stack[this.stack.length - 1];
    return top !== undefined && top.inDeadBranch;
  }

  isEmpty(): boolean {
    return this.stack.length === 0;
  }

  processDirective(cleanLine: string, state: BraceDepthState): boolean {
    const ppMatch = cleanLine.match(PP_DIRECTIVE_RE);
    if (!ppMatch) return false;
    const dir = ppMatch[1];
    if (dir === 'if' || dir === 'ifdef' || dir === 'ifndef') {
      this.pushBranch(dir, cleanLine, state);
    } else if (dir === 'elif' || dir === 'else') {
      this.switchBranch(dir, cleanLine, state);
    } else if (dir === 'endif') {
      this.popBranch(state);
    }
    return true;
  }

  private pushBranch(dir: string, cleanLine: string, state: BraceDepthState): void {
    const isIfZero = dir === 'if' && /^#\s*if\s+(?:0|false)\b/.test(cleanLine.trim());
    const parentDead = this.isDead();
    this.stack.push({
      entryBraceDepth: state.braceDepth,
      entryTypeBraceDepth: state.typeBraceDepth,
      entryFoundBodyOpen: state.foundBodyOpen,
      branchBraceDepths: [],
      branchTypeBraceDepths: [],
      anyFoundBodyOpen: state.foundBodyOpen,
      hasElse: false,
      inDeadBranch: parentDead || isIfZero,
      parentDead,
    });
  }

  private switchBranch(dir: string, cleanLine: string, state: BraceDepthState): void {
    const top = this.stack[this.stack.length - 1];
    if (!top) return;
    if (!top.inDeadBranch) {
      top.branchBraceDepths.push(state.braceDepth);
      top.branchTypeBraceDepths.push(state.typeBraceDepth);
      top.anyFoundBodyOpen = top.anyFoundBodyOpen || state.foundBodyOpen;
    }
    if (dir === 'else') {
      top.hasElse = true;
      top.inDeadBranch = top.parentDead;
    } else {
      const isElifZero = /^#\s*elif\s+(?:0|false)\b/.test(cleanLine.trim());
      top.inDeadBranch = top.parentDead || isElifZero;
    }
    state.braceDepth = top.entryBraceDepth;
    state.typeBraceDepth = top.entryTypeBraceDepth;
    state.foundBodyOpen = top.entryFoundBodyOpen;
  }

  private popBranch(state: BraceDepthState): void {
    const top = this.stack.pop();
    if (!top) return;
    if (!top.inDeadBranch) {
      top.branchBraceDepths.push(state.braceDepth);
      top.branchTypeBraceDepths.push(state.typeBraceDepth);
      top.anyFoundBodyOpen = top.anyFoundBodyOpen || state.foundBodyOpen;
    }
    if (top.branchBraceDepths.length === 0) {
      state.braceDepth = top.entryBraceDepth;
      state.typeBraceDepth = top.entryTypeBraceDepth;
      state.foundBodyOpen = top.entryFoundBodyOpen;
      return;
    }
    if (top.hasElse) {
      state.braceDepth = Math.max(...top.branchBraceDepths);
      state.typeBraceDepth = Math.max(...top.branchTypeBraceDepths);
      state.foundBodyOpen = top.anyFoundBodyOpen;
      return;
    }
    const maxBranch = Math.max(...top.branchBraceDepths);
    const minBranch = Math.min(...top.branchBraceDepths);
    if (maxBranch > top.entryBraceDepth) {
      this.unclosedIfdefBraceDelta += maxBranch - top.entryBraceDepth;
      state.braceDepth = maxBranch;
    } else if (minBranch < top.entryBraceDepth && this.unclosedIfdefBraceDelta > 0) {
      const closed = Math.min(this.unclosedIfdefBraceDelta, top.entryBraceDepth - minBranch);
      this.unclosedIfdefBraceDelta -= closed;
      state.braceDepth = top.entryBraceDepth - closed;
    } else {
      state.braceDepth = Math.max(top.entryBraceDepth, maxBranch);
    }
    state.typeBraceDepth = Math.max(top.entryTypeBraceDepth, ...top.branchTypeBraceDepths);
    state.foundBodyOpen = top.entryFoundBodyOpen || top.anyFoundBodyOpen;
  }
}

export function computeDeadPreprocessorLines(maskedLines: readonly string[]): boolean[] {
  const dead = new Array<boolean>(maskedLines.length).fill(false);
  const tracker = new PreprocessorBraceTracker();
  const state: BraceDepthState = { braceDepth: 0, typeBraceDepth: 0, foundBodyOpen: false };
  for (let i = 0; i < maskedLines.length; i++) {
    const line = maskedLines[i] ?? '';
    if (tracker.processDirective(line, state)) {
      dead[i] = true;
      continue;
    }
    dead[i] = tracker.isDead();
  }
  return dead;
}
