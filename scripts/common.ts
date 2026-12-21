// scripts/common.ts

/**
 * Konfiguracja aplikacji
 */
interface ScheduleConfig {
    startHour: number;
    endHour: number;
    breakText: string;
    defaultCellColor: string;
    contentCellColor: string;
}

interface ChangesConfig {
    employeeColors: string[];
}

interface CareLimits {
    child_care_art_188: number;
    sick_child_care: number;
    family_member_care: number;
}

interface LeaveTypeColors {
    vacation: string;
    child_care_art_188: string;
    sick_child_care: string;
    family_member_care: string;
    schedule_pickup: string;
    default: string;
}

interface LeavesConfig {
    careLimits: CareLimits;
    leaveTypeColors: LeaveTypeColors;
}

interface FirestoreConfig {
    collections: {
        schedules: string;
        leaves: string;
    };
    docs: {
        mainSchedule: string;
        mainLeaves: string;
    };
}

interface UndoConfig {
    maxStates: number;
}

export interface AppConfigType {
    version: string;
    schedule: ScheduleConfig;
    changes: ChangesConfig;
    leaves: LeavesConfig;
    firestore: FirestoreConfig;
    undoManager: UndoConfig;
    debug?: boolean;
}

export const APP_VERSION = '2.2.1';

export const AppConfig: AppConfigType = {
    version: APP_VERSION,
    schedule: {
        startHour: 7,
        endHour: 17,
        breakText: 'Przerwa',
        defaultCellColor: '#e0e0e0',
        contentCellColor: '#ffffff',
    },
    changes: {
        employeeColors: [
            '#FFADAD',
            '#FFD6A5',
            '#FDFFB6',
            '#CAFFBF',
            '#9BF6FF',
            '#A0C4FF',
            '#BDB2FF',
            '#FFC6FF',
            '#F44336',
            '#FF9800',
            '#FFEB3B',
            '#4CAF50',
            '#2196F3',
            '#3F51B5',
            '#9C27B0',
            '#E91E63',
        ],
    },
    leaves: {
        careLimits: {
            child_care_art_188: 2,
            sick_child_care: 60,
            family_member_care: 14,
        },
        leaveTypeColors: {
            vacation: '#3498db',
            child_care_art_188: '#f39c12',
            sick_child_care: '#e74c3c',
            family_member_care: '#9b59b6',
            schedule_pickup: '#1abc9c',
            default: '#bdc3c7',
        },
    },
    firestore: {
        collections: {
            schedules: 'schedules',
            leaves: 'leaves',
        },
        docs: {
            mainSchedule: 'mainSchedule',
            mainLeaves: 'mainLeaves',
        },
    },
    undoManager: {
        maxStates: 20,
    },
    debug: false, // Ustaw na true dla trybu deweloperskiego
};

/**
 * Funkcja pomocnicza do warunkowego logowania (tylko w trybie debug)
 */
export const debugLog = (...args: unknown[]): void => {
    if (AppConfig.debug) {
        console.log('[DEBUG]', ...args);
    }
};

/**
 * Debounce - opóźnia wykonanie funkcji do momentu, gdy użytkownik
 * przestanie wywoływać akcję przez określony czas.
 * 
 * @param fn - Funkcja do wywołania
 * @param delay - Opóźnienie w milisekundach (domyślnie 300ms)
 * @returns Nowa funkcja z debounce
 * 
 * @example
 * const debouncedSearch = debounce((term: string) => {
 *   console.log('Searching for:', term);
 * }, 300);
 * 
 * input.addEventListener('input', (e) => debouncedSearch(e.target.value));
 */
export const debounce = <T extends (...args: Parameters<T>) => void>(
    fn: T,
    delay: number = 300
): ((...args: Parameters<T>) => void) => {
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    return (...args: Parameters<T>): void => {
        if (timeoutId) {
            clearTimeout(timeoutId);
        }
        timeoutId = setTimeout(() => {
            fn(...args);
            timeoutId = null;
        }, delay);
    };
};

export const months: readonly string[] = [
    'Styczeń',
    'Luty',
    'Marzec',
    'Kwiecień',
    'Maj',
    'Czerwiec',
    'Lipiec',
    'Sierpień',
    'Wrzesień',
    'Październik',
    'Listopad',
    'Grudzień',
] as const;

/**
 * Wyświetla powiadomienie toast
 */
export function showToast(message: string, duration: number = 3000): void {
    let container = document.getElementById('toast-container');
    if (!container) {
        container = document.createElement('div');
        container.id = 'toast-container';
        document.body.appendChild(container);
    }

    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    container.appendChild(toast);

    setTimeout(() => {
        toast.classList.add('show');
    }, 100);

    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => {
            if (container && container.contains(toast)) {
                container.removeChild(toast);
            }
        }, 500);
    }, duration);
}

/**
 * Ukrywa overlay ładowania
 */
export function hideLoadingOverlay(overlay: HTMLElement | null): void {
    if (overlay) {
        overlay.style.display = 'none';
    }
}

/**
 * Zamienia pierwszą literę na wielką
 */
export function capitalizeFirstLetter(str: string): string {
    if (!str) return '';
    return str.charAt(0).toUpperCase() + str.slice(1);
}

/**
 * Wyszukuje i podświetla tekst w tabeli
 */
export function searchAndHighlight(
    searchTerm: string,
    tableSelector: string,
    cellSelector: string
): void {
    const table = document.querySelector(tableSelector);
    if (!table) return;

    const lowerCaseSearchTerm = searchTerm.toLowerCase();

    // Pokaż wszystkie wiersze przed rozpoczęciem wyszukiwania
    table.querySelectorAll<HTMLTableRowElement>('tbody tr').forEach((row) => {
        row.style.display = '';
    });

    table.querySelectorAll<HTMLElement>(cellSelector).forEach((cell) => {
        const cellText = cell.textContent?.toLowerCase() || '';
        if (searchTerm && cellText.includes(lowerCaseSearchTerm)) {
            cell.classList.add('search-highlight');
        } else {
            cell.classList.remove('search-highlight');
        }
    });
}

/**
 * Interfejs dla callback'u UndoManager
 */
interface UndoManagerOptions<T> {
    maxStates?: number;
    onUpdate?: (manager: UndoManager<T>) => void;
}

const cloneState = typeof structuredClone === 'function' ? structuredClone : <T>(val: T): T => JSON.parse(JSON.stringify(val));

/**
 * Manager cofania zmian
 */
export class UndoManager<T = unknown> {
    private maxStates: number;
    private onUpdate: (manager: UndoManager<T>) => void;
    private stack: T[];
    private currentIndex: number;

    constructor({ maxStates = 20, onUpdate = () => { } }: UndoManagerOptions<T> = {}) {
        this.maxStates = maxStates;
        this.onUpdate = onUpdate;
        this.stack = [];
        this.currentIndex = -1;
    }

    initialize(initialState: T): void {
        this.stack = [cloneState(initialState)];
        this.currentIndex = 0;
        this.onUpdate(this);
    }

    pushState(state: T): void {
        if (this.currentIndex < this.stack.length - 1) {
            this.stack = this.stack.slice(0, this.currentIndex + 1);
        }
        this.stack.push(cloneState(state));
        if (this.stack.length > this.maxStates) {
            this.stack.shift();
        }
        this.currentIndex = this.stack.length - 1;
        this.onUpdate(this);
    }

    undo(): T | null {
        if (this.canUndo()) {
            this.currentIndex--;
            this.onUpdate(this);
            return cloneState(this.stack[this.currentIndex]);
        }
        return null;
    }

    canUndo(): boolean {
        return this.currentIndex > 0;
    }
}

/**
 * Oblicza datę Wielkanocy dla danego roku
 */
export function getEasterDate(year: number): Date {
    const a = year % 19;
    const b = Math.floor(year / 100);
    const c = year % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31) - 1; // 0-indexed month
    const day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(Date.UTC(year, month, day));
}

const FIXED_POLISH_HOLIDAYS: Record<string, string> = {
    '0-1': 'Nowy Rok',
    '0-6': 'Święto Trzech Króli',
    '4-1': 'Święto Pracy',
    '4-3': 'Święto Konstytucji 3 Maja',
    '7-15': 'Wniebowzięcie NMP',
    '10-1': 'Wszystkich Świętych',
    '10-11': 'Święto Niepodległości',
    '11-25': 'Boże Narodzenie (1. dzień)',
    '11-26': 'Boże Narodzenie (2. dzień)',
};

/**
 * Zwraca polską nazwę święta ustawowego dla podanej daty UTC lub null, jeśli to nie święto.
 */
export function getHolidayName(date: Date): string | null {
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth(); // 0-11
    const day = date.getUTCDate();

    const fixedName = FIXED_POLISH_HOLIDAYS[`${month}-${day}`];
    if (fixedName) return fixedName;
    if (year >= 2025 && month === 11 && day === 24) {
        return 'Wigilia Bożego Narodzenia';
    }

    const easter = getEasterDate(year);
    const movableHolidays: Array<{ offsetDays: number; name: string }> = [
        { offsetDays: 0, name: 'Wielkanoc' },
        { offsetDays: 1, name: 'Poniedziałek Wielkanocny' },
        { offsetDays: 49, name: 'Zielone Świątki' },
        { offsetDays: 60, name: 'Boże Ciało' },
    ];

    for (const holiday of movableHolidays) {
        const candidate = new Date(easter);
        candidate.setUTCDate(easter.getUTCDate() + holiday.offsetDays);
        if (candidate.getUTCMonth() === month && candidate.getUTCDate() === day) {
            return holiday.name;
        }
    }

    return null;
}

/**
 * Sprawdza czy data jest świętem państwowym w Polsce
 */
export function isHoliday(date: Date): boolean {
    return getHolidayName(date) !== null;
}

/**
 * Sprawdza czy w danym miesiącu (0-11) wypada święto ustawowe w sobotę
 * (warunek uprawniający do odbioru / wybicia dnia wolnego za święto).
 */
export function hasSaturdayHolidayInMonth(year: number, month: number): boolean {
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    for (let day = 1; day <= daysInMonth; day++) {
        const date = new Date(Date.UTC(year, month, day));
        if (date.getUTCDay() === 6 && isHoliday(date)) {
            return true;
        }
    }
    return false;
}

/**
 * Sprawdza czy w przedziale dat (YYYY-MM-DD) którykolwiek z objętych miesięcy
 * zawiera święto wypadające w sobotę.
 */
export function hasSaturdayHolidayInRange(startDate: string, endDate: string): boolean {
    if (!startDate || !endDate) return false;
    const [normStart, normEnd] = startDate <= endDate ? [startDate, endDate] : [endDate, startDate];
    const [sY, sM] = normStart.split('-').map(Number);
    const [eY, eM] = normEnd.split('-').map(Number);
    if (!sY || !sM || !eY || !eM) return false;

    let year = sY;
    let month = sM - 1;
    const endYear = eY;
    const endMonth = eM - 1;

    while (year < endYear || (year === endYear && month <= endMonth)) {
        if (hasSaturdayHolidayInMonth(year, month)) {
            return true;
        }
        month++;
        if (month > 11) {
            month = 0;
            year++;
        }
    }
    return false;
}

const getNextDayIso = (isoDate: string): string => {
    const [y, m, d] = isoDate.split('-').map(Number);
    const next = new Date(Date.UTC(y, m - 1, d + 1));
    return next.toISOString().split('T')[0];
};

const tryMergeLeaveIntoList = <T extends { startDate: string; endDate: string; type?: string }>(
    list: T[],
    current: T
): boolean => {
    const currentType = current.type || 'vacation';
    for (let i = list.length - 1; i >= 0; i--) {
        const prev = list[i];
        if ((prev.type || 'vacation') !== currentType) continue;

        if (current.startDate <= getNextDayIso(prev.endDate)) {
            if (current.endDate > prev.endDate) {
                prev.endDate = current.endDate;
            }
            return true;
        }
    }
    return false;
};

/**
 * Automatycznie łączy sąsiadujące (dzień po dniu) lub nakładające się urlopy tego samego typu
 * w jeden ciągły okres.
 */
export function mergeAdjacentLeaves<T extends { id: string; startDate: string; endDate: string; type?: string }>(
    leaves: T[]
): T[] {
    if (!Array.isArray(leaves) || leaves.length <= 1) {
        return Array.isArray(leaves) ? leaves.map((item) => ({ ...item })) : [];
    }

    const sorted = leaves
        .filter((l) => Boolean(l?.startDate && l?.endDate))
        .map((l) => ({ ...l, type: l.type || 'vacation' }))
        .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate));

    const result: T[] = [];
    for (const current of sorted) {
        if (!tryMergeLeaveIntoList(result, current)) {
            result.push({ ...current });
        }
    }
    return result;
}

/**
 * Liczy dni robocze między datami (bez weekendów i świąt)
 */
export function countWorkdays(startDate: string, endDate: string): number {
    let count = 0;
    const start = new Date(startDate + 'T00:00:00Z');
    const end = new Date(endDate + 'T00:00:00Z');

    const current = new Date(start);

    while (current <= end) {
        const day = current.getUTCDay(); // 0 = Niedziela, 6 = Sobota
        if (day !== 0 && day !== 6 && !isHoliday(current)) {
            count++;
        }
        current.setUTCDate(current.getUTCDate() + 1);
    }
    return count;
}

// Backward compatibility - przypisanie do window
declare global {
    interface Window {
        showToast: typeof showToast;
    }
}

window.showToast = showToast;
