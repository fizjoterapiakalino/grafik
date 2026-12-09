jest.mock('../scripts/firebase-config.js', () => ({
    db: {
        collection: jest.fn().mockReturnThis(),
        doc: jest.fn().mockReturnThis(),
        get: jest.fn(),
        update: jest.fn(),
    },
}));

import {
    calculatePlannedVacationDays,
    calculateWorkingDays,
    expandAllMonths,
    initExpandedMonths,
    isMonthExpanded,
    renderGanttHeader,
    showLeaveTypePopup,
    destroyGanttPopups,
} from '../scripts/leaves-gantt.js';
import {
    hasSaturdayHolidayInMonth,
    hasSaturdayHolidayInRange,
    mergeAdjacentLeaves,
} from '../scripts/common.js';

describe('leaves Gantt helpers', () => {
    afterEach(() => {
        destroyGanttPopups();
        document.body.innerHTML = '';
    });

    test('counts planned vacation days excluding Polish holidays', () => {
        const leaves = [
            {
                id: 'leave-1',
                type: 'vacation',
                startDate: '2026-06-01',
                endDate: '2026-06-05',
            },
        ];

        expect(calculatePlannedVacationDays(leaves, 2026)).toBe(4);
        expect(calculateWorkingDays('2026-06-01', '2026-06-05')).toBe(4);
    });

    test('marks holiday days in the expanded Gantt header', () => {
        expandAllMonths();

        document.body.innerHTML = renderGanttHeader(2026);

        const holidayHeader = document.querySelector('.gantt-day-header[data-date="2026-06-04"]');
        expect(holidayHeader).not.toBeNull();
        expect(holidayHeader.classList.contains('holiday')).toBe(true);
        expect(holidayHeader.title).toBe('Święto');
    });

    test('calculates correct working days across October DST transition without +/- 1 day shift', () => {
        // 2026-10-24: Saturday, 2026-10-25: Sunday (DST change), 2026-10-26: Monday, 2026-10-27: Tuesday
        const leaves = [
            {
                id: 'dst-leave',
                type: 'vacation',
                startDate: '2026-10-24',
                endDate: '2026-10-27',
            },
        ];

        expect(calculateWorkingDays('2026-10-24', '2026-10-27')).toBe(2);
        expect(calculatePlannedVacationDays(leaves, 2026)).toBe(2);
    });

    test('destroyGanttPopups removes popup elements and clears listeners cleanly', () => {
        const popup = document.createElement('div');
        popup.className = 'gantt-leave-popup';
        document.body.appendChild(popup);
        expect(document.querySelector('.gantt-leave-popup')).not.toBeNull();

        destroyGanttPopups();
        expect(document.querySelector('.gantt-leave-popup')).toBeNull();

        // Dispatching mousedown after popup destruction should be safe
        expect(() => {
            document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        }).not.toThrow();
    });

    test('initExpandedMonths expands all 12 months for a future year', () => {
        const nextYear = new Date().getFullYear() + 1;
        initExpandedMonths(nextYear);
        for (let m = 0; m < 12; m++) {
            expect(isMonthExpanded(m)).toBe(true);
        }
    });

    test('hasSaturdayHolidayInMonth detects Polish Saturday holidays accurately', () => {
        // 2026-08-15 (Wniebowzięcie NMP) is Saturday; March 2026 has no Saturday holiday
        expect(hasSaturdayHolidayInMonth(2026, 7)).toBe(true);
        expect(hasSaturdayHolidayInMonth(2026, 2)).toBe(false);
        expect(hasSaturdayHolidayInRange('2026-08-10', '2026-08-14')).toBe(true);
        expect(hasSaturdayHolidayInRange('2026-03-10', '2026-03-14')).toBe(false);
    });

    test('showLeaveTypePopup omits Cancel button and hides schedule_pickup when month has no Saturday holiday', () => {
        showLeaveTypePopup({
            employeeName: 'Jan K.',
            startDate: '2026-03-10',
            endDate: '2026-03-12',
            x: 900,
            y: 900,
            year: 2026,
            employees: {},
            leaves: [],
        });

        const popup = document.querySelector('.gantt-leave-popup');
        expect(popup).not.toBeNull();
        expect(popup.querySelector('.gantt-popup-cancel')).toBeNull();
        expect(popup.querySelector('.gantt-popup-close')).not.toBeNull();
        expect(popup.querySelector('[data-type="schedule_pickup"]')).toBeNull();

        // August 2026 has Saturday holiday (Aug 15) -> schedule_pickup button is shown
        showLeaveTypePopup({
            employeeName: 'Jan K.',
            startDate: '2026-08-10',
            endDate: '2026-08-12',
            x: 100,
            y: 100,
            year: 2026,
            employees: {},
            leaves: [],
        });

        const augPopup = document.querySelector('.gantt-leave-popup');
        expect(augPopup.querySelector('[data-type="schedule_pickup"]')).not.toBeNull();
    });

    test('mergeAdjacentLeaves coalesces day-by-day same-type entries into one continuous period', () => {
        const merged = mergeAdjacentLeaves([
            { id: '1', type: 'vacation', startDate: '2026-05-04', endDate: '2026-05-04' },
            { id: '2', type: 'vacation', startDate: '2026-05-05', endDate: '2026-05-05' },
            { id: '3', type: 'vacation', startDate: '2026-05-06', endDate: '2026-05-06' },
            { id: '4', type: 'child_care_art_188', startDate: '2026-05-07', endDate: '2026-05-07' },
        ]);

        expect(merged).toHaveLength(2);
        expect(merged[0]).toMatchObject({ type: 'vacation', startDate: '2026-05-04', endDate: '2026-05-06' });
        expect(merged[1]).toMatchObject({ type: 'child_care_art_188', startDate: '2026-05-07', endDate: '2026-05-07' });
    });
});
