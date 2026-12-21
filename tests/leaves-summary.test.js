/**
 * @jest-environment jsdom
 */

jest.mock('../scripts/firebase-config.js', () => ({
    db: {
        collection: jest.fn().mockReturnThis(),
        doc: jest.fn().mockReturnThis(),
        get: jest.fn(),
        update: jest.fn(),
    },
}));

import { EmployeeManager } from '../scripts/employee-manager.js';
import { LeavesSummary, resolveEmployeeLeaveInfo } from '../scripts/leaves-summary.js';

describe('resolveEmployeeLeaveInfo (automatic unused vacation carryover)', () => {
    test('auto-calculates carriedOver from previous year unused vacation when no manual override exists', () => {
        const employee = {
            displayName: 'Jan Kowalski',
            leaveEntitlement: 26,
            carriedOverLeaveByYear: { 2026: 2 },
        };
        const allLeaves = {
            // 2026-06-01..2026-06-05 has 4 workdays (2026-06-04 is Boże Ciało)
            'Jan Kowalski': [
                { id: 'l1', type: 'vacation', startDate: '2026-06-01', endDate: '2026-06-05' },
            ],
        };

        const info2027 = resolveEmployeeLeaveInfo(employee, allLeaves, 2027);
        expect(info2027).toEqual({
            entitlement: 26,
            carriedOver: 24, // 26 + 2 - 4
            isAutoCarriedOver: true,
            autoSourceYear: 2026,
        });
    });

    test('prefers manual user override in carriedOverLeaveByYear over automatic calculation', () => {
        const employee = {
            displayName: 'Jan Kowalski',
            leaveEntitlement: 26,
            carriedOverLeaveByYear: { 2026: 2, 2027: 5 },
        };
        const allLeaves = {
            'Jan Kowalski': [
                { id: 'l1', type: 'vacation', startDate: '2026-06-01', endDate: '2026-06-05' },
            ],
        };

        const info2027 = resolveEmployeeLeaveInfo(employee, allLeaves, 2027);
        expect(info2027).toEqual({
            entitlement: 26,
            carriedOver: 5,
            isAutoCarriedOver: false,
            autoSourceYear: null,
        });
    });

    test('clamps negative previous-year balance to 0 when calculating carryover', () => {
        const employee = {
            displayName: 'Anna Nowak',
            leaveEntitlement: 2,
            carriedOverLeaveByYear: { 2026: 0 },
        };
        const allLeaves = {
            'Anna Nowak': [
                { id: 'l1', type: 'vacation', startDate: '2026-07-06', endDate: '2026-07-10' }, // 5 workdays
            ],
        };

        const info2027 = resolveEmployeeLeaveInfo(employee, allLeaves, 2027);
        expect(info2027.carriedOver).toBe(0);
        expect(info2027.isAutoCarriedOver).toBe(true);
    });

    test('falls back to legacy carriedOverLeave when previous year has no data in system', () => {
        const employee = {
            displayName: 'Piotr Zieliński',
            leaveEntitlement: 26,
            carriedOverLeave: 3,
        };

        const info2026 = resolveEmployeeLeaveInfo(employee, {}, 2026);
        expect(info2026).toEqual({
            entitlement: 26,
            carriedOver: 3,
            isAutoCarriedOver: false,
            autoSourceYear: null,
        });
    });
});

describe('LeavesSummary combined annual & care table', () => {
    afterEach(() => {
        jest.restoreAllMocks();
        document.body.innerHTML = '';
    });

    test('renders vacation summary and care columns in a single combined table with auto carryover', () => {
        const employees = {
            emp1: {
                firstName: 'Jan',
                lastName: 'Kowalski',
                displayName: 'Jan Kowalski',
                leaveEntitlement: 26,
                carriedOverLeaveByYear: { 2026: 0 },
            },
        };

        jest.spyOn(EmployeeManager, 'getAll').mockReturnValue(employees);
        jest.spyOn(EmployeeManager, 'getFullNameById').mockReturnValue('Jan Kowalski');
        jest.spyOn(EmployeeManager, 'compareEmployees').mockReturnValue(0);

        const allLeaves = {
            'Jan Kowalski': [
                // 2026: 5 workdays vacation -> 21 carried over to 2027
                { id: 'v26', type: 'vacation', startDate: '2026-07-06', endDate: '2026-07-10' },
                // 2027: 2 days art. 188 + 3 days sick child + 1 day family member = 6 care days
                { id: 'c1', type: 'child_care_art_188', startDate: '2027-02-01', endDate: '2027-02-02' },
                { id: 'c2', type: 'sick_child_care', startDate: '2027-03-01', endDate: '2027-03-03' },
                { id: 'c3', type: 'family_member_care', startDate: '2027-04-05', endDate: '2027-04-05' },
            ],
        };

        const container = document.createElement('div');
        document.body.appendChild(container);
        LeavesSummary.render(container, allLeaves, 2027);

        const table = container.querySelector('table.combined-summary-table');
        expect(table).not.toBeNull();
        expect(table.querySelector('.summary-group-vacation')?.textContent).toContain('Urlop wypoczynkowy (2027)');
        expect(table.querySelector('.summary-group-care')?.textContent).toContain('Opieka (2027)');

        const row = table.querySelector('tbody tr[data-employee-id="emp1"]');
        expect(row).not.toBeNull();

        const carriedOverCell = row.querySelector('.editable-carried-over');
        expect(carriedOverCell.textContent).toBe('21');
        expect(carriedOverCell.classList.contains('is-auto-calculated')).toBe(true);
        expect(row.querySelector('.total-leave')?.textContent).toBe('47');

        const careCells = Array.from(row.querySelectorAll('.care-cell')).map((el) => el.textContent);
        expect(careCells).toEqual(['2 / 2 dni', '3 / 60 dni', '1 / 14 dni']);
        expect(row.querySelector('.care-total-cell')?.textContent).toBe('6 dni');
    });
});
