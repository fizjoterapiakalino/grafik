// scripts/seasonal-events.ts
import { getEasterDate } from './common.js';

export type SeasonalEventName = 'christmas' | 'newyear' | 'easter';

const VALID_EVENTS: ReadonlySet<string> = new Set<SeasonalEventName>([
    'christmas',
    'newyear',
    'easter',
]);

const STORAGE_DISABLED_KEY = 'seasonalEventsDisabled';

const toUtcDayStart = (date: Date): Date => (
    new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
);

const extractEventOverride = (search: string, hash: string): SeasonalEventName | 'none' | null => {
    const searchParams = new URLSearchParams(search);
    let raw = searchParams.get('event');

    if (!raw && hash.includes('?')) {
        const hashQuery = hash.slice(hash.indexOf('?') + 1);
        raw = new URLSearchParams(hashQuery).get('event');
    }

    if (!raw) return null;
    const normalized = raw.trim().toLowerCase();
    if (normalized === 'none' || normalized === 'off') return 'none';
    if (VALID_EVENTS.has(normalized)) return normalized as SeasonalEventName;
    return null;
};

/**
 * Wyznacza aktywny motyw okazjonalny dla podanej daty:
 * - christmas: 1–26 grudnia
 * - newyear:   27 grudnia – 2 stycznia
 * - easter:    7 dni przed Wielkanocą do 2 dni po Wielkanocy
 *
 * Opcjonalnie obsługuje parametr URL `?event=christmas|newyear|easter|none` do podglądu.
 */
export const resolveActiveSeasonalEvent = (
    date: Date = new Date(),
    locationOverride?: { search?: string; hash?: string }
): SeasonalEventName | null => {
    const search = locationOverride?.search ?? '';
    const hash = locationOverride?.hash ?? '';
    const override = extractEventOverride(search, hash);
    if (override === 'none') return null;
    if (override) return override;

    const month = date.getMonth(); // 0-11
    const day = date.getDate();

    if (month === 11 && day >= 1 && day <= 26) {
        return 'christmas';
    }

    if ((month === 11 && day >= 27) || (month === 0 && day <= 2)) {
        return 'newyear';
    }

    const dayUtc = toUtcDayStart(date);
    const easter = getEasterDate(date.getFullYear());
    const easterStart = new Date(easter);
    easterStart.setUTCDate(easter.getUTCDate() - 7);
    const easterEnd = new Date(easter);
    easterEnd.setUTCDate(easter.getUTCDate() + 2);

    if (dayUtc >= easterStart && dayUtc <= easterEnd) {
        return 'easter';
    }

    return null;
};

let eventsCssLoaded = false;

const defaultLoadEventsCss = async (): Promise<void> => {
    await import('../styles/events.css');
};

const isDisabledByUser = (): boolean => {
    try {
        return localStorage.getItem(STORAGE_DISABLED_KEY) === 'true';
    } catch {
        return false;
    }
};

export interface SeasonalEventsAPI {
    init(options?: {
        date?: Date;
        location?: { search?: string; hash?: string };
        loadStyles?: () => Promise<void>;
    }): Promise<SeasonalEventName | null>;
    apply(
        eventName: SeasonalEventName | null,
        loadStyles?: () => Promise<void>
    ): Promise<SeasonalEventName | null>;
}

export const SeasonalEvents: SeasonalEventsAPI = {
    async apply(
        eventName: SeasonalEventName | null,
        loadStyles: () => Promise<void> = defaultLoadEventsCss
    ): Promise<SeasonalEventName | null> {
        if (!eventName) {
            delete document.body.dataset.event;
            return null;
        }

        if (!eventsCssLoaded) {
            await loadStyles();
            eventsCssLoaded = true;
        }

        document.body.dataset.event = eventName;
        return eventName;
    },

    async init(options = {}): Promise<SeasonalEventName | null> {
        const locationData = options.location ?? {
            search: globalThis.location?.search ?? '',
            hash: globalThis.location?.hash ?? '',
        };
        const explicitOverride = extractEventOverride(locationData.search ?? '', locationData.hash ?? '');
        if (!explicitOverride && isDisabledByUser()) {
            delete document.body.dataset.event;
            return null;
        }

        const activeEvent = resolveActiveSeasonalEvent(options.date ?? new Date(), locationData);
        return this.apply(activeEvent, options.loadStyles);
    },
};

declare global {
    interface Window {
        previewSeasonalEvent?: (eventName: SeasonalEventName | null) => Promise<SeasonalEventName | null>;
    }
}

if (globalThis.window !== undefined) {
    globalThis.window.previewSeasonalEvent = (eventName: SeasonalEventName | null) => (
        SeasonalEvents.apply(eventName)
    );
}
