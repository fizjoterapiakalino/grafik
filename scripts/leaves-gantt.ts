// scripts/leaves-gantt.ts - Gantt View for Leaves Module
import type { Employee, LeaveEntry, LeavesMap } from './types';
import {
    countWorkdays,
    getHolidayName,
    hasSaturdayHolidayInMonth,
    hasSaturdayHolidayInRange,
    mergeAdjacentLeaves,
    months,
} from './common';
import { resolveEmployeeLeaveInfo } from './leaves-summary';
import { escapeHTML, toUTCDate, toDateString, formatLocalIsoDate } from './utils';

/**
 * Calculate planned vacation days for an employee in a given year
 * Only counts vacation type leaves and excludes weekends/holidays
 */
export const calculatePlannedVacationDays = (leaves: LeaveEntry[], year: number): number => {
    let plannedDays = 0;

    leaves.forEach((leave) => {
        // Only count vacation type
        if (leave.type !== 'vacation' && leave.type !== undefined) return;
        if (!leave.startDate || !leave.endDate) return;

        const start = toUTCDate(leave.startDate);
        const end = toUTCDate(leave.endDate);

        const yearStart = new Date(Date.UTC(year, 0, 1));
        const yearEnd = new Date(Date.UTC(year, 11, 31));

        const effectiveStart = start < yearStart ? yearStart : start;
        const effectiveEnd = end > yearEnd ? yearEnd : end;

        if (effectiveStart > effectiveEnd) return;

        plannedDays += countWorkdays(
            effectiveStart.toISOString().slice(0, 10),
            effectiveEnd.toISOString().slice(0, 10)
        );
    });

    return plannedDays;
};

/**
 * Calculate working days between two dates (excluding weekends/holidays)
 */
export const calculateWorkingDays = countWorkdays;

/**
 * Get employee leave limit info by name
 */
export const getEmployeeLeaveLimitByName = (
    employeeName: string,
    employees: Record<string, Employee>,
    year: number
): { totalLimit: number; employeeId: string | null } => {
    // Find employee ID by name
    for (const [id, emp] of Object.entries(employees)) {
        const name = emp.displayName || emp.name || id;
        if (name === employeeName) {
            const leaveInfo = resolveEmployeeLeaveInfo(emp, currentLeaves, year);
            const totalLimit = (leaveInfo.entitlement || 0) + (leaveInfo.carriedOver || 0);
            return { totalLimit, employeeId: id };
        }
    }
    return { totalLimit: 0, employeeId: null };
};

/**
 * Leave type configuration for colors and labels
 */
const LEAVE_TYPES: Record<string, { label: string; color: string }> = {
    vacation: { label: 'Wypoczynkowy', color: '#3498db' },
    child_care_art_188: { label: 'Opieka nad zdrowym dzieckiem', color: '#f39c12' },
    sick_child_care: { label: 'Opieka nad chorym dzieckiem', color: '#e74c3c' },
    family_member_care: { label: 'Opieka nad chorym członkiem rodziny', color: '#9b59b6' },
    schedule_pickup: { label: 'Wybicie za święto', color: '#1abc9c' },
};

const MONTH_NAMES = months;

/**
 * Get ISO week number
 */
const getWeekNumber = (d: Date): number => {
    d = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
    return weekNo;
};

/**
 * Get unique week numbers for a month
 */
const getWeeksForMonth = (year: number, month: number): number[] => {
    const weeks: Set<number> = new Set();
    const daysInMonth = getDaysInMonth(year, month);

    // We only count a week if its Monday falls in this month, 
    // or if it's the first week of the month.
    for (let day = 1; day <= daysInMonth; day++) {
        const date = new Date(Date.UTC(year, month, day));
        const dayOfWeek = date.getUTCDay(); // 0 is Sunday

        // Add week if it's the first day of month or if it's a Monday
        if (day === 1 || dayOfWeek === 1) {
            weeks.add(getWeekNumber(date));
        }
    }
    return Array.from(weeks);
};


const DAY_WIDTH = 32; // pixels per day (increased for better visibility)
const COLLAPSED_MONTH_WIDTH = 100; // base width for collapsed month (now flexes)

// Track which months are expanded (by default only current month is expanded)
let expandedMonths: Set<number> = new Set();

// Module-level state for current view data (needed for limit validation in popups)
let currentEmployees: Record<string, Employee> = {};
let currentLeaves: LeavesMap = {};
let currentYear: number = new Date().getFullYear();

/**
 * Set current view data (called from leaves.ts when rendering)
 */
export const setCurrentViewData = (
    employees: Record<string, Employee>,
    leaves: LeavesMap,
    year: number
): void => {
    currentEmployees = employees;
    currentLeaves = leaves;
    currentYear = year;
};


/**
 * Initialize expanded months:
 * - Current year: expand only current month
 * - Any other year (past or future): collapse all months by default for intuitive overview & scrolling
 */
export const initExpandedMonths = (year: number): void => {
    const now = new Date();
    const thisYear = now.getFullYear();
    if (year === thisYear) {
        expandedMonths = new Set([now.getMonth()]);
    } else {
        expandedMonths = new Set();
    }
};

/**
 * Toggle month expansion
 */
export const toggleMonthExpansion = (month: number): void => {
    if (expandedMonths.has(month)) {
        expandedMonths.delete(month);
    } else {
        expandedMonths.add(month);
    }
};

/**
 * Check if month is expanded
 */
export const isMonthExpanded = (month: number): boolean => {
    return expandedMonths.has(month);
};

/**
 * Expand all months
 */
export const expandAllMonths = (): void => {
    expandedMonths = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
};

/**
 * Collapse all months
 */
export const collapseAllMonths = (): void => {
    expandedMonths = new Set();
};

/**
 * Get number of days in a month
 */
const getDaysInMonth = (year: number, month: number): number => {
    return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
};

/**
 * Check if a date is weekend (Saturday = 6, Sunday = 0)
 */
const isWeekend = (year: number, month: number, day: number): boolean => {
    const date = new Date(Date.UTC(year, month, day));
    const dayOfWeek = date.getUTCDay();
    return dayOfWeek === 0 || dayOfWeek === 6;
};

/**
 * Get Polish public holiday name for a given date, or null if not a holiday.
 */
const getGanttHolidayName = (year: number, month: number, day: number): string | null => {
    return getHolidayName(new Date(Date.UTC(year, month, day)));
};

/**
 * Check if a date is today
 */
const isToday = (year: number, month: number, day: number): boolean => {
    const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return dateStr === formatLocalIsoDate();
};

/**
 * Get day of year (0-indexed)
 */
const getDayOfYear = (date: Date): number => {
    const year = date.getUTCFullYear();
    const start = new Date(Date.UTC(year, 0, 1));
    const current = new Date(Date.UTC(year, date.getUTCMonth(), date.getUTCDate()));
    const diff = current.getTime() - start.getTime();
    return Math.round(diff / 86400000);
};

/**
 * Parse date string to Date object
 */
const parseDate = (dateStr: string): Date => {
    return toUTCDate(dateStr);
};

/**
 * Render the Gantt timeline header (months + days)
 */
export const renderGanttHeader = (year: number): string => {
    // Build months row
    let monthsHtml = '<div class="gantt-months-row">';
    let daysHtml = '<div class="gantt-days-row">';

    for (let month = 0; month < 12; month++) {
        const daysInMonth = getDaysInMonth(year, month);
        const isExpanded = expandedMonths.has(month);

        if (isExpanded) {
            // Expanded month - show all days
            const width = daysInMonth * DAY_WIDTH;
            monthsHtml += `<div class="gantt-month-header expanded" data-month="${month}" style="width: ${width}px; min-width: ${width}px;">
                <i class="fas fa-chevron-down"></i> ${MONTH_NAMES[month]}
            </div>`;

            for (let day = 1; day <= daysInMonth; day++) {
                const weekend = isWeekend(year, month, day) ? 'weekend' : '';
                const holidayName = getGanttHolidayName(year, month, day);
                const holiday = holidayName ? 'holiday' : '';
                const today = isToday(year, month, day) ? 'today' : '';
                const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                const escapedHoliday = holidayName ? escapeHTML(holidayName) : '';
                const holidayAttrs = holidayName
                    ? ` title="${escapedHoliday}" aria-label="${escapedHoliday}" data-holiday-name="${escapedHoliday}"`
                    : '';
                daysHtml += `<div class="gantt-day-header ${weekend} ${holiday} ${today}" data-date="${dateStr}"${holidayAttrs}>${day}</div>`;
            }
        } else {
            // Collapsed month - show full month name
            monthsHtml += `<div class="gantt-month-header collapsed" data-month="${month}" style="flex: 1; min-width: ${COLLAPSED_MONTH_WIDTH}px;">
                <i class="fas fa-chevron-right"></i> ${MONTH_NAMES[month]}
            </div>`;

            // Week tiles for days row in collapsed month
            const weeks = getWeeksForMonth(year, month);
            daysHtml += `<div class="gantt-collapsed-days" data-month="${month}" style="flex: 1; min-width: ${COLLAPSED_MONTH_WIDTH}px;">
                ${weeks.map(w => `<div class="gantt-week-tile">${w}</div>`).join('')}
            </div>`;
        }
    }

    monthsHtml += '</div>';
    daysHtml += '</div>';

    return monthsHtml + daysHtml;
};

/**
 * Calculate the pixel offset for a given date, accounting for collapsed months
 */
const getDatePixelOffset = (date: Date, year: number): number => {
    let offset = 0;
    const targetMonth = date.getUTCMonth();
    const targetDay = date.getUTCDate();

    for (let month = 0; month < 12; month++) {
        if (month < targetMonth) {
            // Full month before target
            if (expandedMonths.has(month)) {
                offset += getDaysInMonth(year, month) * DAY_WIDTH;
            } else {
                offset += COLLAPSED_MONTH_WIDTH;
            }
        } else if (month === targetMonth) {
            // Target month
            if (expandedMonths.has(month)) {
                offset += (targetDay - 1) * DAY_WIDTH;
            } else {
                // For collapsed months, position at start of collapsed area
                offset += 0;
            }
            break;
        }
    }

    return offset;
};

/**
 * Calculate leave bar position and width
 */
const calculateLeaveBarPosition = (
    leave: LeaveEntry,
    year: number
): { left: number; width: number; visible: boolean; isInCollapsedMonth: boolean } => {
    const startDate = parseDate(leave.startDate);
    const endDate = parseDate(leave.endDate);

    // Check if leave is in the current year
    const yearStart = new Date(Date.UTC(year, 0, 1));
    const yearEnd = new Date(Date.UTC(year, 11, 31));

    if (endDate < yearStart || startDate > yearEnd) {
        return { left: 0, width: 0, visible: false, isInCollapsedMonth: false };
    }

    // Clamp dates to year boundaries
    const effectiveStart = startDate < yearStart ? yearStart : startDate;
    const effectiveEnd = endDate > yearEnd ? yearEnd : endDate;

    const startMonth = effectiveStart.getUTCMonth();
    const endMonth = effectiveEnd.getUTCMonth();

    // Check if entirely in a collapsed month
    const isInCollapsedMonth = startMonth === endMonth && !expandedMonths.has(startMonth);

    // Calculate position
    const left = getDatePixelOffset(effectiveStart, year);

    if (isInCollapsedMonth) {
        // For collapsed months, show a small indicator
        return { left, width: COLLAPSED_MONTH_WIDTH - 4, visible: true, isInCollapsedMonth: true };
    }

    // Calculate width for expanded view
    const endOffset = getDatePixelOffset(effectiveEnd, year);
    const endMonthExpanded = expandedMonths.has(endMonth);
    const width = endOffset - left + (endMonthExpanded ? DAY_WIDTH : 0);

    return { left, width: Math.max(width, DAY_WIDTH), visible: true, isInCollapsedMonth: false };
};

/**
 * Render leave bars for an employee
 */
const renderLeaveBars = (leaves: LeaveEntry[], year: number, employeeName: string): string => {
    if (!leaves || leaves.length === 0) return '';

    const mergedLeaves = mergeAdjacentLeaves(leaves);

    return mergedLeaves.map(leave => {
        const { left, width, visible, isInCollapsedMonth } = calculateLeaveBarPosition(leave, year);

        if (!visible) return '';

        const leaveType = leave.type || 'vacation';
        const typeConfig = LEAVE_TYPES[leaveType] || LEAVE_TYPES.vacation;

        // Calculate number of days
        const startDate = parseDate(leave.startDate);
        const endDate = parseDate(leave.endDate);
        const days = Math.round((endDate.getTime() - startDate.getTime()) / 86400000) + 1;

        // Format date range for display (DD-DD or DD.MM-DD.MM if cross-month)
        const startDay = startDate.getUTCDate().toString().padStart(2, '0');
        const endDay = endDate.getUTCDate().toString().padStart(2, '0');
        const startMonthNum = (startDate.getUTCMonth() + 1).toString().padStart(2, '0');
        const endMonthNum = (endDate.getUTCMonth() + 1).toString().padStart(2, '0');

        let text = '';
        if (!isInCollapsedMonth) {
            if (width >= 80) {
                // Full date range for wider bars
                if (startDate.getUTCMonth() === endDate.getUTCMonth()) {
                    text = `${startDay}-${endDay}`;
                } else {
                    text = `${startDay}.${startMonthNum}-${endDay}.${endMonthNum}`;
                }
            } else if (width >= 50) {
                // Just days for medium bars
                text = `${startDay}-${endDay}`;
            }
        }
        // No text for collapsed or narrow bars

        const collapsedClass = isInCollapsedMonth ? 'collapsed-bar' : '';

        return `
            <div class="gantt-leave-bar ${leaveType} ${collapsedClass}" 
                 style="left: ${left}px; width: ${width}px;"
                 data-leave-id="${leave.id}"
                 data-employee="${escapeHTML(employeeName)}"
                 data-type="${leaveType}"
                 data-start="${leave.startDate}"
                 data-end="${leave.endDate}"
                 title="${typeConfig.label}: ${leave.startDate} - ${leave.endDate} (${days} dni)">
                ${!isInCollapsedMonth ? '<div class="resize-handle left" data-side="left"></div>' : ''}
                <span class="leave-bar-text">${text}</span>
                ${!isInCollapsedMonth ? '<div class="resize-handle right" data-side="right"></div>' : ''}
            </div>
        `;
    }).join('');
};

/**
 * Render day cells for timeline row (for interaction)
 */
const renderDayCells = (year: number): string => {
    let html = '';

    for (let month = 0; month < 12; month++) {
        const isExpanded = expandedMonths.has(month);

        if (isExpanded) {
            // Expanded month - show all day cells
            const daysInMonth = getDaysInMonth(year, month);

            for (let day = 1; day <= daysInMonth; day++) {
                const weekend = isWeekend(year, month, day) ? 'weekend' : '';
                const holidayName = getGanttHolidayName(year, month, day);
                const holiday = holidayName ? 'holiday' : '';
                const today = isToday(year, month, day) ? 'today' : '';
                const monthStart = day === 1 ? 'month-start' : '';
                const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
                const escapedHoliday = holidayName ? escapeHTML(holidayName) : '';
                const holidayAttrs = holidayName
                    ? ` title="${escapedHoliday}" aria-label="${escapedHoliday}" data-holiday-name="${escapedHoliday}"`
                    : '';

                html += `<div class="gantt-day-cell ${weekend} ${holiday} ${today} ${monthStart}" 
                             data-date="${dateStr}"${holidayAttrs}>
                         </div>`;
            }
        } else {
            // Collapsed month - week tiles in the timeline row
            const weeks = getWeeksForMonth(year, month);
            html += `<div class="gantt-collapsed-cell" data-month="${month}" style="flex: 1; min-width: ${COLLAPSED_MONTH_WIDTH}px;">
                ${weeks.map((w) => `<div class="gantt-week-tile-cell" data-week="${w}"></div>`).join('')}
            </div>`;
        }
    }

    return html;
};

/**
 * Render a single timeline row (without employee cell - separate now)
 */
const renderTimelineRow = (
    employeeName: string,
    leaves: LeaveEntry[],
    year: number
): string => {
    return `
        <div class="gantt-timeline-row" data-employee="${escapeHTML(employeeName)}">
            ${renderDayCells(year)}
            ${renderLeaveBars(leaves, year, employeeName)}
        </div>
    `;
};

/**
 * Render vertical holiday name labels spanning expanded holiday columns in the timeline body.
 */
const renderHolidayColumnLabels = (year: number): string => {
    let html = '';

    for (let month = 0; month < 12; month++) {
        if (!expandedMonths.has(month)) continue;
        const daysInMonth = getDaysInMonth(year, month);

        for (let day = 1; day <= daysInMonth; day++) {
            const holidayName = getGanttHolidayName(year, month, day);
            if (!holidayName) continue;
            const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
            const escapedHoliday = escapeHTML(holidayName);
            html += `<div class="gantt-holiday-column-label" data-holiday-date="${dateStr}" aria-hidden="true"><span>${escapedHoliday}</span></div>`;
        }
    }

    return html;
};

/**
 * Render the complete Gantt view
 */
export const renderGanttView = (
    employees: Record<string, Employee>,
    leaves: LeavesMap,
    year: number
): void => {
    const headerContainer = document.getElementById('ganttTimelineHeader');
    const employeesList = document.getElementById('ganttEmployeesList');
    const timelineBody = document.getElementById('ganttTimelineBody');
    const scrollWrapper = document.getElementById('ganttScrollWrapper');

    if (!headerContainer || !employeesList || !timelineBody) {
        console.error('Gantt containers not found');
        return;
    }

    // Render header
    headerContainer.innerHTML = renderGanttHeader(year);

    // Get sorted employees
    const sortedEmployees = Object.entries(employees)
        .filter(([_, emp]) => !emp.isHidden && !emp.isScheduleOnly)
        .sort((a, b) => {
            const nameA = a[1].displayName || a[1].name || a[0];
            const nameB = b[1].displayName || b[1].name || b[0];
            return nameA.localeCompare(nameB, 'pl');
        });

    // Render employee names in fixed column
    let employeesHtml = '';
    let timelineHtml = '';

    for (const [empId, emp] of sortedEmployees) {
        const employeeName = emp.displayName || emp.name || empId;
        const employeeLeaves = leaves[employeeName] || [];

        // Calculate leave stats (including auto-calculated carryover when not overridden)
        const leaveInfo = resolveEmployeeLeaveInfo(emp, leaves, year);
        const totalLimit = (leaveInfo.entitlement || 0) + (leaveInfo.carriedOver || 0);
        const plannedDays = calculatePlannedVacationDays(employeeLeaves, year);
        const remainingDays = totalLimit - plannedDays;

        // Determine status class for styling
        let statusClass = 'status-ok';
        if (remainingDays < 0) {
            statusClass = 'status-exceeded';
        } else if (remainingDays <= 5) {
            statusClass = 'status-warning';
        }

        employeesHtml += `
            <div class="gantt-employee-cell" data-employee="${escapeHTML(employeeName)}" data-id="${empId}">
                <span class="employee-name">${escapeHTML(employeeName)}</span>
                <span class="leave-counter ${statusClass}" title="Zaplanowano ${plannedDays} z ${totalLimit} dni urlopu wypoczynkowego">
                    ${plannedDays}/${totalLimit}
                </span>
            </div>`;
        timelineHtml += renderTimelineRow(employeeName, employeeLeaves, year);
    }

    employeesList.innerHTML = employeesHtml;
    timelineBody.innerHTML = timelineHtml + renderHolidayColumnLabels(year);

    // Update leave bar and holiday column label positions after DOM is rendered
    requestAnimationFrame(() => {
        updateLeaveBarPositions(timelineBody, year);
    });

    // Setup scroll handling (vertical sync + horizontal wheel)
    if (scrollWrapper) {
        setupGanttScrollHandling(employeesList, scrollWrapper);
    }

    // Setup crosshair highlighting (row + column on hover)
    setupGanttCrosshair();
};

/**
 * Resolve horizontal bounds [left, right] for a date inside a collapsed month
 * aligned to the week tile containing that date.
 */
const getCollapsedWeekBounds = (
    timelineRow: HTMLElement,
    date: Date,
    month: number
): { left: number; right: number } | null => {
    const collapsedCell = timelineRow.querySelector(`.gantt-collapsed-cell[data-month="${month}"]`) as HTMLElement | null;
    if (!collapsedCell) return null;

    const weekTiles = Array.from(collapsedCell.querySelectorAll<HTMLElement>('.gantt-week-tile-cell'));
    if (weekTiles.length === 0) {
        return {
            left: collapsedCell.offsetLeft + 1,
            right: collapsedCell.offsetLeft + collapsedCell.offsetWidth - 1,
        };
    }

    const weekNum = getWeekNumber(date);
    let matchedTile = collapsedCell.querySelector<HTMLElement>(`.gantt-week-tile-cell[data-week="${weekNum}"]`);

    if (!matchedTile) {
        const daysInMonth = getDaysInMonth(date.getUTCFullYear(), month);
        const day = date.getUTCDate();
        const tileIndex = Math.min(weekTiles.length - 1, Math.max(0, Math.floor(((day - 1) / daysInMonth) * weekTiles.length)));
        matchedTile = weekTiles[tileIndex];
    }

    const tileLeft = collapsedCell.offsetLeft + matchedTile.offsetLeft;
    const tileWidth = matchedTile.offsetWidth || Math.max(1, collapsedCell.offsetWidth / weekTiles.length);
    return {
        left: tileLeft + 1,
        right: tileLeft + tileWidth - 1,
    };
};

const resolveBarEdgePx = (
    timelineRow: HTMLElement,
    date: Date,
    edge: 'left' | 'right'
): number | null => {
    const month = date.getUTCMonth();
    if (expandedMonths.has(month)) {
        const cell = timelineRow.querySelector(
            `.gantt-day-cell[data-date="${formatDateString(date)}"]`
        ) as HTMLElement | null;
        if (!cell) return null;
        return edge === 'left' ? cell.offsetLeft : cell.offsetLeft + cell.offsetWidth;
    }

    const bounds = getCollapsedWeekBounds(timelineRow, date, month);
    if (!bounds) return null;
    return edge === 'left' ? bounds.left : bounds.right;
};

/**
 * Update leave bar positions based on actual DOM cell positions
 * This is needed because collapsed months have dynamic widths (flex: 1)
 */
const updateLeaveBarPositions = (timelineBody: HTMLElement, year: number): void => {
    const yearStart = new Date(Date.UTC(year, 0, 1));
    const yearEnd = new Date(Date.UTC(year, 11, 31));

    timelineBody.querySelectorAll('.gantt-leave-bar').forEach((bar) => {
        const leaveBar = bar as HTMLElement;
        const { start: startDateStr, end: endDateStr, employee: employeeName } = leaveBar.dataset;
        if (!startDateStr || !endDateStr || !employeeName) return;

        const timelineRow = leaveBar.closest('.gantt-timeline-row') as HTMLElement | null;
        if (!timelineRow) return;

        const startDate = parseDate(startDateStr);
        const endDate = parseDate(endDateStr);
        const effectiveStart = startDate < yearStart ? yearStart : startDate;
        const effectiveEnd = endDate > yearEnd ? yearEnd : endDate;

        const leftPx = resolveBarEdgePx(timelineRow, effectiveStart, 'left');
        const rightPx = resolveBarEdgePx(timelineRow, effectiveEnd, 'right');

        if (leftPx !== null && rightPx !== null) {
            leaveBar.style.left = `${leftPx}px`;
            leaveBar.style.width = `${Math.max(6, rightPx - leftPx)}px`;
        } else if (leftPx !== null) {
            leaveBar.style.left = `${leftPx}px`;
        }
    });

    const firstRow = timelineBody.querySelector('.gantt-timeline-row') as HTMLElement | null;
    if (firstRow) {
        timelineBody.querySelectorAll<HTMLElement>('.gantt-holiday-column-label[data-holiday-date]').forEach((label) => {
            const holidayDate = label.dataset.holidayDate;
            if (!holidayDate) return;
            const dayCell = firstRow.querySelector(`.gantt-day-cell[data-date="${holidayDate}"]`) as HTMLElement | null;
            if (!dayCell) {
                label.style.display = 'none';
                return;
            }
            label.style.display = '';
            label.style.left = `${dayCell.offsetLeft}px`;
            label.style.width = `${dayCell.offsetWidth}px`;
        });
    }
};

/**
 * Format date to YYYY-MM-DD string
 */
const formatDateString = (date: Date): string => {
    return toDateString(date);
};

/**
 * Setup scroll handling: sync vertical scroll between employees list and timeline.
 * Wheel scroll over the timeline scrolls HORIZONTALLY by default (Gantt is a horizontal chart).
 * Vertical scroll is handled via the employee list on the left, or Ctrl+wheel.
 * Trackpad two-finger horizontal swipe works natively via deltaX.
 */
const setupGanttScrollHandling = (employeesList: HTMLElement, scrollWrapper: HTMLElement): void => {
    // Remove old listeners if re-rendering (clean slate approach via cloneNode trick on the attribute)
    if (scrollWrapper.hasAttribute('data-scroll-setup')) {
        // Already set up – skip to avoid double listeners
        return;
    }
    scrollWrapper.setAttribute('data-scroll-setup', 'true');

    // ── Vertical sync: timeline ↔ employee list ──────────────────────────────
    let isSyncingFromWrapper = false;
    let isSyncingFromList = false;

    scrollWrapper.addEventListener('scroll', () => {
        if (isSyncingFromList) return;
        isSyncingFromWrapper = true;
        employeesList.scrollTop = scrollWrapper.scrollTop;
        isSyncingFromWrapper = false;
    });

    employeesList.addEventListener('scroll', () => {
        if (isSyncingFromWrapper) return;
        isSyncingFromList = true;
        scrollWrapper.scrollTop = employeesList.scrollTop;
        isSyncingFromList = false;
    });

    // ── Horizontal wheel scroll (default behaviour in Gantt) ─────────────────
    // Regular mouse wheel → scroll LEFT/RIGHT (horizontal)
    // Ctrl + wheel       → scroll UP/DOWN (vertical, e.g. zoom-like behaviour)
    // Trackpad deltaX    → native horizontal scroll, no interception needed
    scrollWrapper.addEventListener('wheel', (e: WheelEvent) => {
        // Let native horizontal trackpad swipes pass through unmodified
        if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;

        // Ctrl+wheel: allow normal vertical scroll (browser default)
        if (e.ctrlKey) return;

        // All other cases: treat vertical wheel delta as horizontal scroll
        if (e.deltaY !== 0) {
            e.preventDefault();
            scrollWrapper.scrollLeft += e.deltaY;
        }
    }, { passive: false });
};

// Callback for re-rendering after month toggle
let onMonthToggleCallback: (() => void) | null = null;

/**
 * Set callback for when months are toggled
 */
export const setOnMonthToggle = (callback: () => void): void => {
    onMonthToggleCallback = callback;
};

// Store reference to the current month toggle handler for cleanup
let monthToggleHandler: ((e: Event) => void) | null = null;

/**
 * Setup click handlers on month headers to toggle expansion
 * Uses event delegation to avoid duplicate listeners after re-renders
 */
export const setupMonthToggle = (): void => {
    const headerContainer = document.getElementById('ganttTimelineHeader');
    if (!headerContainer) return;

    // Remove old handler if exists
    if (monthToggleHandler) {
        headerContainer.removeEventListener('click', monthToggleHandler);
    }

    // Create new handler using event delegation
    monthToggleHandler = (e: Event) => {
        const target = e.target as HTMLElement;
        const header = target.closest('.gantt-month-header') as HTMLElement;

        if (!header) return;

        e.stopPropagation();
        const monthAttr = header.dataset.month;
        if (monthAttr !== undefined) {
            const month = parseInt(monthAttr, 10);
            toggleMonthExpansion(month);

            // Re-render the Gantt view
            if (onMonthToggleCallback) {
                onMonthToggleCallback();
            }
        }
    };

    headerContainer.addEventListener('click', monthToggleHandler);
};

/**
 * Render mobile list view
 */
export const renderMobileView = (
    employees: Record<string, Employee>,
    leaves: LeavesMap,
    year: number
): string => {
    const sortedEmployees = Object.entries(employees)
        .filter(([_, emp]) => !emp.isHidden && !emp.isScheduleOnly)
        .sort((a, b) => {
            const nameA = a[1].displayName || a[1].name || a[0];
            const nameB = b[1].displayName || b[1].name || b[0];
            return nameA.localeCompare(nameB, 'pl');
        });

    let html = '<div class="gantt-mobile-view">';

    for (const [empId, emp] of sortedEmployees) {
        const employeeName = emp.displayName || emp.name || empId;
        const employeeLeaves = (leaves[employeeName] || [])
            .filter(leave => {
                const startYear = parseInt(leave.startDate.split('-')[0]);
                const endYear = parseInt(leave.endDate.split('-')[0]);
                return startYear === year || endYear === year;
            });

        const leaveCount = employeeLeaves.length;

        html += `
            <div class="gantt-mobile-employee" data-employee="${escapeHTML(employeeName)}">
                <div class="gantt-mobile-employee-header">
                    <span>${escapeHTML(employeeName)}</span>
                    <span class="badge">${leaveCount} urlopów</span>
                    <i class="fas fa-chevron-down arrow"></i>
                </div>
                <div class="gantt-mobile-leaves-list">
        `;

        if (employeeLeaves.length === 0) {
            html += '<p class="no-leaves">Brak zaplanowanych urlopów</p>';
        } else {
            for (const leave of employeeLeaves) {
                const leaveType = leave.type || 'vacation';
                const typeConfig = LEAVE_TYPES[leaveType] || LEAVE_TYPES.vacation;

                html += `
                    <div class="gantt-mobile-leave-item" data-leave-id="${leave.id}">
                        <div class="gantt-mobile-leave-color" style="background: ${typeConfig.color}"></div>
                        <div class="gantt-mobile-leave-dates">${leave.startDate} - ${leave.endDate}</div>
                        <div class="gantt-mobile-leave-type">${typeConfig.label}</div>
                    </div>
                `;
            }
        }

        html += '</div></div>';
    }

    html += '</div>';
    return html;
};

/**
 * Setup mobile accordion toggle
 */
export const setupMobileAccordion = (): void => {
    document.querySelectorAll('.gantt-mobile-employee-header').forEach(header => {
        header.addEventListener('click', () => {
            const employee = header.closest('.gantt-mobile-employee');
            if (employee) {
                employee.classList.toggle('expanded');
            }
        });
    });
};

/**
 * Scroll to today's position in the Gantt chart, centering it in the viewport.
 * Uses actual DOM cell positions to handle collapsed/expanded months correctly.
 */
export const scrollToToday = (): void => {
    const scrollWrapper = document.getElementById('ganttScrollWrapper');
    if (!scrollWrapper) return;

    // Try to find the actual today cell in the DOM (most accurate approach)
    const todayCell = scrollWrapper.querySelector('.gantt-day-cell.today') as HTMLElement | null;

    if (todayCell) {
        // Center today's cell: scrollLeft = cellLeft - (half of visible width) + (half of cell width)
        const cellLeft = todayCell.offsetLeft;
        const cellWidth = todayCell.offsetWidth;
        const visibleWidth = scrollWrapper.clientWidth;
        const centeredScroll = cellLeft - (visibleWidth / 2) + (cellWidth / 2);
        scrollWrapper.scrollLeft = Math.max(0, centeredScroll);
    } else {
        // Fallback: estimate position from day-of-year (used before DOM is fully rendered)
        const today = toUTCDate(formatLocalIsoDate());
        const dayOfYear = getDayOfYear(today);
        const visibleWidth = scrollWrapper.clientWidth;
        const estimatedLeft = dayOfYear * DAY_WIDTH;
        const centeredScroll = estimatedLeft - visibleWidth / 2;
        scrollWrapper.scrollLeft = Math.max(0, centeredScroll);
    }
};

// ============================================
// DRAG-TO-SELECT FUNCTIONALITY
// ============================================

interface DragState {
    isDragging: boolean;
    startDate: string | null;
    endDate: string | null;
    employeeName: string | null;
    startX: number;
    overlay: HTMLElement | null;
    timelineRow: HTMLElement | null;
}

let dragState: DragState = {
    isDragging: false,
    startDate: null,
    endDate: null,
    employeeName: null,
    startX: 0,
    overlay: null,
    timelineRow: null,
};

// Callback for when a new leave is created
let onLeaveCreatedCallback: ((employeeName: string, startDate: string, endDate: string, leaveType: string) => Promise<void>) | null = null;

/**
 * Set callback for leave creation
 */
export const setOnLeaveCreated = (callback: (employeeName: string, startDate: string, endDate: string, leaveType: string) => Promise<void>): void => {
    onLeaveCreatedCallback = callback;
};

/**
 * Setup drag-to-select on Gantt rows
 */
export const setupDragToSelect = (): void => {
    const timelineBody = document.getElementById('ganttTimelineBody');
    if (!timelineBody) return;

    // Remove existing listeners to avoid duplicates
    timelineBody.removeEventListener('mousedown', handleMouseDown);
    document.removeEventListener('mousemove', handleMouseMove);
    document.removeEventListener('mouseup', handleMouseUp);

    // Add new listeners
    timelineBody.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
};

/**
 * Handle mouse down on timeline
 */
const handleMouseDown = (e: MouseEvent): void => {
    const target = e.target as HTMLElement;

    // Only start drag on day cells, not on leave bars
    const dayCell = target.closest('.gantt-day-cell') as HTMLElement;
    if (!dayCell) return;

    // Check if clicking on a leave bar
    if (target.closest('.gantt-leave-bar')) return;

    const timelineRow = dayCell.closest('.gantt-timeline-row') as HTMLElement;
    if (!timelineRow) return;

    // Employee name is now stored on the timeline row itself
    const employeeName = timelineRow.dataset.employee || '';
    const startDate = dayCell.dataset.date || '';

    e.preventDefault();

    // Start dragging
    dragState = {
        isDragging: true,
        startDate: startDate,
        endDate: startDate,
        employeeName: employeeName,
        startX: e.clientX,
        overlay: null,
        timelineRow: timelineRow,
    };

    // Create selection overlay
    createSelectionOverlay(timelineRow, dayCell);
};

/**
 * Handle mouse move during drag
 */
const handleMouseMove = (e: MouseEvent): void => {
    if (!dragState.isDragging || !dragState.overlay || !dragState.timelineRow) return;

    // Use elementFromPoint to find the day cell under the mouse
    const elemUnderMouse = document.elementFromPoint(e.clientX, e.clientY);
    const dayCell = elemUnderMouse?.closest('.gantt-day-cell') as HTMLElement;

    if (dayCell && dayCell.dataset.date) {
        dragState.endDate = dayCell.dataset.date;
    }

    // Update overlay position and width
    updateSelectionOverlay();
};

/**
 * Handle mouse up - end drag and show popup
 */
const handleMouseUp = (e: MouseEvent): void => {
    if (!dragState.isDragging) return;

    const { startDate, endDate, employeeName } = dragState;

    // Reset state
    dragState.isDragging = false;

    // Validate selection
    if (!startDate || !endDate || !employeeName) {
        removeSelectionOverlay();
        return;
    }

    // Ensure dates are in correct order
    const start = new Date(startDate);
    const end = new Date(endDate);
    const finalStartDate = start <= end ? startDate : endDate;
    const finalEndDate = start <= end ? endDate : startDate;

    // Show leave type popup
    showLeaveTypePopup(employeeName, finalStartDate, finalEndDate, e.clientX, e.clientY);
};

/**
 * Create selection overlay element
 */
const createSelectionOverlay = (timelineRow: HTMLElement, startCell: HTMLElement): void => {
    // Remove any existing overlay
    removeSelectionOverlay();

    const overlay = document.createElement('div');
    overlay.className = 'gantt-selection-overlay';

    overlay.style.left = `${startCell.offsetLeft}px`;
    overlay.style.width = `${startCell.offsetWidth}px`;

    timelineRow.appendChild(overlay);
    dragState.overlay = overlay;
};

/**
 * Update selection overlay based on current drag state
 */
const updateSelectionOverlay = (): void => {
    if (!dragState.overlay || !dragState.startDate || !dragState.endDate || !dragState.timelineRow) return;

    const dayCells = dragState.timelineRow.querySelectorAll('.gantt-day-cell');
    let foundStartCell: HTMLElement | null = null;
    let foundEndCell: HTMLElement | null = null;

    dayCells.forEach((cell) => {
        const htmlCell = cell as HTMLElement;
        const cellDate = htmlCell.dataset.date;
        if (cellDate === dragState.startDate) foundStartCell = htmlCell;
        if (cellDate === dragState.endDate) foundEndCell = htmlCell;
    });

    if (!foundStartCell || !foundEndCell) return;

    const startCell = foundStartCell as HTMLElement;
    const endCell = foundEndCell as HTMLElement;

    // Get actual positions from DOM
    const startLeft = startCell.offsetLeft;
    const endLeft = endCell.offsetLeft;
    const startWidth = startCell.offsetWidth;
    const endWidth = endCell.offsetWidth;

    // Ensure correct order
    const left = Math.min(startLeft, endLeft);
    const right = Math.max(startLeft + startWidth, endLeft + endWidth);
    const width = right - left;

    dragState.overlay.style.left = `${left}px`;
    dragState.overlay.style.width = `${width}px`;
};

/**
 * Remove selection overlay
 */
const removeSelectionOverlay = (): void => {
    if (dragState.overlay) {
        dragState.overlay.remove();
        dragState.overlay = null;
    }
};

export interface LeaveTypePopupOptions {
    employeeName: string;
    x: number;
    y: number;
    year?: number;
    monthIndex?: number;
    startDate?: string;
    endDate?: string;
    dateSubtitle?: string;
    leaves?: LeaveEntry[];
    employees?: Record<string, Employee>;
    onSelectType?: (leaveType: string) => void | Promise<void>;
    onClose?: () => void;
}

/**
 * Position a fixed popup cleanly within the visible viewport,
 * flipping above the anchor if it would clip at the bottom.
 */
const positionPopupInViewport = (popup: HTMLElement, anchorX: number, anchorY: number): void => {
    const margin = 12;
    const rect = popup.getBoundingClientRect();
    const width = rect.width || 280;
    const height = rect.height || 320;

    const maxLeft = Math.max(margin, window.innerWidth - width - margin);
    const left = Math.max(margin, Math.min(anchorX, maxLeft));

    let top = anchorY;
    if (anchorY + height + margin > window.innerHeight) {
        const flippedTop = anchorY - height - 8;
        top = flippedTop >= margin
            ? flippedTop
            : Math.max(margin, window.innerHeight - height - margin);
    }
    top = Math.max(margin, top);

    popup.style.left = `${Math.round(left)}px`;
    popup.style.top = `${Math.round(top)}px`;
};

let activePopupMousedownHandler: ((e: MouseEvent) => void) | null = null;

/**
 * Remove all open Gantt popups and their global document listeners.
 */
export const destroyGanttPopups = (): void => {
    if (activePopupMousedownHandler) {
        document.removeEventListener('mousedown', activePopupMousedownHandler);
        activePopupMousedownHandler = null;
    }
    document.querySelectorAll('.gantt-leave-popup').forEach((popup) => popup.remove());
};

/**
 * Show leave type selection popup.
 * Supports both Gantt drag-select range and Monthly single-cell view.
 */
export function showLeaveTypePopup(
    employeeOrOptions: string | LeaveTypePopupOptions,
    startDate?: string,
    endDate?: string,
    x?: number,
    y?: number
): void {
    // Remove any existing popup and listeners
    destroyGanttPopups();

    const options: LeaveTypePopupOptions = typeof employeeOrOptions === 'string'
        ? {
            employeeName: employeeOrOptions,
            startDate,
            endDate,
            x: x ?? 0,
            y: y ?? 0,
            onClose: removeSelectionOverlay,
        }
        : employeeOrOptions;

    const { employeeName, startDate: selStart, endDate: selEnd, x: posX, y: posY } = options;
    const year = options.year || currentYear;
    const employees = options.employees || currentEmployees;
    const employeeLeaves = options.leaves || currentLeaves[employeeName] || [];

    const { totalLimit } = getEmployeeLeaveLimitByName(employeeName, employees, year);
    const plannedDays = calculatePlannedVacationDays(employeeLeaves, year);
    const remainingDays = totalLimit - plannedDays;

    let workingDaysInSelection = 0;
    let totalDays = 0;
    let wouldExceedLimit = false;

    if (selStart && selEnd) {
        workingDaysInSelection = countWorkdays(selStart, selEnd);
        const start = toUTCDate(selStart);
        const end = toUTCDate(selEnd);
        totalDays = Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
        wouldExceedLimit = workingDaysInSelection > remainingDays;
    }

    const formatDate = (dateStr: string): string => {
        const [y, m, d] = dateStr.split('-');
        return `${d}.${m}.${y}`;
    };

    const dateSubtitle = options.dateSubtitle || (
        selStart && selEnd
            ? `${formatDate(selStart)} - ${formatDate(selEnd)} (${totalDays} dni, ${workingDaysInSelection} roboczych)`
            : ''
    );

    let allowHolidayPickup = true;
    if (selStart && selEnd) {
        allowHolidayPickup = hasSaturdayHolidayInRange(selStart, selEnd);
    } else if (typeof options.monthIndex === 'number') {
        allowHolidayPickup = hasSaturdayHolidayInMonth(year, options.monthIndex);
    }

    const generateTypeButtons = (): string => {
        return Object.entries(LEAVE_TYPES)
            .filter(([type]) => type !== 'schedule_pickup' || allowHolidayPickup)
            .map(([type, config]) => {
                const isVacation = type === 'vacation';
                const isDisabled = isVacation && wouldExceedLimit;
                const disabledClass = isDisabled ? 'disabled' : '';
                const disabledAttr = isDisabled ? 'disabled' : '';
                const disabledStyle = isDisabled ? 'opacity: 0.5; cursor: not-allowed;' : '';

                return `
                    <button class="gantt-popup-type-btn ${disabledClass}" 
                            data-type="${type}" 
                            style="background: ${config.color}; ${disabledStyle}"
                            ${disabledAttr}>
                        ${config.label}
                    </button>
                `;
            })
            .join('');
    };

    const popup = document.createElement('div');
    popup.className = 'gantt-leave-popup';
    popup.innerHTML = `
        <div class="gantt-popup-header">
            <strong>${escapeHTML(employeeName)}</strong>
            <button class="gantt-popup-close" aria-label="Zamknij">&times;</button>
        </div>
        ${dateSubtitle ? `<div class="gantt-popup-dates">${dateSubtitle}</div>` : ''}
        <div class="gantt-popup-limit-info ${wouldExceedLimit ? 'exceeded' : ''}">
            <span class="limit-label">Limit urlopu wypoczynkowego:</span>
            <span class="limit-value">${plannedDays}/${totalLimit} dni</span>
            <span class="limit-remaining">(pozostało: ${remainingDays})</span>
        </div>
        ${wouldExceedLimit ? `
            <div class="gantt-popup-warning">
                <i class="fas fa-exclamation-triangle"></i>
                Nie można dodać ${workingDaysInSelection} dni urlopu wypoczynkowego - pozostało tylko ${remainingDays} dni.
            </div>
        ` : ''}
        <div class="gantt-popup-types">
            ${generateTypeButtons()}
        </div>
    `;

    popup.style.position = 'fixed';
    popup.style.zIndex = '1000';

    document.body.appendChild(popup);
    positionPopupInViewport(popup, posX, posY);

    const closePopup = (): void => {
        destroyGanttPopups();
        if (options.onClose) options.onClose();
    };

    popup.querySelector('.gantt-popup-close')?.addEventListener('click', closePopup);

    popup.querySelectorAll('.gantt-popup-type-btn:not(.disabled)').forEach(btn => {
        btn.addEventListener('click', async () => {
            const leaveType = (btn as HTMLElement).dataset.type || 'vacation';
            destroyGanttPopups();
            if (options.onClose) options.onClose();

            if (options.onSelectType) {
                await options.onSelectType(leaveType);
            } else if (selStart && selEnd && onLeaveCreatedCallback) {
                await onLeaveCreatedCallback(employeeName, selStart, selEnd, leaveType);
            }
        });
    });

    activePopupMousedownHandler = (e: MouseEvent): void => {
        if (!popup.contains(e.target as Node)) {
            closePopup();
        }
    };

    setTimeout(() => {
        if (activePopupMousedownHandler) {
            document.addEventListener('mousedown', activePopupMousedownHandler);
        }
    }, 100);
}

/**
 * Cleanup drag event listeners
 */
export const cleanupDragListeners = (): void => {
    const ganttBody = document.getElementById('ganttBody');
    if (ganttBody) {
        ganttBody.removeEventListener('mousedown', handleMouseDown);
    }
    document.removeEventListener('mousemove', handleMouseMove);
    document.removeEventListener('mouseup', handleMouseUp);
    removeSelectionOverlay();
};

// ============================================
// LEAVE BAR EDITING (RESIZE + CLICK TO EDIT)
// ============================================

interface ResizeState {
    isResizing: boolean;
    leaveId: string | null;
    employeeName: string | null;
    side: 'left' | 'right' | null;
    originalStart: string | null;
    originalEnd: string | null;
    currentStart: string | null;
    currentEnd: string | null;
    leaveBar: HTMLElement | null;
    timelineRow: HTMLElement | null;
}

let resizeState: ResizeState = {
    isResizing: false,
    leaveId: null,
    employeeName: null,
    side: null,
    originalStart: null,
    originalEnd: null,
    currentStart: null,
    currentEnd: null,
    leaveBar: null,
    timelineRow: null,
};

// Callbacks for leave operations
let onLeaveUpdatedCallback: ((employeeName: string, leaveId: string, startDate: string, endDate: string) => Promise<void>) | null = null;
let onLeaveDeletedCallback: ((employeeName: string, leaveId: string) => Promise<void>) | null = null;
let onLeaveTypeChangedCallback: ((employeeName: string, leaveId: string, newType: string) => Promise<void>) | null = null;

/**
 * Set callbacks for leave editing operations
 */
export const setOnLeaveUpdated = (callback: (employeeName: string, leaveId: string, startDate: string, endDate: string) => Promise<void>): void => {
    onLeaveUpdatedCallback = callback;
};

export const setOnLeaveDeleted = (callback: (employeeName: string, leaveId: string) => Promise<void>): void => {
    onLeaveDeletedCallback = callback;
};

export const setOnLeaveTypeChanged = (callback: (employeeName: string, leaveId: string, newType: string) => Promise<void>): void => {
    onLeaveTypeChangedCallback = callback;
};

/**
 * Setup leave bar click and resize handlers
 */
export const setupLeaveBarInteractions = (): void => {
    const timelineBody = document.getElementById('ganttTimelineBody');
    if (!timelineBody) return;

    // Remove existing listeners to avoid duplicates (important after re-renders)
    timelineBody.removeEventListener('click', handleLeaveBarClick);
    timelineBody.removeEventListener('mousedown', handleResizeStart);
    document.removeEventListener('mousemove', handleResizeMove);
    document.removeEventListener('mouseup', handleResizeEnd);

    // Handle clicks on leave bars for editing
    timelineBody.addEventListener('click', handleLeaveBarClick);

    // Handle resize start
    timelineBody.addEventListener('mousedown', handleResizeStart);
};

/**
 * Cleanup leave bar interactions
 */
export const cleanupLeaveBarInteractions = (): void => {
    const timelineBody = document.getElementById('ganttTimelineBody');
    if (timelineBody) {
        timelineBody.removeEventListener('click', handleLeaveBarClick);
        timelineBody.removeEventListener('mousedown', handleResizeStart);
    }
    document.removeEventListener('mousemove', handleResizeMove);
    document.removeEventListener('mouseup', handleResizeEnd);
};

/**
 * Handle click on leave bar to show edit popup
 */
const handleLeaveBarClick = (e: MouseEvent): void => {
    const target = e.target as HTMLElement;
    const leaveBar = target.closest('.gantt-leave-bar') as HTMLElement;

    // Don't show popup if clicking on resize handle
    if (target.closest('.resize-handle')) return;

    if (!leaveBar) return;

    e.stopPropagation();

    const leaveId = leaveBar.dataset.leaveId || '';
    const employeeName = leaveBar.dataset.employee || '';
    const startDate = leaveBar.dataset.start || '';
    const endDate = leaveBar.dataset.end || '';
    const leaveType = leaveBar.dataset.type || 'vacation';

    showEditPopup(employeeName, leaveId, startDate, endDate, leaveType, e.clientX, e.clientY);
};

/**
 * Handle resize start (mousedown on resize handle)
 */
const handleResizeStart = (e: MouseEvent): void => {
    const target = e.target as HTMLElement;
    const handle = target.closest('.resize-handle') as HTMLElement;

    if (!handle) return;

    const leaveBar = handle.closest('.gantt-leave-bar') as HTMLElement;
    const timelineRow = leaveBar?.closest('.gantt-timeline-row') as HTMLElement;

    if (!leaveBar || !timelineRow) return;

    e.preventDefault();
    e.stopPropagation();

    const startDate = leaveBar.dataset.start || null;
    const endDate = leaveBar.dataset.end || null;

    resizeState = {
        isResizing: true,
        leaveId: leaveBar.dataset.leaveId || null,
        employeeName: leaveBar.dataset.employee || null,
        side: handle.dataset.side as 'left' | 'right',
        originalStart: startDate,
        originalEnd: endDate,
        currentStart: startDate,
        currentEnd: endDate,
        leaveBar: leaveBar,
        timelineRow: timelineRow,
    };

    // Add temporary listeners for resize
    document.addEventListener('mousemove', handleResizeMove);
    document.addEventListener('mouseup', handleResizeEnd);

    // Visual feedback
    leaveBar.style.opacity = '0.7';
};

/**
 * Handle resize move
 */
const handleResizeMove = (e: MouseEvent): void => {
    if (!resizeState.isResizing || !resizeState.leaveBar || !resizeState.timelineRow) return;

    // Get timeline row bounds
    const timelineRect = resizeState.timelineRow.getBoundingClientRect();
    const relativeX = e.clientX - timelineRect.left;

    // Calculate which day cell index we're over based on X position
    const dayCells = resizeState.timelineRow.querySelectorAll('.gantt-day-cell');
    if (dayCells.length === 0) return;

    // Find the cell at the current X position
    let targetCell: HTMLElement | null = null;
    for (let i = 0; i < dayCells.length; i++) {
        const cell = dayCells[i] as HTMLElement;
        const cellLeft = cell.offsetLeft;
        const cellRight = cellLeft + cell.offsetWidth;

        if (relativeX >= cellLeft && relativeX < cellRight) {
            targetCell = cell;
            break;
        }
    }

    // If we're outside the cells, clamp to first or last cell
    if (!targetCell) {
        if (relativeX < 0) {
            targetCell = dayCells[0] as HTMLElement;
        } else {
            targetCell = dayCells[dayCells.length - 1] as HTMLElement;
        }
    }

    if (!targetCell || !targetCell.dataset.date) return;

    const targetDate = targetCell.dataset.date;

    // Update the leave bar visually based on which side is being resized
    if (resizeState.side === 'left') {
        // Don't allow start date to go past current end date
        if (resizeState.currentEnd && targetDate > resizeState.currentEnd) return;
        resizeState.leaveBar.dataset.start = targetDate;
        resizeState.currentStart = targetDate;
    } else if (resizeState.side === 'right') {
        // Don't allow end date to go before current start date
        if (resizeState.currentStart && targetDate < resizeState.currentStart) return;
        resizeState.leaveBar.dataset.end = targetDate;
        resizeState.currentEnd = targetDate;
    }

    // Update visual position
    updateLeaveBarVisual(resizeState.leaveBar);
};

/**
 * Handle resize end
 */
const handleResizeEnd = async (): Promise<void> => {
    if (!resizeState.isResizing) return;

    document.removeEventListener('mousemove', handleResizeMove);
    document.removeEventListener('mouseup', handleResizeEnd);

    const { leaveId, employeeName, leaveBar } = resizeState;

    if (leaveBar) {
        leaveBar.style.opacity = '1';

        const newStart = leaveBar.dataset.start || '';
        const newEnd = leaveBar.dataset.end || '';

        // Save if dates changed
        if (onLeaveUpdatedCallback && leaveId && employeeName &&
            (newStart !== resizeState.originalStart || newEnd !== resizeState.originalEnd)) {
            await onLeaveUpdatedCallback(employeeName, leaveId, newStart, newEnd);
        }
    }

    // Reset state
    resizeState = {
        isResizing: false,
        leaveId: null,
        employeeName: null,
        side: null,
        originalStart: null,
        originalEnd: null,
        currentStart: null,
        currentEnd: null,
        leaveBar: null,
        timelineRow: null,
    };
};

/**
 * Update leave bar visual position/width
 */
const updateLeaveBarVisual = (leaveBar: HTMLElement): void => {
    const startDateStr = leaveBar.dataset.start;
    const endDateStr = leaveBar.dataset.end;

    if (!startDateStr || !endDateStr) return;

    const timelineRow = leaveBar.closest('.gantt-timeline-row');
    if (!timelineRow) return;

    const dayCells = timelineRow.querySelectorAll('.gantt-day-cell');
    let startCell: HTMLElement | null = null;
    let endCell: HTMLElement | null = null;

    dayCells.forEach((cell) => {
        const htmlCell = cell as HTMLElement;
        const cellDate = htmlCell.dataset.date;
        if (cellDate === startDateStr) startCell = htmlCell;
        if (cellDate === endDateStr) endCell = htmlCell;
    });

    if (!startCell || !endCell) return;

    // Need explicit cast after null check due to TypeScript narrowing issues with forEach
    const startCellEl = startCell as HTMLElement;
    const endCellEl = endCell as HTMLElement;

    // Use actual DOM positions
    const left = startCellEl.offsetLeft;
    const right = endCellEl.offsetLeft + endCellEl.offsetWidth;
    const width = right - left;

    leaveBar.style.left = `${left}px`;
    leaveBar.style.width = `${width}px`;

    // Update text - calculate days from dates
    const start = parseDate(startDateStr);
    const end = parseDate(endDateStr);
    const days = Math.ceil((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1;

    const textSpan = leaveBar.querySelector('.leave-bar-text');
    if (textSpan) {
        textSpan.textContent = width >= 40 ? `${days}d` : '';
    }
};

/**
 * Show edit popup for a leave
 */
const showEditPopup = (
    employeeName: string,
    leaveId: string,
    startDate: string,
    endDate: string,
    currentType: string,
    x: number,
    y: number
): void => {
    // Remove any existing popup and listeners
    destroyGanttPopups();

    // Calculate days
    const start = toUTCDate(startDate);
    const end = toUTCDate(endDate);
    const days = Math.round((end.getTime() - start.getTime()) / 86400000) + 1;

    // Format dates
    const formatDate = (dateStr: string): string => {
        const [year, month, day] = dateStr.split('-');
        return `${day}.${month}.${year}`;
    };

    const currentTypeConfig = LEAVE_TYPES[currentType] || LEAVE_TYPES.vacation;

    const allowHolidayPickup = currentType === 'schedule_pickup' || hasSaturdayHolidayInRange(startDate, endDate);

    // Create popup
    const popup = document.createElement('div');
    popup.className = 'gantt-leave-popup gantt-edit-popup';
    popup.innerHTML = `
        <div class="gantt-popup-header">
            <strong>${escapeHTML(employeeName)}</strong>
            <button class="gantt-popup-close" aria-label="Zamknij">&times;</button>
        </div>
        <div class="gantt-popup-dates">
            ${formatDate(startDate)} - ${formatDate(endDate)} (${days} dni)
        </div>
        <div class="gantt-popup-current-type">
            <span class="type-indicator" style="background: ${currentTypeConfig.color}"></span>
            ${currentTypeConfig.label}
        </div>
        <div class="gantt-popup-actions">
            <button class="gantt-popup-action-btn change-type-btn">
                <i class="fas fa-exchange-alt"></i> Zmień typ
            </button>
            <button class="gantt-popup-action-btn delete-btn danger">
                <i class="fas fa-trash"></i> Usuń urlop
            </button>
        </div>
        <div class="gantt-popup-type-selector" style="display: none;">
            <p>Wybierz nowy typ:</p>
            ${Object.entries(LEAVE_TYPES)
                .filter(([type]) => type !== 'schedule_pickup' || allowHolidayPickup)
                .map(([type, config]) => `
                    <button class="gantt-popup-type-btn ${type === currentType ? 'current' : ''}" 
                            data-type="${type}" 
                            style="background: ${config.color}">
                        ${config.label}
                    </button>
                `).join('')}
        </div>
    `;

    // Position popup safely within viewport
    popup.style.position = 'fixed';
    popup.style.zIndex = '1000';

    document.body.appendChild(popup);
    positionPopupInViewport(popup, x, y);

    // Event listeners
    popup.querySelector('.gantt-popup-close')?.addEventListener('click', () => destroyGanttPopups());

    // Change type button
    popup.querySelector('.change-type-btn')?.addEventListener('click', () => {
        const typeSelector = popup.querySelector('.gantt-popup-type-selector') as HTMLElement;
        typeSelector.style.display = typeSelector.style.display === 'none' ? 'block' : 'none';
        positionPopupInViewport(popup, x, y);
    });

    // Type selection
    popup.querySelectorAll('.gantt-popup-type-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
            const newType = (btn as HTMLElement).dataset.type || 'vacation';
            destroyGanttPopups();
            if (newType !== currentType && onLeaveTypeChangedCallback) {
                await onLeaveTypeChangedCallback(employeeName, leaveId, newType);
            }
        });
    });

    // Delete button - show inline confirmation
    const deleteBtn = popup.querySelector('.delete-btn');
    if (deleteBtn) {
        deleteBtn.addEventListener('click', (e) => {
            e.stopPropagation();

            // Show inline confirmation
            const actionsDiv = popup.querySelector('.gantt-popup-actions');
            if (actionsDiv) {
                actionsDiv.innerHTML = `
                    <p style="margin: 0 0 10px; color: var(--color-danger); font-weight: 500;">
                        Czy na pewno usunąć ten urlop?
                    </p>
                    <div style="display: flex; gap: 8px;">
                        <button class="gantt-popup-action-btn confirm-delete-btn danger" style="flex: 1;">
                            <i class="fas fa-check"></i> Tak, usuń
                        </button>
                        <button class="gantt-popup-action-btn cancel-delete-btn" style="flex: 1;">
                            <i class="fas fa-times"></i> Anuluj
                        </button>
                    </div>
                `;

                // Confirm delete
                actionsDiv.querySelector('.confirm-delete-btn')?.addEventListener('click', async () => {
                    destroyGanttPopups();
                    if (onLeaveDeletedCallback) {
                        await onLeaveDeletedCallback(employeeName, leaveId);
                    }
                });

                // Cancel delete
                actionsDiv.querySelector('.cancel-delete-btn')?.addEventListener('click', () => {
                    destroyGanttPopups();
                });
            }
        });
    }

    // Close on outside click
    activePopupMousedownHandler = (e: MouseEvent): void => {
        if (!popup.contains(e.target as Node)) {
            destroyGanttPopups();
        }
    };

    setTimeout(() => {
        if (activePopupMousedownHandler) {
            document.addEventListener('mousedown', activePopupMousedownHandler);
        }
    }, 100);
};

// ============================================
// CROSSHAIR HIGHLIGHTING
// ============================================

let lastCrosshairDate: string | null = null;
let crosshairColOverlay: HTMLElement | null = null;
let crosshairHdrEl: HTMLElement | null = null;
let crosshairEmpEl: HTMLElement | null = null;
let crosshairTimelineRowEl: HTMLElement | null = null;
let lastCrosshairEmp: string | null = null;
let empCellLookup: Map<string, HTMLElement> = new Map();
let dayHeaderLookup: Map<string, HTMLElement> = new Map();

/**
 * Setup crosshair highlighting on the Gantt chart.
 * Tracks row and column highlights independently with O(1) Map lookups
 * so vertical and horizontal cursor movement stays completely instant.
 */
const setupGanttCrosshair = (): void => {
    const timelineBody = document.getElementById('ganttTimelineBody');
    const employeesList = document.getElementById('ganttEmployeesList');
    const headerContainer = document.getElementById('ganttTimelineHeader');

    if (!timelineBody || !employeesList || !headerContainer) return;

    // Reset state & rebuild O(1) lookup maps on re-render (DOM was replaced)
    lastCrosshairDate = null;
    lastCrosshairEmp = null;
    crosshairHdrEl = null;
    crosshairEmpEl = null;
    crosshairTimelineRowEl = null;

    empCellLookup = new Map();
    employeesList.querySelectorAll<HTMLElement>('.gantt-employee-cell[data-employee]').forEach((el) => {
        if (el.dataset.employee) {
            empCellLookup.set(el.dataset.employee, el);
        }
    });

    dayHeaderLookup = new Map();
    headerContainer.querySelectorAll<HTMLElement>('.gantt-day-header[data-date]').forEach((el) => {
        if (el.dataset.date) {
            dayHeaderLookup.set(el.dataset.date, el);
        }
    });

    // Create or reuse the column overlay element (survives re-renders via recreation)
    crosshairColOverlay = timelineBody.querySelector('.gantt-crosshair-col-overlay') as HTMLElement | null;
    if (!crosshairColOverlay) {
        crosshairColOverlay = document.createElement('div');
        crosshairColOverlay.className = 'gantt-crosshair-col-overlay';
        timelineBody.appendChild(crosshairColOverlay);
    }
    crosshairColOverlay.style.display = 'none';

    // Only bind event listeners once – they survive innerHTML changes via delegation
    if (timelineBody.hasAttribute('data-crosshair-setup')) return;
    timelineBody.setAttribute('data-crosshair-setup', 'true');

    const clearColumnHighlight = (): void => {
        if (crosshairColOverlay) crosshairColOverlay.style.display = 'none';
        if (crosshairHdrEl) {
            crosshairHdrEl.classList.remove('gantt-crosshair-col');
            crosshairHdrEl = null;
        }
        lastCrosshairDate = null;
    };

    const clearRowHighlight = (): void => {
        if (crosshairEmpEl) {
            crosshairEmpEl.classList.remove('gantt-crosshair-row');
            crosshairEmpEl = null;
        }
        if (crosshairTimelineRowEl) {
            crosshairTimelineRowEl.classList.remove('gantt-crosshair-row');
            crosshairTimelineRowEl = null;
        }
        lastCrosshairEmp = null;
    };

    const clearHighlights = (): void => {
        clearColumnHighlight();
        clearRowHighlight();
    };

    const updateRowHighlight = (timelineRow: HTMLElement | null): void => {
        const empName = timelineRow?.dataset.employee || null;
        if (empName === lastCrosshairEmp) return;

        clearRowHighlight();
        if (!empName || !timelineRow) return;

        lastCrosshairEmp = empName;
        timelineRow.classList.add('gantt-crosshair-row');
        crosshairTimelineRowEl = timelineRow;
        const empCell = empCellLookup.get(empName) || null;
        if (empCell) {
            empCell.classList.add('gantt-crosshair-row');
            crosshairEmpEl = empCell;
        }
    };

    const updateColumnHighlight = (dayCell: HTMLElement | null): void => {
        const date = dayCell?.dataset.date || null;
        if (date === lastCrosshairDate) return;

        clearColumnHighlight();
        if (!date || !dayCell) return;

        lastCrosshairDate = date;
        if (crosshairColOverlay) {
            crosshairColOverlay.style.left = `${dayCell.offsetLeft}px`;
            crosshairColOverlay.style.width = `${dayCell.offsetWidth}px`;
            crosshairColOverlay.style.display = '';
        }
        const hdr = dayHeaderLookup.get(date) || null;
        if (hdr) {
            hdr.classList.add('gantt-crosshair-col');
            crosshairHdrEl = hdr;
        }
    };

    timelineBody.addEventListener('mouseover', (e: MouseEvent) => {
        const target = e.target as HTMLElement;
        updateRowHighlight(target.closest('.gantt-timeline-row') as HTMLElement | null);
        updateColumnHighlight(target.closest('.gantt-day-cell') as HTMLElement | null);
    });

    timelineBody.addEventListener('mouseleave', clearHighlights);
};
