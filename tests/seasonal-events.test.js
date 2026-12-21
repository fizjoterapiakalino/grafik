/**
 * @jest-environment jsdom
 */

import { resolveActiveSeasonalEvent, SeasonalEvents } from '../scripts/seasonal-events.js';

describe('resolveActiveSeasonalEvent', () => {
    test('detects christmas between Dec 1 and Dec 26', () => {
        expect(resolveActiveSeasonalEvent(new Date(2026, 11, 1))).toBe('christmas');
        expect(resolveActiveSeasonalEvent(new Date(2026, 11, 21))).toBe('christmas');
        expect(resolveActiveSeasonalEvent(new Date(2026, 11, 26))).toBe('christmas');
    });

    test('detects newyear between Dec 27 and Jan 2', () => {
        expect(resolveActiveSeasonalEvent(new Date(2026, 11, 27))).toBe('newyear');
        expect(resolveActiveSeasonalEvent(new Date(2026, 11, 31))).toBe('newyear');
        expect(resolveActiveSeasonalEvent(new Date(2027, 0, 1))).toBe('newyear');
        expect(resolveActiveSeasonalEvent(new Date(2027, 0, 2))).toBe('newyear');
        expect(resolveActiveSeasonalEvent(new Date(2027, 0, 3))).toBeNull();
    });

    test('detects easter window (Easter - 7 days .. Easter + 2 days)', () => {
        // Easter 2026 is April 5 -> active March 29 .. April 7
        expect(resolveActiveSeasonalEvent(new Date(2026, 2, 28))).toBeNull();
        expect(resolveActiveSeasonalEvent(new Date(2026, 2, 29))).toBe('easter');
        expect(resolveActiveSeasonalEvent(new Date(2026, 3, 5))).toBe('easter');
        expect(resolveActiveSeasonalEvent(new Date(2026, 3, 7))).toBe('easter');
        expect(resolveActiveSeasonalEvent(new Date(2026, 3, 8))).toBeNull();
    });

    test('returns null outside seasonal windows', () => {
        expect(resolveActiveSeasonalEvent(new Date(2026, 5, 15))).toBeNull();
        expect(resolveActiveSeasonalEvent(new Date(2026, 10, 30))).toBeNull();
    });

    test('supports URL preview override in search and hash', () => {
        const summerDate = new Date(2026, 6, 15);
        expect(resolveActiveSeasonalEvent(summerDate, { search: '?event=easter' })).toBe('easter');
        expect(resolveActiveSeasonalEvent(summerDate, { hash: '#leaves?event=newyear' })).toBe('newyear');
        expect(resolveActiveSeasonalEvent(new Date(2026, 11, 24), { search: '?event=none' })).toBeNull();
    });
});

describe('SeasonalEvents.init and lazy CSS loading', () => {
    beforeEach(() => {
        delete document.body.dataset.event;
        localStorage.clear();
    });

    test('does not load events.css outside seasonal windows', async () => {
        const loadStyles = jest.fn().mockResolvedValue(undefined);
        const result = await SeasonalEvents.init({
            date: new Date(2026, 6, 15),
            location: { search: '', hash: '' },
            loadStyles,
        });

        expect(result).toBeNull();
        expect(loadStyles).not.toHaveBeenCalled();
        expect(document.body.dataset.event).toBeUndefined();
    });

    test('respects localStorage opt-out unless explicit preview override is passed', async () => {
        localStorage.setItem('seasonalEventsDisabled', 'true');
        const loadStyles = jest.fn().mockResolvedValue(undefined);

        const skipped = await SeasonalEvents.init({
            date: new Date(2026, 11, 24),
            location: { search: '', hash: '' },
            loadStyles,
        });
        expect(skipped).toBeNull();
        expect(loadStyles).not.toHaveBeenCalled();

        const previewed = await SeasonalEvents.init({
            date: new Date(2026, 11, 24),
            location: { search: '?event=christmas', hash: '' },
            loadStyles,
        });
        expect(previewed).toBe('christmas');
        expect(document.body.dataset.event).toBe('christmas');
        expect(loadStyles).toHaveBeenCalledTimes(1);
    });

    test('clears data-event when apply(null) is called', async () => {
        const loadStyles = jest.fn().mockResolvedValue(undefined);
        await SeasonalEvents.apply('easter', loadStyles);
        expect(document.body.dataset.event).toBe('easter');

        await SeasonalEvents.apply(null, loadStyles);
        expect(document.body.dataset.event).toBeUndefined();
    });
});
