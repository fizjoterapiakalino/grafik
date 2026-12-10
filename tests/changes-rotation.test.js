/**
 * @jest-environment jsdom
 */

jest.mock('../scripts/firebase-config.js', () => ({
    db: {
        collection: jest.fn(() => ({
            doc: jest.fn(() => ({
                get: jest.fn(),
                set: jest.fn(),
            })),
        })),
        runTransaction: jest.fn(),
    },
}));

import {
    generateTwoWeekPeriods,
    assignTeamToStationsFair,
    createFairnessState,
    recordRowInFairnessState,
    computeTargetPeriodsForGeneration,
    isCrossYearRow,
    isRotationRowReadOnly,
    resolveMorningTeamForPeriodIndex,
    suggestSubstituteEmployee,
} from '../scripts/changes-rotation.js';
import { findRotationPeriodForDate } from '../scripts/rotation-periods.js';

describe('generateTwoWeekPeriods (ISO continuous 14-day rotation grid)', () => {
    const ONE_DAY_MS = 24 * 60 * 60 * 1000;

    test('produces contiguous 14-day periods across 2024 -> 2025 -> 2026 -> 2027 with zero overlap or gap', () => {
        const years = [2024, 2025, 2026, 2027];
        const allPeriods = years.flatMap((year) => generateTwoWeekPeriods(year));

        expect(allPeriods.length).toBeGreaterThanOrEqual(104);

        for (let i = 0; i < allPeriods.length; i++) {
            const startMs = Date.parse(`${allPeriods[i].start}T00:00:00Z`);
            const endMs = Date.parse(`${allPeriods[i].end}T00:00:00Z`);

            // Each period starts on Monday (1) and ends 11 days later on Friday (5) of week 2
            expect(new Date(startMs).getUTCDay()).toBe(1);
            expect(new Date(endMs).getUTCDay()).toBe(5);
            expect((endMs - startMs) / ONE_DAY_MS).toBe(11);

            if (i > 0) {
                const prevStartMs = Date.parse(`${allPeriods[i - 1].start}T00:00:00Z`);
                expect((startMs - prevStartMs) / ONE_DAY_MS).toBe(14);
            }
        }
    });

    test('assigns year-boundary period 2024-12-30..2025-01-10 exclusively to 2025', () => {
        const periods2024 = generateTwoWeekPeriods(2024);
        const periods2025 = generateTwoWeekPeriods(2025);

        expect(periods2024[periods2024.length - 1]).toEqual({
            start: '2024-12-16',
            end: '2024-12-27',
        });
        expect(periods2025[0]).toEqual({
            start: '2024-12-30',
            end: '2025-01-10',
        });
    });
});

describe('findRotationPeriodForDate', () => {
    test('encloses a Saturday between week 1 and week 2 of a 14-day block in its period', () => {
        const period = findRotationPeriodForDate('2026-10-24');
        expect(period.start <= '2026-10-24').toBe(true);
        const startMs = Date.parse(`${period.start}T00:00:00Z`);
        const targetMs = Date.parse('2026-10-24T00:00:00Z');
        const diffDays = (targetMs - startMs) / (24 * 60 * 60 * 1000);
        expect(diffDays).toBeGreaterThanOrEqual(0);
        expect(diffDays).toBeLessThanOrEqual(13);
        expect(period.start).toBe('2026-10-19');
        expect(period.end).toBe('2026-10-30');
    });

    test('encloses Monday start and Sunday end within the enclosing period', () => {
        const mondayPeriod = findRotationPeriodForDate('2026-10-19');
        const sundayPeriod = findRotationPeriodForDate('2026-11-01');
        expect(mondayPeriod).toEqual({ start: '2026-10-19', end: '2026-10-30' });
        expect(sundayPeriod).toEqual({ start: '2026-10-19', end: '2026-10-30' });
    });
});

describe('cross-year period locking', () => {
    const todayUtc = new Date('2026-12-20T00:00:00Z');

    test('locks cross-year rows belonging to previous year even when in the future', () => {
        const crossYearRow = {
            period: { start: '2026-12-28', end: '2027-01-08' },
            sourceYear: 2026,
            readOnly: false,
        };
        expect(isCrossYearRow(crossYearRow, 2027)).toBe(true);
        expect(isRotationRowReadOnly(crossYearRow, 2027, todayUtc)).toBe(true);
    });

    test('keeps current-year future rows editable', () => {
        const currentYearRow = {
            period: { start: '2027-01-11', end: '2027-01-22' },
            sourceYear: 2027,
            readOnly: false,
        };
        expect(isCrossYearRow(currentYearRow, 2027)).toBe(false);
        expect(isRotationRowReadOnly(currentYearRow, 2027, todayUtc)).toBe(false);
    });
});

describe('computeTargetPeriodsForGeneration', () => {
    const periods2027 = generateTwoWeekPeriods(2027);
    const todayUtc = new Date('2026-12-20T00:00:00Z');

    test('missing mode fills all missing future periods even when a late-year period is already published', () => {
        const latePeriod = periods2027[periods2027.length - 2];
        const crossYearRow = {
            period: { start: '2026-12-28', end: '2027-01-08' },
            morningTeam: 'first',
            afternoonTeam: 'second',
            cells: { 1: ['e1'] },
            source: 'published',
            sourceYear: 2026,
        };
        const lateRow = {
            period: latePeriod,
            morningTeam: 'second',
            afternoonTeam: 'first',
            cells: { 1: ['e2'] },
            source: 'published',
            sourceYear: 2027,
        };
        const publishedByStart = new Map([
            [crossYearRow.period.start, crossYearRow],
            [lateRow.period.start, lateRow],
        ]);

        const { preservedRows, periodsToGenerate } = computeTargetPeriodsForGeneration({
            horizonPeriods: periods2027,
            publishedByStart,
            mode: 'missing',
            todayUtc,
            targetYear: 2027,
        });

        // Should generate all 25 missing periods of 2027 (26 total minus 1 already published)
        expect(periodsToGenerate.length).toBe(periods2027.length - 1);
        expect(periodsToGenerate.some((p) => p.start === periods2027[0].start)).toBe(true);
        expect(periodsToGenerate.some((p) => p.start === latePeriod.start)).toBe(false);
        // Cross-year row is preserved as readOnly
        const preservedCrossYear = preservedRows.find((r) => r.sourceYear === 2026);
        expect(preservedCrossYear?.readOnly).toBe(true);
    });

    test('regenerate mode preserves cross-year and past rows while regenerating future target-year periods', () => {
        const futurePublished = periods2027[0];
        const crossYearRow = {
            period: { start: '2026-12-28', end: '2027-01-08' },
            morningTeam: 'first',
            afternoonTeam: 'second',
            cells: { 1: ['e1'] },
            source: 'published',
            sourceYear: 2026,
        };
        const futureRow = {
            period: futurePublished,
            morningTeam: 'second',
            afternoonTeam: 'first',
            cells: { 1: ['e2'] },
            source: 'published',
            sourceYear: 2027,
        };
        const publishedByStart = new Map([
            [crossYearRow.period.start, crossYearRow],
            [futureRow.period.start, futureRow],
        ]);

        const { preservedRows, periodsToGenerate } = computeTargetPeriodsForGeneration({
            horizonPeriods: periods2027,
            publishedByStart,
            mode: 'regenerate',
            todayUtc,
            targetYear: 2027,
        });

        expect(preservedRows.map((r) => r.period.start)).toEqual(['2026-12-28']);
        expect(preservedRows[0].readOnly).toBe(true);
        expect(periodsToGenerate.length).toBe(periods2027.length);
    });

    test('resolveMorningTeamForPeriodIndex alternates consistently backwards and forwards from anchor', () => {
        expect(resolveMorningTeamForPeriodIndex(0, 2, 'first')).toBe('first');
        expect(resolveMorningTeamForPeriodIndex(1, 2, 'first')).toBe('second');
        expect(resolveMorningTeamForPeriodIndex(2, 2, 'first')).toBe('first');
        expect(resolveMorningTeamForPeriodIndex(3, 2, 'first')).toBe('second');
    });
});

describe('assignTeamToStationsFair (leave-aware & fair rotation)', () => {
    const morningStations = [1, 2, 3, 4]; // hydro, massage, physio, gym
    const team = ['emp1', 'emp2', 'emp3', 'emp4', 'emp5'];

    test('deprioritizes employees on leave from primary single-person stations and puts them on gym (SALA)', () => {
        const onLeaveIds = new Set(['emp1', 'emp2']);
        const cells = assignTeamToStationsFair({
            teamIds: team,
            stationIds: morningStations,
            periodKey: '2027-01-11',
            fixedAssignments: {},
            shift: 'morning',
            isOnLeave: (id) => onLeaveIds.has(id),
        });

        const primaryAssigned = [...cells[1], ...cells[2], ...cells[3]];
        expect(primaryAssigned).toHaveLength(3);
        expect(primaryAssigned).not.toContain('emp1');
        expect(primaryAssigned).not.toContain('emp2');
        expect(cells[4]).toEqual(expect.arrayContaining(['emp1', 'emp2']));
    });

    test('rotates primary stations fairly across consecutive periods without back-to-back repeats', () => {
        const fairness = createFairnessState();
        const history = [];

        for (let i = 0; i < 6; i++) {
            const cells = assignTeamToStationsFair({
                teamIds: team,
                stationIds: morningStations,
                periodKey: `period-${i}`,
                fixedAssignments: {},
                shift: 'morning',
                fairnessState: fairness,
            });
            history.push(cells);
            recordRowInFairnessState(fairness, cells);
        }

        // No employee should repeat the exact same primary station in two consecutive periods
        for (let i = 1; i < history.length; i++) {
            for (const stationId of [1, 2, 3]) {
                expect(history[i][stationId][0]).not.toBe(history[i - 1][stationId][0]);
            }
        }

        // Primary station assignments across 6 periods (18 total slots / 5 employees = 3 or 4 each)
        const primaryTotals = team.map((id) => (
            (fairness.counts[id]?.hydro || 0)
            + (fairness.counts[id]?.massage || 0)
            + (fairness.counts[id]?.physio || 0)
        ));
        expect(Math.max(...primaryTotals) - Math.min(...primaryTotals)).toBeLessThanOrEqual(1);
    });
});

describe('suggestSubstituteEmployee', () => {
    test('prefers available same-shift gym (SALA) teammate not already substituting', () => {
        const row = {
            cells: {
                1: ['empHydro'],
                2: ['empMassage'],
                3: ['empPhysio'],
                4: ['empGymLeave', 'empGymBusy', 'empGymFree'],
                5: ['empAft1'],
                6: ['empAft2'],
                7: ['empAftGym'],
            },
            substitutes: {
                empMassage: 'empGymBusy',
            },
        };

        const suggested = suggestSubstituteEmployee({
            row,
            absentEmployeeId: 'empHydro',
            stationId: 1,
            allVisibleIds: ['empHydro', 'empMassage', 'empPhysio', 'empGymLeave', 'empGymBusy', 'empGymFree', 'empAft1', 'empAft2', 'empAftGym', 'empUnassigned'],
            isOnLeave: (id) => id === 'empHydro' || id === 'empGymLeave',
        });

        expect(suggested).toBe('empGymFree');
    });

    test('falls back to unassigned available employee when no same-shift gym teammate is available', () => {
        const row = {
            cells: {
                1: ['empHydro'],
                4: ['empGymLeave'],
            },
            substitutes: {},
        };

        const suggested = suggestSubstituteEmployee({
            row,
            absentEmployeeId: 'empHydro',
            stationId: 1,
            allVisibleIds: ['empHydro', 'empGymLeave', 'empFreeExtra'],
            isOnLeave: (id) => id === 'empHydro' || id === 'empGymLeave',
        });

        expect(suggested).toBe('empFreeExtra');
    });
});

