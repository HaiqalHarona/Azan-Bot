import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';

export const DEFAULT_MIN_LINT_CONFIDENCE = 70;

/**
 * Computes a weighted lint confidence score from ESLint counts.
 * Starts at 100%, deducting 5% per error and 1% per warning.
 * Fails immediately if any fatal syntax/parse error is present or score < minConfidence.
 * @param {{
 *   errorCount: number,
 *   warningCount: number,
 *   fatalErrorCount?: number,
 *   minConfidence?: number,
 * }} metrics
 */
export function calculateLintConfidence({
  errorCount,
  warningCount,
  fatalErrorCount = 0,
  minConfidence = DEFAULT_MIN_LINT_CONFIDENCE,
}) {
  const rawScore = 100 - errorCount * 5 - warningCount * 1;
  const score = Math.max(0, Math.min(100, rawScore));
  const passed = fatalErrorCount === 0 && score >= minConfidence;

  return {
    score,
    passed,
    minConfidence,
    fatalErrorCount,
  };
}

/**
 * Runs ESLint across src/, tests/, and scripts/, prints diagnostics, and enforces >= 70% confidence.
 */
async function runLintGate() {
  const minConfidence = Number(process.env.MIN_LINT_CONFIDENCE ?? DEFAULT_MIN_LINT_CONFIDENCE);
  const eslint = new ESLint();
  const results = await eslint.lintFiles(['src/**/*.js', 'tests/**/*.js', 'scripts/**/*.js']);

  const formatter = await eslint.loadFormatter('stylish');
  const formatted = await formatter.format(results);
  if (formatted.trim().length > 0) {
    console.log(formatted);
  }

  let errorCount = 0;
  let warningCount = 0;
  let fatalErrorCount = 0;

  for (const result of results) {
    errorCount += result.errorCount;
    warningCount += result.warningCount;
    fatalErrorCount += result.fatalErrorCount;
  }

  const evaluation = calculateLintConfidence({
    errorCount,
    warningCount,
    fatalErrorCount,
    minConfidence,
  });

  const statusText = evaluation.passed ? 'PASSED' : 'FAILED';
  console.log(
    `[LINT GATE ${statusText}] Files: ${results.length} | Errors: ${errorCount} | Warnings: ${warningCount} | Fatal: ${fatalErrorCount} | Confidence: ${evaluation.score}% (min ${evaluation.minConfidence}%)`,
  );

  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    const summaryMd = [
      '### ESLint Confidence Gate',
      '',
      `| Metric | Value |`,
      `| :--- | :--- |`,
      `| Files Scanned | ${results.length} |`,
      `| Errors | ${errorCount} |`,
      `| Warnings | ${warningCount} |`,
      `| Fatal Syntax Errors | ${fatalErrorCount} |`,
      `| **Confidence Score** | **${evaluation.score}%** (Required: >= ${evaluation.minConfidence}%) |`,
      `| **Result** | **${statusText}** |`,
      '',
    ].join('\n');
    fs.appendFileSync(summaryPath, summaryMd, 'utf8');
  }

  if (!evaluation.passed) {
    process.exitCode = 1;
  }
}

const isEntrypoint = path.resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  runLintGate().catch((error) => {
    console.error('[LINT GATE ERROR]', error);
    process.exit(1);
  });
}
