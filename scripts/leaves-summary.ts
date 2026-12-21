// scripts/leaves-summary.ts
import { EmployeeManager } from './employee-manager.js';
import { AppConfig, countWorkdays } from './common.js';
import { escapeHTML, toUTCDate, toDateString, formatLocalIsoDate } from './utils.js';
import type { Employee, LeaveEntry } from './types';

export interface ResolvedEmployeeLeaveInfo {
    entitlement: number;
    carriedOver: number;
    isAutoCarriedOver: boolean;
    autoSourceYear: number | null;
}

/**
 * Interfejs publicznego API LeavesSummary
 */
export interface LeavesSummaryAPI {
    render(
        container: HTMLElement,
        allLeavesData: Record<string, LeaveEntry[]>,
        year?: number
    ): void;
}

const MAX_CARRYOVER_LOOKBACK_YEARS = 5;

const getSortedEmployees = () =>
    Object.entries(EmployeeManager.getAll())
        .filter(([, emp]) => !emp.isHidden && !emp.isScheduleOnly)
        .sort(([, empA], [, empB]) => EmployeeManager.compareEmployees(empA, empB));

interface ClampedLeaveDays {
    days: number;
    start: Date;
    end: Date;
    leaveStart: Date;
    leaveEnd: Date;
}

const getClampedLeaveDays = (
    leave: LeaveEntry,
    yearStart: Date,
    yearEnd: Date
): ClampedLeaveDays | null => {
    if (!leave.startDate || !leave.endDate) return null;
    const leaveStart = toUTCDate(leave.startDate);
    const leaveEnd = toUTCDate(leave.endDate);
    const start = leaveStart < yearStart ? yearStart : leaveStart;
    const end = leaveEnd > yearEnd ? yearEnd : leaveEnd;

    if (start > end) return null;

    const days = countWorkdays(
        toDateString(start),
        toDateString(end)
    );
    return { days, start, end, leaveStart, leaveEnd };
};

const getRemainingDaysColor = (days: number): string => {
    if (days > 10) return '#d4edda';
    if (days > 2) return '#fff3cd';
    if (days > 0) return '#ffeeba';
    return '#f8d7da';
};

const isVacationLeave = (leave: LeaveEntry): boolean => !leave.type || leave.type === 'vacation';

const countVacationWorkdaysInYear = (leaves: LeaveEntry[], year: number): number => {
    const yearStart = new Date(Date.UTC(year, 0, 1));
    const yearEnd = new Date(Date.UTC(year, 11, 31));
    let total = 0;

    for (const leave of leaves) {
        if (!isVacationLeave(leave)) continue;
        const clamped = getClampedLeaveDays(leave, yearStart, yearEnd);
        if (clamped) {
            total += clamped.days;
        }
    }

    return total;
};

const hasAnyLeaveInYear = (
    allLeavesData: Record<string, LeaveEntry[]>,
    year: number
): boolean => {
    const yearStart = new Date(Date.UTC(year, 0, 1));
    const yearEnd = new Date(Date.UTC(year, 11, 31));

    for (const entries of Object.values(allLeavesData)) {
        if (!Array.isArray(entries)) continue;
        for (const leave of entries) {
            if (!leave?.startDate || !leave?.endDate) continue;
            const start = toUTCDate(leave.startDate);
            const end = toUTCDate(leave.endDate);
            if (start <= yearEnd && end >= yearStart) {
                return true;
            }
        }
    }

    return false;
};

const hasPreviousYearBaseline = (
    employee: Employee,
    allLeavesData: Record<string, LeaveEntry[]>,
    prevYear: number
): boolean => {
    if (employee.carriedOverLeaveByYear?.[prevYear] !== undefined) {
        return true;
    }
    return hasAnyLeaveInYear(allLeavesData, prevYear);
};

/**
 * Wylicza wymiar oraz efektywny urlop zaległy dla pracownika w podanym roku.
 * - Jeśli użytkownik zapisał ręczną korektę w `carriedOverLeaveByYear[year]`, zwraca ją bez zmian.
 * - W przeciwnym razie, jeśli dla poprzedniego roku istnieją dane (urlopy w systemie lub zapisany
 *   zaległy urlop pracownika), automatycznie wylicza niewykorzystany urlop z `year - 1`
 *   (ograniczony od dołu do 0).
 * - W braku danych z poprzedniego roku stosuje fallback do legacy `employee.carriedOverLeave || 0`.
 */
export const resolveEmployeeLeaveInfo = (
    employee: Employee | null | undefined,
    allLeavesData: Record<string, LeaveEntry[]>,
    year: number,
    depth: number = 0
): ResolvedEmployeeLeaveInfo => {
    if (!employee) {
        return { entitlement: 0, carriedOver: 0, isAutoCarriedOver: false, autoSourceYear: null };
    }

    const entitlement = employee.leaveEntitlement || 0;
    const explicitForYear = employee.carriedOverLeaveByYear?.[year];
    if (explicitForYear !== undefined) {
        return {
            entitlement,
            carriedOver: explicitForYear,
            isAutoCarriedOver: false,
            autoSourceYear: null,
        };
    }

    const prevYear = year - 1;
    if (depth < MAX_CARRYOVER_LOOKBACK_YEARS && hasPreviousYearBaseline(employee, allLeavesData, prevYear)) {
        const prevInfo = resolveEmployeeLeaveInfo(employee, allLeavesData, prevYear, depth + 1);
        const employeeKey = employee.displayName || employee.name || '';
        const employeeLeaves = allLeavesData[employeeKey] || [];
        const prevYearVacationDays = countVacationWorkdaysInYear(employeeLeaves, prevYear);
        const autoCarriedOver = Math.max(0, prevInfo.entitlement + prevInfo.carriedOver - prevYearVacationDays);
        return {
            entitlement,
            carriedOver: autoCarriedOver,
            isAutoCarriedOver: true,
            autoSourceYear: prevYear,
        };
    }

    return {
        entitlement,
        carriedOver: employee.carriedOverLeave || 0,
        isAutoCarriedOver: false,
        autoSourceYear: null,
    };
};

interface EmployeeYearStats {
    usedDays: number;
    scheduledDays: number;
    usedArt188Days: number;
    usedSickChildDays: number;
    usedFamilyMemberDays: number;
}

const computeEmployeeYearStats = (
    employeeLeaves: LeaveEntry[],
    yearStart: Date,
    yearEnd: Date,
    summaryDate: Date
): EmployeeYearStats => {
    const stats: EmployeeYearStats = {
        usedDays: 0,
        scheduledDays: 0,
        usedArt188Days: 0,
        usedSickChildDays: 0,
        usedFamilyMemberDays: 0,
    };

    for (const leave of employeeLeaves) {
        const clamped = getClampedLeaveDays(leave, yearStart, yearEnd);
        if (!clamped) continue;

        if (isVacationLeave(leave)) {
            accumulateVacationSplit(stats, clamped, summaryDate);
            continue;
        }

        if (leave.type === 'child_care_art_188') {
            stats.usedArt188Days += clamped.days;
        } else if (leave.type === 'sick_child_care') {
            stats.usedSickChildDays += clamped.days;
        } else if (leave.type === 'family_member_care') {
            stats.usedFamilyMemberDays += clamped.days;
        }
    }

    return stats;
};

const accumulateVacationSplit = (
    stats: EmployeeYearStats,
    clamped: ClampedLeaveDays,
    summaryDate: Date
): void => {
    if (clamped.start > summaryDate) {
        stats.scheduledDays += clamped.days;
        return;
    }

    if (clamped.end <= summaryDate) {
        stats.usedDays += clamped.days;
        return;
    }

    stats.usedDays += countWorkdays(toDateString(clamped.start), toDateString(summaryDate));
    const nextDayUtc = new Date(summaryDate.getTime() + 86400000);
    if (nextDayUtc <= clamped.end) {
        stats.scheduledDays += countWorkdays(toDateString(nextDayUtc), toDateString(clamped.end));
    }
};

const buildCareProgressStyle = (used: number, limit: number): string => {
    const percentage = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
    return `background: linear-gradient(to right, #e0f7fa ${percentage}%, transparent ${percentage}%); color: #1e293b;`;
};

const buildCarriedOverTitle = (leaveInfo: ResolvedEmployeeLeaveInfo): string => {
    if (leaveInfo.isAutoCarriedOver && leaveInfo.autoSourceYear !== null) {
        return `Wyliczono automatycznie jako niewykorzystany urlop z ${leaveInfo.autoSourceYear} r. Kliknij, aby skorygować.`;
    }
    return 'Kliknij, aby edytować urlop zaległy';
};

const buildSummaryRowHtml = (
    employeeId: string,
    leaveInfo: ResolvedEmployeeLeaveInfo,
    stats: EmployeeYearStats
): string => {
    const total = leaveInfo.entitlement + leaveInfo.carriedOver;
    const remaining = total - stats.usedDays - stats.scheduledDays;
    const totalCareUsed = stats.usedArt188Days + stats.usedSickChildDays + stats.usedFamilyMemberDays;

    const art188Limit = AppConfig.leaves.careLimits.child_care_art_188;
    const sickChildLimit = AppConfig.leaves.careLimits.sick_child_care;
    const familyMemberLimit = AppConfig.leaves.careLimits.family_member_care;

    const autoClass = leaveInfo.isAutoCarriedOver ? ' is-auto-calculated' : '';
    const carriedOverTitle = buildCarriedOverTitle(leaveInfo);

    return `
        <td class="summary-employee-cell">${escapeHTML(EmployeeManager.getFullNameById(employeeId))}</td>
        <td data-label="Należny">${leaveInfo.entitlement}</td>
        <td class="editable-carried-over${autoClass}" data-label="Zaległy" contenteditable="true"
            title="${escapeHTML(carriedOverTitle)}">${leaveInfo.carriedOver}</td>
        <td class="total-leave" data-label="Łącznie"><strong>${total}</strong></td>
        <td class="used-leave" data-label="Wykorzystano">${stats.usedDays}</td>
        <td class="scheduled-leave" data-label="Zaplanowano">${stats.scheduledDays}</td>
        <td class="remaining-leave summary-section-end" data-label="Pozostało" style="background-color: ${getRemainingDaysColor(remaining)};"><strong>${remaining}</strong></td>
        <td class="care-cell" data-label="Opieka Art. 188" style="${buildCareProgressStyle(stats.usedArt188Days, art188Limit)}">${stats.usedArt188Days} / ${art188Limit} dni</td>
        <td class="care-cell" data-label="Dziecko chore" style="${buildCareProgressStyle(stats.usedSickChildDays, sickChildLimit)}">${stats.usedSickChildDays} / ${sickChildLimit} dni</td>
        <td class="care-cell" data-label="Członek rodziny" style="${buildCareProgressStyle(stats.usedFamilyMemberDays, familyMemberLimit)}">${stats.usedFamilyMemberDays} / ${familyMemberLimit} dni</td>
        <td class="care-total-cell" data-label="Suma opieki"><strong>${totalCareUsed} dni</strong></td>
    `;
};

const attachCarriedOverListeners = (
    tableBody: HTMLTableSectionElement,
    allLeavesData: Record<string, LeaveEntry[]>
): void => {
    tableBody.addEventListener('blur', (event) => {
        const target = event.target as HTMLElement;
        if (!target.classList.contains('editable-carried-over')) return;

        void (async (): Promise<void> => {
            const row = target.closest('tr') as HTMLTableRowElement | null;
            const employeeId = row?.dataset.employeeId;
            if (!row || !employeeId) return;

            const yearForEdit = Number.parseInt(tableBody.dataset.year || '0', 10);
            const newValue = Number.parseInt((target.textContent || '').trim(), 10);

            if (Number.isNaN(newValue) || newValue < 0) {
                window.showToast('Proszę podać poprawną liczbę dni.', 3000);
                const oldInfo = resolveEmployeeLeaveInfo(
                    EmployeeManager.getById(employeeId),
                    allLeavesData,
                    yearForEdit
                );
                target.textContent = String(oldInfo.carriedOver);
                return;
            }

            await EmployeeManager.updateCarriedOverLeave(employeeId, yearForEdit, newValue);

            const leaveInfo = EmployeeManager.getLeaveInfoById(employeeId, yearForEdit);
            const newTotal = leaveInfo.entitlement + newValue;
            const used = Number.parseInt(row.querySelector('.used-leave')?.textContent || '0', 10);
            const scheduled = Number.parseInt(row.querySelector('.scheduled-leave')?.textContent || '0', 10);
            const newRemaining = newTotal - used - scheduled;

            target.textContent = String(newValue);
            target.classList.remove('is-auto-calculated');
            target.title = 'Kliknij, aby edytować urlop zaległy';

            const totalCell = row.querySelector('.total-leave');
            if (totalCell) totalCell.innerHTML = `<strong>${newTotal}</strong>`;

            const remainingCell = row.querySelector('.remaining-leave') as HTMLElement | null;
            if (remainingCell) {
                remainingCell.innerHTML = `<strong>${newRemaining}</strong>`;
                remainingCell.style.backgroundColor = getRemainingDaysColor(newRemaining);
            }

            window.showToast(`Zaktualizowano urlop zaległy na rok ${yearForEdit}.`, 2000);
        })();
    }, true);

    tableBody.addEventListener('keydown', (event) => {
        const target = event.target as HTMLElement;
        if (target.classList.contains('editable-carried-over') && (event as KeyboardEvent).key === 'Enter') {
            event.preventDefault();
            target.blur();
        }
    });
};

/**
 * Moduł połączonego podsumowania rocznego (urlop wypoczynkowy + opieka)
 */
export const LeavesSummary: LeavesSummaryAPI = {
    render(
        container: HTMLElement,
        allLeavesData: Record<string, LeaveEntry[]>,
        year?: number
    ): void {
        const currentYear = year || new Date().getUTCFullYear();
        const todayIso = formatLocalIsoDate();
        const summaryDate = toUTCDate(todayIso);
        const yearStart = new Date(Date.UTC(currentYear, 0, 1));
        const yearEnd = new Date(Date.UTC(currentYear, 11, 31));

        container.innerHTML = '';

        const tableWrapper = document.createElement('div');
        tableWrapper.className = 'summary-table-wrapper';

        const table = document.createElement('table');
        table.className = 'summary-table combined-summary-table';
        table.innerHTML = `
            <thead>
                <tr class="summary-group-row">
                    <th rowspan="2" scope="col">Pracownik</th>
                    <th colspan="6" scope="colgroup" class="summary-group-vacation">Urlop wypoczynkowy (${currentYear})</th>
                    <th colspan="4" scope="colgroup" class="summary-group-care">Opieka (${currentYear})</th>
                </tr>
                <tr class="summary-sub-row">
                    <th scope="col">Należny</th>
                    <th scope="col" title="Domyślnie wyliczany jako niewykorzystany urlop z poprzedniego roku — kliknij wartość, aby skorygować">Zaległy</th>
                    <th scope="col">Łącznie</th>
                    <th scope="col">Wykorzystano</th>
                    <th scope="col">Zaplanowano</th>
                    <th scope="col" class="summary-section-end">Pozostało</th>
                    <th scope="col" title="Opieka nad dzieckiem zdrowym do 14 r.ż. (Art. 188 KP)">Art. 188</th>
                    <th scope="col" title="Opieka nad chorym dzieckiem">Dziecko chore</th>
                    <th scope="col" title="Opieka nad innym członkiem rodziny">Rodzina</th>
                    <th scope="col">Suma opieki</th>
                </tr>
            </thead>
        `;

        const tbody = document.createElement('tbody');
        tbody.dataset.year = String(currentYear);

        const sortedEmployees = getSortedEmployees();
        sortedEmployees.forEach(([employeeId, employee]) => {
            const employeeDisplayName = employee.displayName || employee.name;
            if (!employeeDisplayName) return;

            const employeeLeaves = allLeavesData[employeeDisplayName] || [];
            const leaveInfo = resolveEmployeeLeaveInfo(employee, allLeavesData, currentYear);
            const stats = computeEmployeeYearStats(employeeLeaves, yearStart, yearEnd, summaryDate);

            const row = tbody.insertRow();
            row.dataset.employeeId = employeeId;
            row.dataset.employee = employeeDisplayName;
            row.innerHTML = buildSummaryRowHtml(employeeId, leaveInfo, stats);
        });

        attachCarriedOverListeners(tbody, allLeavesData);

        table.appendChild(tbody);
        tableWrapper.appendChild(table);
        container.appendChild(tableWrapper);
    },
};
