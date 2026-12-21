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

    test('falls back to legacy carriedOverLeave when previous year has no data and no per-year records exist', () => {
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

    test('does NOT cascade/stack unused days across 2+ years when intermediate year has no explicit carryover', () => {
        const employee = {
            displayName: 'Jan Kowalski',
            leaveEntitlement: 26,
            carriedOverLeave: 5, // legacy field should NOT leak into 2025 -> 2026 -> 2027 chain
        };
        const allLeaves = {
            'Jan Kowalski': [
                // 2025: 5 workdays (2025-07-07..2025-07-11) -> would leave 21 unused if cascaded
                { id: 'v25', type: 'vacation', startDate: '2025-07-07', endDate: '2025-07-11' },
                // 2026: 20 workdays (4 full work weeks in July 2026: 6-10, 13-17, 20-24, 27-31) -> leaves 6 from 2026
                { id: 'v26', type: 'vacation', startDate: '2026-07-06', endDate: '2026-07-31' },
            ],
        };

        // 2027 must ONLY count unused days from 2026 (26 - 20 = 6), NOT stack 2025 (21) + 2026 (6) + legacy (5)!
        const info2027 = resolveEmployeeLeaveInfo(employee, allLeaves, 2027);
        expect(info2027).toEqual({
            entitlement: 26,
            carriedOver: 6,
            isAutoCarriedOver: true,
            autoSourceYear: 2026,
        });
    });

    test('does NOT add +26 phantom days from an empty previous year just because another employee has entries', () => {
        const employee = {
            displayName: 'Agata Szarek',
            leaveEntitlement: 26,
            carriedOverLeaveByYear: { 2026: 2 },
            carriedOverLeave: 9, // legacy field must be ignored when carriedOverLeaveByYear exists
        };
        const allLeaves = {
            'Agata Szarek': [
                { id: 'a26', type: 'vacation', startDate: '2026-07-06', endDate: '2026-07-10' },
            ],
            // Another employee already planned a leave in 2027, Agata has not yet
            'Inny Pracownik': [
                { id: 'o27', type: 'vacation', startDate: '2027-07-05', endDate: '2027-07-09' },
            ],
        };

        // Viewing 2028 for Agata (who has no 2027 leaves and no carriedOverLeaveByYear[2027]) should NOT add +26 or legacy 9
        const info2028 = resolveEmployeeLeaveInfo(employee, allLeaves, 2028);
        expect(info2028).toEqual({
            entitlement: 26,
            carriedOver: 0,
            isAutoCarriedOver: false,
            autoSourceYear: null,
        });
    });

    test('includes legacy carriedOverLeave from baseline previous year so carryover matches previous year Remaining 1:1', () => {
        // Production scenario: employee has legacy carriedOverLeave: 8 (no carriedOverLeaveByYear[2026], no 2025 leaves)
        // and used 19 vacation workdays in 2026 -> 2026 Remaining = 26 + 8 - 19 = 15 -> 2027 carriedOver must be 15
        const employee = {
            displayName: 'Justyna Książek',
            leaveEntitlement: 26,
            carriedOverLeave: 8,
        };
        const allLeaves = {
            'Justyna Książek': [
                // 2026-07-06..2026-07-30 = 19 workdays (Mon Jul 6 .. Thu Jul 30)
                { id: 'j26', type: 'vacation', startDate: '2026-07-06', endDate: '2026-07-30' },
            ],
        };

        const info2026 = resolveEmployeeLeaveInfo(employee, allLeaves, 2026);
        expect(info2026.carriedOver).toBe(8);

        const info2027 = resolveEmployeeLeaveInfo(employee, allLeaves, 2027);
        expect(info2027).toEqual({
            entitlement: 26,
            carriedOver: 15,
            isAutoCarriedOver: true,
            autoSourceYear: 2026,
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
