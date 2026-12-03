import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { calculateLintConfidence } from '../scripts/lint-gate.js';

describe('Lint confidence gate (>= 70%)', () => {
  it('passes at 100% when there are zero errors or warnings', () => {
    const result = calculateLintConfidence({ errorCount: 0, warningCount: 0, fatalErrorCount: 0 });
    assert.equal(result.score, 100);
    assert.equal(result.passed, true);
  });

  it('passes right at the 70% boundary (6 errors = -30%)', () => {
    const result = calculateLintConfidence({ errorCount: 6, warningCount: 0, fatalErrorCount: 0 });
    assert.equal(result.score, 70);
    assert.equal(result.passed, true);
  });

  it('fails when score drops below 70% (7 errors = 65%)', () => {
    const result = calculateLintConfidence({ errorCount: 7, warningCount: 0, fatalErrorCount: 0 });
    assert.equal(result.score, 65);
    assert.equal(result.passed, false);
  });

  it('fails immediately when fatal syntax errors exist even if score >= 70%', () => {
    const result = calculateLintConfidence({ errorCount: 1, warningCount: 0, fatalErrorCount: 1 });
    assert.equal(result.score, 95);
    assert.equal(result.passed, false);
  });
});
