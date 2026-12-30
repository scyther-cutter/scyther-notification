import { describe, expect, test } from 'bun:test';
import { checkCoverage, summarize } from './coverage-gate';

const lcov = `SF:src/a.ts
FNF:4
FNH:2
LF:10
LH:5
end_of_record
SF:src/b.ts
FNF:6
FNH:6
LF:30
LH:30
end_of_record
`;

describe('coverage-gate', () => {
  test('sums lines and functions across all files', () => {
    expect(summarize(lcov)).toEqual({ lines: 35 / 40, functions: 8 / 10 });
  });

  test('passes when the total reaches the minimum, even with a file below it', () => {
    expect(checkCoverage(summarize(lcov), 0.8)).toEqual([]);
  });

  test('reports the dimensions below the minimum', () => {
    expect(checkCoverage({ lines: 0.79, functions: 0.9 }, 0.8)).toEqual(['lines 79.0% < 80%']);
  });

  test('empty lcov counts as zero', () => {
    expect(summarize('')).toEqual({ lines: 0, functions: 0 });
  });
});
