// Bun's coverageThreshold is per file; the project gate is on the total.

export type Summary = { lines: number; functions: number };

const ratio = (hit: number, found: number) => (found === 0 ? 0 : hit / found);
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

export function summarize(lcov: string): Summary {
  const totals = { LF: 0, LH: 0, FNF: 0, FNH: 0 };
  for (const line of lcov.split('\n')) {
    const [key, value] = line.split(':');
    if (key && key in totals) totals[key as keyof typeof totals] += Number(value);
  }
  return { lines: ratio(totals.LH, totals.LF), functions: ratio(totals.FNH, totals.FNF) };
}

export function checkCoverage(summary: Summary, minimum: number): string[] {
  const names: Record<keyof Summary, string> = { lines: 'lines', functions: 'functions' };
  return (Object.keys(names) as (keyof Summary)[])
    .filter((dimension) => summary[dimension] < minimum)
    .map(
      (dimension) =>
        `${names[dimension]} ${(summary[dimension] * 100).toFixed(1)}% < ${minimum * 100}%`,
    );
}

if (import.meta.main) {
  const path = process.argv[2] ?? 'coverage/lcov.info';
  const summary = summarize(await Bun.file(path).text());
  const failures = checkCoverage(summary, 0.8);
  process.stdout.write(
    `total coverage: lines ${pct(summary.lines)}, functions ${pct(summary.functions)}\n`,
  );
  if (failures.length > 0) {
    process.stderr.write(`coverage below the minimum: ${failures.join(', ')}\n`);
    process.exit(1);
  }
}
