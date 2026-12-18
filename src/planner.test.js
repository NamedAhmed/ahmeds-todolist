import { describe, expect, it } from 'vitest';
import { plannerCount, plannerLink } from './planner.js';

describe('Planner projects', () => {
  it('counts done tasks across every section', () => {
    const data = { sections: [{ tasks: [{ status: 2 }, { status: 1 }] }, { tasks: [{ status: 0 }, { status: 2 }] }] };
    expect(plannerCount(data)).toEqual({ done: 2, total: 4 });
    expect(plannerCount(null)).toEqual({ done: 0, total: 0 });
  });

  it('links to the project in Planner', () => {
    expect(plannerLink('abc')).toMatch(/\/\?p=abc&setup=1$/);
  });
});
