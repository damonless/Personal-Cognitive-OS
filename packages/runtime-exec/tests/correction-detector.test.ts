import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildCorrectionGuidanceHint,
  detectCorrectionSignals,
  stripCodeAndTechnicalNoise,
} from '@pcos/runtime-exec';

describe('@pcos/runtime-exec bilingual correction detector', () => {
  it('classifies unhedged Chinese explicit directives for immediate preference write', () => {
    const cases = [
      '以后统一用 pnpm 跑构建',
      '不要再用表格输出状态',
      '记住我的要求：提交前必跑全量单测',
    ];

    for (const text of cases) {
      const res = detectCorrectionSignals(text);
      assert.equal(res.intent, 'explicit_directive', `Expected explicit_directive for: ${text}`);
      assert.equal(res.recommended_action, 'write_preference_now');
      assert.equal(res.should_write_preference_immediately, true);
      assert.equal(res.should_ask_before_write, false);
      assert.equal(res.language, 'zh');
      assert.ok(res.matched_phrases.length > 0);
      assert.ok(res.hint_message.includes('pcos_propose'));
    }
  });

  it('classifies unhedged English explicit directives for immediate preference write', () => {
    const cases = [
      'From now on, always prefer concise bullet points',
      'Never use markdown tables in summaries',
      'Remember my preference: default to using strict ESM',
    ];

    for (const text of cases) {
      const res = detectCorrectionSignals(text);
      assert.equal(res.intent, 'explicit_directive', `Expected explicit_directive for: ${text}`);
      assert.equal(res.recommended_action, 'write_preference_now');
      assert.equal(res.should_write_preference_immediately, true);
      assert.equal(res.should_ask_before_write, false);
      assert.equal(res.language, 'en');
    }
  });

  it('classifies ambiguous or single-turn feedback as ask_clarification', () => {
    const cases = [
      '这段解释太啰嗦了，稍微精简一点',
      'This reply is too verbose, make it more concise',
      '我一般比较喜欢列表排版',
      'I lean towards shorter answers',
    ];

    for (const text of cases) {
      const res = detectCorrectionSignals(text);
      assert.equal(res.intent, 'ambiguous_inference', `Expected ambiguous_inference for: ${text}`);
      assert.equal(res.recommended_action, 'ask_clarification');
      assert.equal(res.should_write_preference_immediately, false);
      assert.equal(res.should_ask_before_write, true);
    }
  });

  it('downgrades hedged or interrogative directive clauses to ask_clarification', () => {
    const cases = [
      '我们是不是以后统一用表格比较好？',
      'Should we always prefer composition from now on?',
      'Maybe never use classes in this module?',
    ];

    for (const text of cases) {
      const res = detectCorrectionSignals(text);
      assert.equal(res.intent, 'ambiguous_inference', `Expected hedged downgrade for: ${text}`);
      assert.equal(res.recommended_action, 'ask_clarification');
      assert.equal(res.should_write_preference_immediately, false);
      assert.equal(res.should_ask_before_write, true);
    }
  });

  it('routes factual and code bug corrections to verify_and_distill without preference write', () => {
    const zh = detectCorrectionSignals('不对，实测发现退出码是 124');
    assert.equal(zh.intent, 'factual_correction');
    assert.equal(zh.recommended_action, 'verify_and_distill');
    assert.equal(zh.should_write_preference_immediately, false);
    assert.equal(zh.should_ask_before_write, false);
    assert.ok(zh.categories.includes('bug_or_fact'));

    const en = detectCorrectionSignals("That's wrong, you broke the Windows process cleanup");
    assert.equal(en.intent, 'factual_correction');
    assert.equal(en.recommended_action, 'verify_and_distill');
    assert.equal(en.should_write_preference_immediately, false);
  });

  it('ignores fenced code blocks, inline backticks, and technical domain collocations', () => {
    const samples = [
      '```ts\n// always prefer concise\n// never use tables\n```',
      'Check `always use foo` inside inline code.',
      'Query SQLite tables and check JSON format in the schema.',
      '检查数据库表格和报文格式是否对齐。',
      '',
    ];

    for (const text of samples) {
      const res = detectCorrectionSignals(text);
      assert.equal(res.intent, 'none', `Expected none for technical/code input: ${text}`);
      assert.equal(res.recommended_action, 'none');
      assert.equal(res.hint_message, '');
    }

    const stripped = stripCodeAndTechnicalNoise('Look at `always use x` and SQL tables.');
    assert.equal(stripped.includes('always use x'), false);
    assert.equal(stripped.includes('SQL tables'), false);
    assert.equal(buildCorrectionGuidanceHint('none', 'en'), '');
  });

  it('processes 12,000-character repetitive input in linear time (<100ms)', () => {
    const huge = `${'Query database tables and JSON format. '.repeat(300)}\n以后统一用简洁列表`;
    const t0 = performance.now();
    const res = detectCorrectionSignals(huge);
    const elapsed = performance.now() - t0;
    assert.equal(res.intent, 'explicit_directive');
    assert.equal(elapsed < 100, true, `Expected <100ms, got ${elapsed.toFixed(2)}ms`);
  });
});
