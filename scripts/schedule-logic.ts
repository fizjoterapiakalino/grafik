// scripts/schedule-logic.ts
import { AppConfig, capitalizeFirstLetter, isHoliday } from './common.js';

/**
 * Dane leczenia dla części komórki
 */
interface TreatmentData {
    startDate?: string;
    extensionDays?: number;
    endDate?: string;
    gender?: string;
    absenceDates?: string[];
}

/**
 * Dane komórki harmonogramu
 */
interface CellData {
    content?: string;
    content1?: string;
    content2?: string;
    isSplit?: boolean;
    isBreak?: boolean;
    isMassage?: boolean;
    isPnf?: boolean;
    isEveryOtherDay?: boolean;
    isSharedPatient?: boolean;
    isHydrotherapy?: boolean;
    isMassage1?: boolean;
    isMassage2?: boolean;
    isPnf1?: boolean;
    isPnf2?: boolean;
    isEveryOtherDay1?: boolean;
    isSharedPatient1?: boolean;
    isHydrotherapy1?: boolean;
    isEveryOtherDay2?: boolean;
    isSharedPatient2?: boolean;
    isHydrotherapy2?: boolean;
    treatmentStartDate?: string;
    treatmentExtensionDays?: number;
    treatmentEndDate?: string;
    treatmentData1?: TreatmentData;
    treatmentData2?: TreatmentData;
    absenceDates?: string[];
    absenceDates1?: string[];
    absenceDates2?: string[];
}

/**
 * Dane części podzielonej komórki
 */
interface PartData {
    text: string;
    classes: string[];
    isMassage: boolean;
    isPnf: boolean;
    isEveryOtherDay: boolean;
    isSharedPatient: boolean;
    isHydrotherapy: boolean;
    treatmentEndDate?: string | null;
    daysRemaining?: number | null;
    isAbsentToday?: boolean;
    absenceDates?: string[];
}

/**
 * Wynik wyświetlania komórki
 */
interface CellDisplayData {
    text: string;
    classes: string[];
    styles: Record<string, string>;
    isSplit: boolean;
    parts: PartData[];
    isBreak: boolean;
    treatmentEndDate?: string | null;
    daysRemaining?: number | null;
    isAbsentToday?: boolean;
    absenceDates?: string[];
}

/**
 * Mapa komórek harmonogramu
 */
type ScheduleCells = Record<string, Record<string, CellData>>;

type ShiftType = 'first' | 'second' | null | undefined;

interface WorkloadData {
    filled: number;
    total: number;
    percentage: number;
}

export interface UpcomingLeaveEmployee {
    firstName?: string;
    lastName?: string;
    displayName?: string;
    name?: string;
    color?: string;
    isHidden?: boolean;
    isScheduleOnly?: boolean;
}

export interface UpcomingLeaveEntryInput {
    id?: string;
    type?: string;
    startDate?: string;
    endDate?: string;
}

export interface UpcomingLeaveItem {
    employeeId: string;
    surname: string;
    fullName: string;
    startDate: string;
    endDate: string;
    periodLabel: string;
    fullPeriodLabel: string;
    isOngoing: boolean;
    type?: string;
    color?: string;
}

/**
 * Interfejs publicznego API ScheduleLogic
 */
interface ScheduleLogicAPI {
    getCellDisplayData(cellData: CellData | null | undefined): CellDisplayData;
    calculatePatientCount(scheduleCells: ScheduleCells | null | undefined): number;
    calculateEmployeeWorkload(scheduleCells: ScheduleCells | null | undefined, employeeIndex: string, shiftType?: ShiftType): WorkloadData;
    calculateEndDate(startDate: string | undefined, extensionDays?: number): string;
    formatLeavePeriod(startDate: string, endDate: string, referenceYear?: number): string;
    getUpcomingLeaves(
        employees: Record<string, UpcomingLeaveEmployee> | null | undefined,
        leavesData: Record<string, UpcomingLeaveEntryInput[]> | null | undefined,
        todayStr?: string,
        maxDaysAhead?: number
    ): UpcomingLeaveItem[];
}

/**
 * Moduł logiki harmonogramu
 */
export const ScheduleLogic: ScheduleLogicAPI = (() => {
    const getCellDisplayData = (cellData: CellData | null | undefined): CellDisplayData => {
        const result: CellDisplayData = {
            text: '',
            classes: [],
            styles: {},
            isSplit: false,
            parts: [],
            isBreak: false,
        };

        if (!cellData) return result;

        const now = new Date();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;

        // Handle Break
        if (cellData.isBreak) {
            result.text = AppConfig.schedule.breakText;
            result.classes.push('break-cell');
            result.isBreak = true;
            return result;
        }

        // Handle Split Cell
        if (cellData.isSplit) {
            result.isSplit = true;
            result.styles.backgroundColor = AppConfig.schedule.contentCellColor;
            result.classes.push('split-cell');

            const createPartData = (
                content: string | undefined,
                isMassage: boolean | undefined,
                isPnf: boolean | undefined,
                isEveryOtherDay: boolean | undefined,
                isSharedPatient: boolean | undefined,
                isHydrotherapy: boolean | undefined
            ): PartData => {
                const part: PartData = {
                    text: capitalizeFirstLetter(content || ''),
                    classes: [],
                    isMassage: !!isMassage,
                    isPnf: !!isPnf,
                    isEveryOtherDay: !!isEveryOtherDay,
                    isSharedPatient: !!isSharedPatient,
                    isHydrotherapy: !!isHydrotherapy,
                };

                if (isMassage) part.classes.push('massage-text');
                if (isPnf) part.classes.push('pnf-text');
                if (isEveryOtherDay) part.classes.push('every-other-day-text');
                if (isSharedPatient && part.text.trim() !== '') part.classes.push('shared-patient-cell');
                if (isHydrotherapy) {
                    part.classes.push('hydrotherapy-text');
                    part.classes.push('hydrotherapy-cell-bg'); // Helper class for partial split bg if needed
                }

                return part;
            };

            result.parts.push(
                createPartData(
                    cellData.content1,
                    cellData.isMassage1,
                    cellData.isPnf1,
                    cellData.isEveryOtherDay1,
                    cellData.isSharedPatient1,
                    cellData.isHydrotherapy1
                )
            );

            result.parts.push(
                createPartData(
                    cellData.content2,
                    cellData.isMassage2,
                    cellData.isPnf2,
                    cellData.isEveryOtherDay2,
                    cellData.isSharedPatient2,
                    cellData.isHydrotherapy2
                )
            );

            // Part 1
            let endDate1: string | null = cellData.treatmentData1?.endDate
                ? cellData.treatmentData1.endDate.toString().trim()
                : null;
            if (!endDate1 && cellData.treatmentData1?.startDate && cellData.content1) {
                endDate1 = calculateEndDate(cellData.treatmentData1.startDate, cellData.treatmentData1.extensionDays || 0);
            }
            if (endDate1 && result.parts[0].text.trim() !== '') {
                result.parts[0].treatmentEndDate = endDate1;
                const endDateObj = new Date(endDate1 + 'T00:00:00');
                const diffTime = endDateObj.getTime() - today.getTime();
                result.parts[0].daysRemaining = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                if (endDate1 <= todayStr) {
                    result.parts[0].classes.push('treatment-end-marker');
                }
            }

            const absenceDates1 = cellData.treatmentData1?.absenceDates || cellData.absenceDates1;
            if (absenceDates1) {
                result.parts[0].absenceDates = absenceDates1;
            }
            if (absenceDates1 && Array.isArray(absenceDates1) && absenceDates1.includes(todayStr) && result.parts[0].text.trim() !== '') {
                result.parts[0].classes.push('patient-absence-marker');
                result.parts[0].isAbsentToday = true;
            }

            // Part 2
            let endDate2: string | null = cellData.treatmentData2?.endDate
                ? cellData.treatmentData2.endDate.toString().trim()
                : null;
            if (!endDate2 && cellData.treatmentData2?.startDate && cellData.content2) {
                endDate2 = calculateEndDate(cellData.treatmentData2.startDate, cellData.treatmentData2.extensionDays || 0);
            }
            if (endDate2 && result.parts[1].text.trim() !== '') {
                result.parts[1].treatmentEndDate = endDate2;
                const endDateObj = new Date(endDate2 + 'T00:00:00');
                const diffTime = endDateObj.getTime() - today.getTime();
                result.parts[1].daysRemaining = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                if (endDate2 <= todayStr) {
                    result.parts[1].classes.push('treatment-end-marker');
                }
            }

            const absenceDates2 = cellData.treatmentData2?.absenceDates || cellData.absenceDates2;
            if (absenceDates2) {
                result.parts[1].absenceDates = absenceDates2;
            }
            if (absenceDates2 && Array.isArray(absenceDates2) && absenceDates2.includes(todayStr) && result.parts[1].text.trim() !== '') {
                result.parts[1].classes.push('patient-absence-marker');
                result.parts[1].isAbsentToday = true;
            }

            return result;
        }

        // Handle Normal Cell
        result.text = capitalizeFirstLetter(cellData.content || '');

        if (cellData.isMassage) result.classes.push('massage-text');
        if (cellData.isPnf) result.classes.push('pnf-text');
        if (cellData.isEveryOtherDay) result.classes.push('every-other-day-text');
        if (cellData.isSharedPatient && result.text.trim() !== '') result.classes.push('shared-patient-cell');

        if (cellData.isHydrotherapy) {
            result.text = 'Hydro.'; // Enforce text for full cell
            result.classes.push('hydrotherapy-cell');
            result.styles.backgroundColor = 'var(--bg-hydrotherapy)'; // Direct style application
        } else {
            // Apply default or content color only if NOT hydrotherapy
            if (result.text.trim() !== '') {
                result.styles.backgroundColor = AppConfig.schedule.contentCellColor;
            } else {
                result.styles.backgroundColor = AppConfig.schedule.defaultCellColor;
            }
        }

        let endDateStr: string | null = cellData.treatmentEndDate
            ? cellData.treatmentEndDate.toString().trim()
            : null;

        if (!endDateStr && cellData.treatmentStartDate && cellData.content) {
            endDateStr = calculateEndDate(cellData.treatmentStartDate, cellData.treatmentExtensionDays || 0);
        }

        if (endDateStr && result.text.trim() !== '') {
            result.treatmentEndDate = endDateStr;
            const endDateObj = new Date(endDateStr + 'T00:00:00');
            const diffTime = endDateObj.getTime() - today.getTime();
            result.daysRemaining = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
            if (endDateStr <= todayStr) {
                result.classes.push('treatment-end-marker');
            }
        }

        if (cellData.absenceDates) {
            result.absenceDates = cellData.absenceDates;
        }
        if (cellData.absenceDates && Array.isArray(cellData.absenceDates) && cellData.absenceDates.includes(todayStr) && result.text.trim() !== '') {
            result.classes.push('patient-absence-marker');
            result.isAbsentToday = true;
        }

        return result;
    };

    const calculatePatientCount = (scheduleCells: ScheduleCells | null | undefined): number => {
        let count = 0;
        if (!scheduleCells) return 0;

        Object.values(scheduleCells).forEach((employeeCells) => {
            if (!employeeCells) return;
            Object.values(employeeCells).forEach((cell) => {
                if (cell.isBreak || cell.isHydrotherapy) return;

                if (cell.isSplit) {
                    if (cell.content1 && cell.content1.trim()) count++;
                    if (cell.content2 && cell.content2.trim()) count++;
                } else {
                    if (cell.content && cell.content.trim()) count++;
                }
            });
        });
        return count;
    };

    const calculateEmployeeWorkload = (
        scheduleCells: ScheduleCells | null | undefined,
        employeeIndex: string,
        shiftType?: ShiftType
    ): WorkloadData => {
        if (!scheduleCells) return { filled: 0, total: 0, percentage: 0 };

        let filled = 0;
        let total = 0;

        let rangeStartHour = AppConfig.schedule.startHour;
        let rangeStartMinute = 0;
        let rangeEndHour = AppConfig.schedule.endHour;
        let rangeEndMinute = 0;

        if (shiftType === 'first') {
            rangeStartHour = 7;
            rangeStartMinute = 0;
            rangeEndHour = 14;
            rangeEndMinute = 30;
        } else if (shiftType === 'second') {
            rangeStartHour = 10;
            rangeStartMinute = 30;
            rangeEndHour = 17;
            rangeEndMinute = 0;
        }

        for (let hour = rangeStartHour; hour <= rangeEndHour; hour++) {
            for (let minute = 0; minute < 60; minute += 30) {
                if (hour === rangeStartHour && minute < rangeStartMinute) continue;
                if (hour === rangeEndHour && minute >= rangeEndMinute && rangeEndMinute !== 0) continue;
                if (hour === rangeEndHour && minute === 30 && rangeEndMinute === 0) continue;

                total++;
                const timeString = `${hour}:${minute.toString().padStart(2, '0')}`;
                const cellData = scheduleCells[timeString]?.[employeeIndex];

                if (!cellData || cellData.isBreak || cellData.isHydrotherapy) {
                    continue;
                }

                if (cellData.isSplit) {
                    const part1Filled = !cellData.isHydrotherapy1 && cellData.content1 && String(cellData.content1).trim() !== '';
                    const part2Filled = !cellData.isHydrotherapy2 && cellData.content2 && String(cellData.content2).trim() !== '';
                    if (part1Filled) filled++;
                    if (part2Filled) filled++;
                } else if (cellData.content && cellData.content.trim() !== '') {
                    filled++;
                }
            }
        }

        const percentage = total > 0 ? Math.round((filled / total) * 100) : 0;
        return { filled, total, percentage };
    };

    const calculateEndDate = (startDate: string | undefined, extensionDays?: number): string => {
        if (!startDate) return '';
        const endDate = new Date(startDate + 'T12:00:00Z');

        endDate.setUTCDate(endDate.getUTCDate() - 1);
        const totalDays = 15 + parseInt(String(extensionDays || 0), 10);
        let daysAdded = 0;
        while (daysAdded < totalDays) {
            endDate.setUTCDate(endDate.getUTCDate() + 1);
            const dayOfWeek = endDate.getUTCDay();
            // Pomijamy weekendy (sobota=6, niedziela=0) oraz polskie święta
            if (dayOfWeek !== 0 && dayOfWeek !== 6 && !isHoliday(endDate)) {
                daysAdded++;
            }
        }
        return endDate.toISOString().split('T')[0];
    };

    const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

    const getLocalTodayIso = (): string => {
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    };

    const formatFullPolishDate = (isoDate: string): string => {
        const [year, month, day] = isoDate.split('-');
        return `${day}.${month}.${year}`;
    };

    const formatLeavePeriod = (startDate: string, endDate: string, referenceYear?: number): string => {
        if (!ISO_DATE_RE.test(startDate) || !ISO_DATE_RE.test(endDate)) return '';

        const [normStart, normEnd] = startDate <= endDate ? [startDate, endDate] : [endDate, startDate];
        const [sY, sM, sD] = normStart.split('-');
        const [eY, eM, eD] = normEnd.split('-');
        const refYearStr = String(referenceYear ?? new Date().getFullYear());

        if (normStart === normEnd) {
            return sY === refYearStr ? `${sD}.${sM}` : `${sD}.${sM}.${sY}`;
        }

        if (sY === eY) {
            return sY === refYearStr
                ? `${sD}.${sM} – ${eD}.${eM}`
                : `${sD}.${sM} – ${eD}.${eM}.${eY}`;
        }

        return `${sD}.${sM}.${sY} – ${eD}.${eM}.${eY}`;
    };

    const resolveEmployeeSurname = (employeeId: string, employee: UpcomingLeaveEmployee): string => {
        const lastName = employee.lastName?.trim();
        if (lastName) return capitalizeFirstLetter(lastName);

        const displayName = employee.displayName?.trim() || employee.name?.trim();
        if (displayName) return capitalizeFirstLetter(displayName);

        return `Pracownik ${employeeId}`;
    };

    const resolveEmployeeFullName = (employee: UpcomingLeaveEmployee, fallbackSurname: string): string => {
        const composed = `${employee.firstName || ''} ${employee.lastName || ''}`.trim();
        if (composed) return capitalizeFirstLetter(composed);

        const displayName = employee.displayName?.trim() || employee.name?.trim();
        if (displayName) return capitalizeFirstLetter(displayName);

        return fallbackSurname;
    };

    const getUpcomingLeaves = (
        employees: Record<string, UpcomingLeaveEmployee> | null | undefined,
        leavesData: Record<string, UpcomingLeaveEntryInput[]> | null | undefined,
        todayStr?: string,
        maxDaysAhead = 14
    ): UpcomingLeaveItem[] => {
        if (!employees || !leavesData) return [];

        const effectiveToday = todayStr && ISO_DATE_RE.test(todayStr) ? todayStr : getLocalTodayIso();
        const referenceYear = Number(effectiveToday.slice(0, 4));
        const [tY, tM, tD] = effectiveToday.split('-').map(Number);
        const horizonDate = new Date(Date.UTC(tY, tM - 1, tD + Math.max(0, maxDaysAhead)));
        const maxStartDateStr = horizonDate.toISOString().split('T')[0];
        const leaveColors = AppConfig.leaves.leaveTypeColors as unknown as Record<string, string>;
        const seen = new Set<string>();
        const items: UpcomingLeaveItem[] = [];

        Object.entries(employees).forEach(([employeeId, employee]) => {
            if (!employee || employee.isHidden || employee.isScheduleOnly) return;

            const candidateKeys = Array.from(
                new Set([employee.displayName, employee.name, employeeId].filter((key): key is string => Boolean(key && key.trim())))
            );
            const matchedKey = candidateKeys.find((key) => Array.isArray(leavesData[key]));
            if (!matchedKey) return;

            const employeeLeaves = leavesData[matchedKey];
            const surname = resolveEmployeeSurname(employeeId, employee);
            const fullName = resolveEmployeeFullName(employee, surname);

            employeeLeaves.forEach((leave) => {
                if (!leave || !leave.startDate || !leave.endDate) return;
                if (!ISO_DATE_RE.test(leave.startDate) || !ISO_DATE_RE.test(leave.endDate)) return;

                const [startDate, endDate] = leave.startDate <= leave.endDate
                    ? [leave.startDate, leave.endDate]
                    : [leave.endDate, leave.startDate];

                if (endDate < effectiveToday || startDate > maxStartDateStr) return;

                const leaveType = leave.type || 'vacation';
                const dedupeKey = `${employeeId}|${startDate}|${endDate}|${leaveType}`;
                if (seen.has(dedupeKey)) return;
                seen.add(dedupeKey);

                const fullPeriodLabel = startDate === endDate
                    ? formatFullPolishDate(startDate)
                    : `${formatFullPolishDate(startDate)} – ${formatFullPolishDate(endDate)}`;

                const leaveColor = leaveColors[leaveType] || leaveColors.default || '#3498db';

                items.push({
                    employeeId,
                    surname,
                    fullName,
                    startDate,
                    endDate,
                    periodLabel: formatLeavePeriod(startDate, endDate, referenceYear),
                    fullPeriodLabel,
                    isOngoing: startDate <= effectiveToday,
                    type: leaveType,
                    color: leaveColor,
                });
            });
        });

        items.sort((a, b) => {
            const startCmp = a.startDate.localeCompare(b.startDate);
            if (startCmp !== 0) return startCmp;
            const endCmp = a.endDate.localeCompare(b.endDate);
            if (endCmp !== 0) return endCmp;
            return a.surname.localeCompare(b.surname, 'pl');
        });

        return items;
    };

    return {
        getCellDisplayData,
        calculatePatientCount,
        calculateEmployeeWorkload,
        calculateEndDate,
        formatLeavePeriod,
        getUpcomingLeaves,
    };
})();
