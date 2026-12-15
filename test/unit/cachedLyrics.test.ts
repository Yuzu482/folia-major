import { wordPulse } from '@/components/app/presentation/classicMask';
import { expect, it } from 'vitest';
import { nextDraw } from '@/components/app/presentation/cachedLyrics';

it.each([60, 90, 120, 144])('paces a %i Hz animation clock at 60 draws per second', hz => {
    let due = 0;
    let draws = 0;
    for (let i = 0; i < hz * 5; i++) {
        const next = nextDraw(i * 1000 / hz, due);
        if (next === null) continue;
        due = next;
        draws++;
    }
    expect(draws).toBe(300);
});

it('drops missed refreshes after a long stall', () => {
    const due = nextDraw(500, 20);
    expect(due).toBeCloseTo(516.66667);
    expect(nextDraw(508, due!)).toBeNull();
});

it('glows only inside the word interval', () => {
    expect([0, 1, 1.5, 2, 3].map(t => wordPulse(t, 1, 2))).toEqual([0, 0, 1, 0, 0]);
});
