// scripts/schedule-ui.ts
import { AppConfig, capitalizeFirstLetter } from './common.js';
import { EmployeeManager } from './employee-manager.js';
import { auth as authRaw, db as dbRaw } from './firebase-config.js';
import { ScheduleLogic } from './schedule-logic.js';
import { toUTCDate } from './utils.js';
import type { FirebaseAuthWrapper, FirestoreDbWrapper } from './types/firebase';
import type { LeaveEntry } from './types/index.js';

const auth = authRaw as unknown as FirebaseAuthWrapper;
const db = dbRaw as unknown as FirestoreDbWrapper;

/**
 * Stan komórki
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
    isHydrotherapy1?: boolean;
    isHydrotherapy2?: boolean;
    [key: string]: unknown;
}

/**
 * Stan aplikacji
 */
interface AppState {
    scheduleCells: Record<string, Record<string, CellData>>;
}

/**
 * Interfejs publicznego API ScheduleUI
 */
interface ScheduleUIAPI {
    initialize(appState: AppState): void;
    render(): void;
    flushPendingRenderIfIdle(): void;
    getElementText(element: HTMLElement | null): string;
    applyCellDataToDom(cell: HTMLTableCellElement, cellObj: CellData): void;
    updatePatientCount(): void;
    syncUpcomingLeavesMarquee(): void;
    destroy(): void;
}

/**
 * Moduł UI harmonogramu
 */
export const ScheduleUI: ScheduleUIAPI = (() => {
    let _appState: AppState | null = null;
    let _employeeTooltip: HTMLDivElement | null = null;
    let _currentTimeInterval: ReturnType<typeof setInterval> | null = null;
    let _leavesData: Record<string, LeaveEntry[]> = {};
    let _leavesLoaded = false;
    let _leavesUnsubscribe: (() => void) | null = null;
    let _stationsUnsubscribe: (() => void) | null = null;
    let _stationOverlayInterval: ReturnType<typeof setInterval> | null = null;
    let _pendingRenderAfterEdit = false;
    let _upcomingLeavesResizeObserver: ResizeObserver | null = null;
    let _upcomingLeavesRafId: number | null = null;
    let _resizeHandler: (() => void) | null = null;
    let _lastUpcomingLeavesSignature = '';

    interface StationRealtimeState {
        status?: string;
        treatmentId?: string;
        startTime?: number;
        duration?: number;
        employeeId?: string;
        queue?: { employeeId: string; treatmentId: string; duration: number }[];
    }

    interface EmployeeStationOverlayData {
        stationId: string;
        stationName: string;
        roomName: string;
        treatmentName: string;
        startTime?: number;
        durationMinutes?: number;
        endTime?: number;
        isQueue?: boolean;
    }

    const THERAPY_MASSAGE_TREATMENT_ID = 'therapy_massage_20';
    const LEGACY_THERAPY_MASSAGE_IDS = new Set(['massage_treatment', 'therapy', 'gym_therapy', 'gym_massage']);

    const STATION_META: Record<string, { room: string; station: string }> = {
        hydro_1: { room: 'Hydroterapia', station: 'Wanna duza' },
        hydro_2: { room: 'Hydroterapia', station: 'Wanna mala' },
        hydro_3: { room: 'Hydroterapia', station: 'Wirowka' },
        magnet_1: { room: 'Pole magnetyczne', station: 'Aparat maly' },
        magnet_2: { room: 'Pole magnetyczne', station: 'Aparat duzy' },
        aquavibron_1: { room: 'Aquavibron', station: 'Aquavibron' },
        sala21_1: { room: 'Sala 21', station: 'Lezanka 1' },
        sala21_2: { room: 'Sala 21', station: 'Lezanka 2' },
        physio1_1: { room: 'Fizyko 18', station: 'Lezanka 1' },
        physio1_2: { room: 'Fizyko 18', station: 'Lezanka 2' },
        physio1_3: { room: 'Fizyko 18', station: 'Krzeslo' },
        physio2_1: { room: 'Fizyko 22', station: 'Lezanka 1' },
        physio2_2: { room: 'Fizyko 22', station: 'Lezanka 2' },
        physio2_3: { room: 'Fizyko 22', station: 'Krzeslo' },
        gym_1: { room: 'Sala Gimnastyczna', station: 'Lezanka 1' },
        gym_2: { room: 'Sala Gimnastyczna', station: 'Lezanka 2' },
        gym_3: { room: 'Sala Gimnastyczna', station: 'Lezanka 3' },
        gym_4: { room: 'Sala Gimnastyczna', station: 'Lezanka 4' },
        gym_5: { room: 'Sala Gimnastyczna', station: 'Lezanka 5' },
    };

    const TREATMENT_LABELS: Record<string, string> = {
        [THERAPY_MASSAGE_TREATMENT_ID]: 'Ter./Mas.',
        prady: 'Prady',
        prady_sala21: 'Prady',
        ultrasound: 'UD',
        laser: 'Laser',
        sollux: 'Sollux',
        gym_odciazenie: 'Odciazenie',
    };

    let _employeeStationOverlays: Record<string, EmployeeStationOverlayData> = {};

    const _createEmployeeTooltip = (): void => {
        const existing = document.getElementById('globalEmployeeTooltip') as HTMLDivElement | null;
        if (existing) {
            _employeeTooltip = existing;
            return;
        }

        _employeeTooltip = document.createElement('div');
        _employeeTooltip.id = 'globalEmployeeTooltip';
        _employeeTooltip.classList.add('employee-tooltip');
        document.body.appendChild(_employeeTooltip);
    };

    const _showEmployeeTooltip = (event: Event): void => {
        if (!_employeeTooltip) return;
        const th = event.currentTarget as HTMLTableCellElement;
        const fullName = th.dataset.fullName || '';
        const employeeNumber = th.dataset.employeeNumber || '';
        const workloadFilled = th.dataset.workloadFilled || '0';
        const workloadTotal = th.dataset.workloadTotal || '0';
        const workloadPercentage = th.dataset.workloadPercentage || '0';

        _employeeTooltip.innerHTML = '';

        // Imię i nazwisko (numer)
        const nameP = document.createElement('p');
        nameP.className = 'tooltip-name';
        nameP.textContent = employeeNumber ? `${fullName} (${employeeNumber})` : fullName;
        _employeeTooltip.appendChild(nameP);

        // Obciążenie pracownika
        const workloadP = document.createElement('p');
        workloadP.className = 'tooltip-workload';

        const workloadLabel = document.createElement('span');
        workloadLabel.textContent = 'Obciążenie: ';
        workloadP.appendChild(workloadLabel);

        const workloadValue = document.createElement('strong');
        workloadValue.textContent = `${workloadFilled}/${workloadTotal} (${workloadPercentage}%)`;

        // Koloruj procent w zależności od obciążenia
        const pct = parseInt(workloadPercentage);
        if (pct > 100) {
            workloadValue.style.color = '#8b5cf6'; // fioletowy - ponad normę
        } else if (pct >= 80) {
            workloadValue.style.color = '#ef4444'; // czerwony
        } else if (pct >= 50) {
            workloadValue.style.color = '#f59e0b'; // pomarańczowy
        } else {
            workloadValue.style.color = '#10b981'; // zielony
        }

        workloadP.appendChild(workloadValue);
        _employeeTooltip.appendChild(workloadP);

        const rect = th.getBoundingClientRect();
        _employeeTooltip.style.left = `${rect.left + rect.width / 2}px`;
        _employeeTooltip.style.top = `${rect.top - _employeeTooltip.offsetHeight - 10}px`;
        _employeeTooltip.style.transform = 'translateX(-50%)';
        _employeeTooltip.style.display = 'block';
    };

    const _hideEmployeeTooltip = (): void => {
        if (_employeeTooltip) {
            _employeeTooltip.style.display = 'none';
        }
    };

    const _normalizeTreatmentId = (treatmentId?: string): string | undefined => {
        if (!treatmentId) return treatmentId;
        return LEGACY_THERAPY_MASSAGE_IDS.has(treatmentId) ? THERAPY_MASSAGE_TREATMENT_ID : treatmentId;
    };

    const _formatCountdown = (seconds: number): string => {
        const safeSeconds = Math.max(0, Math.ceil(seconds));
        const minutes = Math.floor(safeSeconds / 60);
        const secs = safeSeconds % 60;
        return `${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    };

    const _resolveStationMeta = (stationId: string): { room: string; station: string } => {
        const known = STATION_META[stationId];
        if (known) return known;
        return {
            room: 'Stanowisko',
            station: stationId.replace(/_/g, ' '),
        };
    };

    const _resolveTreatmentName = (treatmentId: string | undefined, stationId: string): string => {
        const normalized = _normalizeTreatmentId(treatmentId);
        if (normalized && TREATMENT_LABELS[normalized]) {
            return TREATMENT_LABELS[normalized];
        }
        if (!normalized || normalized === stationId) {
            return 'Standard';
        }
        return normalized.replace(/_/g, ' ');
    };

    const _refreshStationOverlayTimers = (): void => {
        document.querySelectorAll<HTMLElement>('.employee-station-overlay-timer[data-end-time]').forEach((timerEl) => {
            const endTimeRaw = timerEl.dataset.endTime;
            if (!endTimeRaw) return;
            const endTime = Number(endTimeRaw);
            if (Number.isNaN(endTime)) return;
            const remaining = Math.max(0, Math.ceil((endTime - Date.now()) / 1000));
            timerEl.textContent = _formatCountdown(remaining);
            timerEl.classList.toggle('is-finished', remaining <= 0);
            timerEl.classList.toggle('is-warning', remaining > 0 && remaining <= 300);
        });
    };

    const _clearOverlayColumnWidths = (): void => {
        document.querySelectorAll<HTMLTableCellElement>('th.employee-header[data-overlay-expanded="true"]').forEach((th) => {
            delete th.dataset.overlayExpanded;
            th.style.minWidth = '';
        });

        document.querySelectorAll<HTMLTableCellElement>('#mainScheduleTable tbody td[data-overlay-expanded="true"]').forEach((td) => {
            delete td.dataset.overlayExpanded;
            td.style.minWidth = '';
        });
    };

    const _clearOverlayColumnLocks = (): void => {
        document.querySelectorAll<HTMLTableCellElement>('th.employee-header.station-column-locked').forEach((th) => {
            th.classList.remove('station-column-locked');
        });

        document.querySelectorAll<HTMLTableCellElement>('#mainScheduleTable tbody td.station-column-locked').forEach((td) => {
            td.classList.remove('station-column-locked');
            td.removeAttribute('aria-disabled');

            if (td.dataset.overlayPrevTabindex !== undefined) {
                const prevTabIndex = td.dataset.overlayPrevTabindex;
                if (prevTabIndex === '') {
                    td.removeAttribute('tabindex');
                } else {
                    td.setAttribute('tabindex', prevTabIndex);
                }
                delete td.dataset.overlayPrevTabindex;
            }
        });
    };

    const _lockColumnForActiveStation = (employeeId: string): void => {
        const headerCell = document.querySelector<HTMLTableCellElement>(`#tableHeaderRow th.employee-header[data-employee-index="${employeeId}"]`);
        if (headerCell) {
            headerCell.classList.add('station-column-locked');
        }

        document.querySelectorAll<HTMLTableCellElement>(`#mainScheduleTable tbody td[data-employee-index="${employeeId}"]`).forEach((td) => {
            td.classList.add('station-column-locked');
            td.setAttribute('aria-disabled', 'true');
            if (td.dataset.overlayPrevTabindex === undefined) {
                td.dataset.overlayPrevTabindex = td.getAttribute('tabindex') ?? '';
            }
            td.setAttribute('tabindex', '-1');
        });
    };

    const _expandColumnToFitOverlay = (employeeId: string, headerCell: HTMLTableCellElement, overlayEl: HTMLElement): void => {
        const card = overlayEl.querySelector<HTMLElement>('.employee-station-overlay-card');
        if (!card) return;

        const currentWidth = Math.ceil(headerCell.getBoundingClientRect().width);
        const neededWidth = Math.ceil(card.scrollWidth + 12);
        if (neededWidth <= currentWidth) return;

        const widthPx = `${neededWidth}px`;
        headerCell.style.minWidth = widthPx;
        headerCell.dataset.overlayExpanded = 'true';

        document.querySelectorAll<HTMLTableCellElement>(`#mainScheduleTable tbody td[data-employee-index="${employeeId}"]`).forEach((td) => {
            td.style.minWidth = widthPx;
            td.dataset.overlayExpanded = 'true';
        });
    };

    const _renderEmployeeStationOverlays = (): void => {
        const headerRow = document.getElementById('tableHeaderRow') as HTMLTableRowElement | null;
        if (!headerRow) return;

        headerRow.querySelectorAll('.employee-station-overlay').forEach((el) => el.remove());
        _clearOverlayColumnWidths();
        _clearOverlayColumnLocks();

        if (window.innerWidth <= 1024) return;

        Object.entries(_employeeStationOverlays).forEach(([employeeId, overlay]) => {
            const headerCell = headerRow.querySelector<HTMLTableCellElement>(`th.employee-header[data-employee-index="${employeeId}"]`);
            if (!headerCell) return;

            const overlayEl = document.createElement('div');
            overlayEl.className = 'employee-station-overlay';
            overlayEl.innerHTML = `
                <div class="employee-station-overlay-card ${overlay.isQueue ? 'is-queue' : ''}">
                    <div class="employee-station-overlay-room">${overlay.roomName}</div>
                    <div class="employee-station-overlay-station">${overlay.stationName}</div>
                    <div class="employee-station-overlay-treatment">${overlay.treatmentName}</div>
                    ${overlay.isQueue
                    ? '<div class="employee-station-overlay-queue-label">W kolejce</div>'
                    : `<div class="employee-station-overlay-timer" data-end-time="${overlay.endTime}">${_formatCountdown(Math.ceil(((overlay.endTime || 0) - Date.now()) / 1000))}</div>`
                }
                </div>
            `;

            headerCell.appendChild(overlayEl);
            _expandColumnToFitOverlay(employeeId, headerCell, overlayEl);
            _lockColumnForActiveStation(employeeId);
        });

        _refreshStationOverlayTimers();
    };

    const _updateEmployeeStationOverlays = (rawData: Record<string, unknown>): void => {
        const nextOverlays: Record<string, EmployeeStationOverlayData> = {};

        for (const [stationId, rawState] of Object.entries(rawData)) {
            if (stationId === '_lastUpdated') continue;
            if (!rawState || typeof rawState !== 'object') continue;

            const state = rawState as StationRealtimeState;
            const meta = _resolveStationMeta(stationId);

            // Handle current occupant
            if (state.status === 'OCCUPIED' && state.employeeId && state.startTime && state.duration) {
                const endTime = state.startTime + state.duration * 60 * 1000;
                const candidate: EmployeeStationOverlayData = {
                    stationId,
                    stationName: meta.station,
                    roomName: meta.room,
                    treatmentName: _resolveTreatmentName(state.treatmentId, stationId),
                    startTime: state.startTime,
                    durationMinutes: state.duration,
                    endTime,
                };

                const existing = nextOverlays[state.employeeId];
                if (!existing || candidate.startTime! > (existing.startTime || 0)) {
                    nextOverlays[state.employeeId] = candidate;
                }
            }

            // Handle first person in queue
            if (state.queue && state.queue.length > 0) {
                const nextInQueue = state.queue[0];
                const empId = nextInQueue.employeeId;

                // Only show queue if employee is not already occupied (occupied takes precedence)
                if (!nextOverlays[empId]) {
                    nextOverlays[empId] = {
                        stationId,
                        stationName: meta.station,
                        roomName: meta.room,
                        treatmentName: _resolveTreatmentName(nextInQueue.treatmentId, stationId),
                        isQueue: true,
                    };
                }
            }
        }

        _employeeStationOverlays = nextOverlays;
        _renderEmployeeStationOverlays();
    };

    const _subscribeToStationState = (): void => {
        _stationsUnsubscribe?.();
        _stationsUnsubscribe = null;

        const stationDocRef = db.collection('stations').doc('state');
        if (typeof stationDocRef?.onSnapshot !== 'function') return;

        _stationsUnsubscribe = stationDocRef.onSnapshot(
            (snapshot) => {
                const data = snapshot.exists ? (snapshot.data() as Record<string, unknown>) : {};
                _updateEmployeeStationOverlays(data || {});
            },
            (error) => {
                console.error('Blad subskrypcji stanowisk w schedule:', error);
            }
        );
    };

    /**
     * Pobiera dane o urlopach z Firebase
     */
    const _loadLeavesData = async (): Promise<void> => {
        if (_leavesLoaded) return;
        try {
            const docRef = db.collection(AppConfig.firestore.collections.leaves).doc(AppConfig.firestore.docs.mainLeaves);
            const docSnap = await docRef.get();
            _leavesData = docSnap?.exists ? (docSnap.data() as Record<string, LeaveEntry[]>) || {} : {};
            _leavesLoaded = true;
        } catch (error) {
            console.error('Błąd podczas ładowania danych o urlopach:', error);
            _leavesData = {};
        }
    };

    const _subscribeToLeavesData = (): void => {
        if (_leavesUnsubscribe) return;
        try {
            const docRef = db.collection(AppConfig.firestore.collections.leaves).doc(AppConfig.firestore.docs.mainLeaves);
            if (typeof docRef?.onSnapshot !== 'function') return;

            _leavesUnsubscribe = docRef.onSnapshot(
                (docSnap) => {
                    const nextLeaves = docSnap?.exists ? (docSnap.data() as Record<string, LeaveEntry[]>) || {} : {};
                    const prevJson = JSON.stringify(_leavesData);
                    const nextJson = JSON.stringify(nextLeaves);
                    if (_leavesLoaded && prevJson === nextJson) return;

                    _leavesData = nextLeaves;
                    _leavesLoaded = true;
                    if (document.getElementById('mainScheduleTable')) {
                        renderTable();
                    }
                },
                (error) => {
                    console.error('Błąd subskrypcji urlopów w schedule:', error);
                }
            );
        } catch (error) {
            console.error('Błąd inicjalizacji subskrypcji urlopów:', error);
        }
    };

    const LEAVE_TYPE_LABELS: Record<string, string> = {
        vacation: 'Urlop wypoczynkowy',
        child_care_art_188: 'Opieka nad zdrowym dzieckiem (art. 188)',
        sick_child_care: 'Opieka nad chorym dzieckiem',
        family_member_care: 'Opieka nad chorym członkiem rodziny',
        schedule_pickup: 'Wybicie za święto',
    };

    const syncUpcomingLeavesMarquee = (): void => {
        const bar = document.getElementById('upcomingLeavesBar');
        const viewport = document.getElementById('upcomingLeavesViewport');
        const track = document.getElementById('upcomingLeavesTrack');
        if (!bar || !viewport || !track) return;

        const primaryGroup = track.querySelector<HTMLElement>('.upcoming-leaves-group:not(.upcoming-leaves-group-clone)');
        if (!primaryGroup) {
            track.querySelectorAll('.upcoming-leaves-group-clone').forEach((clone) => clone.remove());
            bar.classList.remove('is-scrolling');
            track.style.removeProperty('--upcoming-leaves-duration');
            return;
        }

        const viewportWidth = Math.floor(viewport.clientWidth);
        const appliedPaddingRight = typeof window.getComputedStyle === 'function'
            ? parseFloat(window.getComputedStyle(primaryGroup).paddingRight) || 0
            : 0;
        const contentWidth = Math.ceil(primaryGroup.scrollWidth - appliedPaddingRight);
        const shouldScroll = viewportWidth > 0 && contentWidth > viewportWidth;
        const isCurrentlyScrolling = bar.classList.contains('is-scrolling');
        const hasClone = Boolean(track.querySelector('.upcoming-leaves-group-clone'));

        if (!shouldScroll) {
            if (isCurrentlyScrolling || hasClone) {
                track.querySelectorAll('.upcoming-leaves-group-clone').forEach((clone) => clone.remove());
                bar.classList.remove('is-scrolling');
                track.style.removeProperty('--upcoming-leaves-duration');
            }
            return;
        }

        const seamGapPx = 28;
        const speedPxPerSec = 42;
        const durationSec = Math.max(8, Number(((contentWidth + seamGapPx) / speedPxPerSec).toFixed(2)));
        const nextDuration = `${durationSec}s`;

        if (isCurrentlyScrolling && hasClone) {
            const currentDuration = parseFloat(track.style.getPropertyValue('--upcoming-leaves-duration')) || 0;
            if (Math.abs(currentDuration - durationSec) > 0.5) {
                track.style.setProperty('--upcoming-leaves-duration', nextDuration);
            }
            return;
        }

        track.querySelectorAll('.upcoming-leaves-group-clone').forEach((clone) => clone.remove());
        const clone = primaryGroup.cloneNode(true) as HTMLElement;
        clone.classList.add('upcoming-leaves-group-clone');
        clone.setAttribute('aria-hidden', 'true');
        track.appendChild(clone);
        track.style.setProperty('--upcoming-leaves-duration', nextDuration);
        bar.classList.add('is-scrolling');
    };

    const _scheduleUpcomingLeavesMarqueeSync = (): void => {
        syncUpcomingLeavesMarquee();
        if (_upcomingLeavesRafId !== null && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(_upcomingLeavesRafId);
            _upcomingLeavesRafId = null;
        }
        if (typeof requestAnimationFrame === 'function') {
            _upcomingLeavesRafId = requestAnimationFrame(() => {
                _upcomingLeavesRafId = null;
                syncUpcomingLeavesMarquee();
            });
        }
    };

    const _renderUpcomingLeavesBar = (): void => {
        const bar = document.getElementById('upcomingLeavesBar');
        const track = document.getElementById('upcomingLeavesTrack');
        if (!bar || !track) return;

        if (!_leavesLoaded) return;

        const items = ScheduleLogic.getUpcomingLeaves(EmployeeManager.getAll(), _leavesData);
        const signature = JSON.stringify(
            items.map((item) => [item.employeeId, item.surname, item.startDate, item.endDate, item.isOngoing, item.type || 'vacation', item.color || ''])
        );

        if (signature === _lastUpcomingLeavesSignature && track.childElementCount > 0) {
            _scheduleUpcomingLeavesMarqueeSync();
            return;
        }

        _lastUpcomingLeavesSignature = signature;
        track.innerHTML = '';
        bar.classList.remove('is-scrolling');
        track.style.removeProperty('--upcoming-leaves-duration');

        if (items.length === 0) {
            const emptySpan = document.createElement('span');
            emptySpan.className = 'upcoming-leaves-empty';
            emptySpan.textContent = 'Brak nadchodzących zaplanowanych urlopów';
            track.appendChild(emptySpan);
            return;
        }

        const primaryGroup = document.createElement('div');
        primaryGroup.className = 'upcoming-leaves-group';

        const leaveColors = AppConfig.leaves.leaveTypeColors as unknown as Record<string, string>;

        items.forEach((item) => {
            const chip = document.createElement('span');
            chip.className = `upcoming-leave-chip${item.isOngoing ? ' is-ongoing' : ''}`;

            const leaveType = item.type || 'vacation';
            const typeLabel = LEAVE_TYPE_LABELS[leaveType] || 'Urlop';
            const statusPrefix = item.isOngoing ? 'Trwa: ' : '';
            chip.title = `${item.fullName} — ${typeLabel}: ${statusPrefix}${item.fullPeriodLabel}`;

            const dot = document.createElement('span');
            dot.className = 'upcoming-leave-dot';
            const leaveColor = item.color || leaveColors[leaveType] || leaveColors.default || '#3498db';
            dot.style.backgroundColor = leaveColor;
            chip.appendChild(dot);

            if (item.isOngoing) {
                const statusBadge = document.createElement('span');
                statusBadge.className = 'upcoming-leave-status';
                statusBadge.textContent = 'Trwa';
                chip.appendChild(statusBadge);
            }

            const surnameEl = document.createElement('span');
            surnameEl.className = 'upcoming-leave-surname';
            surnameEl.textContent = item.surname;
            chip.appendChild(surnameEl);

            const periodEl = document.createElement('span');
            periodEl.className = 'upcoming-leave-period';
            periodEl.textContent = item.periodLabel;
            chip.appendChild(periodEl);

            primaryGroup.appendChild(chip);
        });

        track.appendChild(primaryGroup);
        _scheduleUpcomingLeavesMarqueeSync();
    };

    const _initUpcomingLeavesObserver = (): void => {
        if (_upcomingLeavesResizeObserver) {
            _upcomingLeavesResizeObserver.disconnect();
            _upcomingLeavesResizeObserver = null;
        }
        const viewport = document.getElementById('upcomingLeavesViewport');
        if (!viewport || typeof ResizeObserver === 'undefined') return;

        _upcomingLeavesResizeObserver = new ResizeObserver(() => {
            syncUpcomingLeavesMarquee();
        });
        _upcomingLeavesResizeObserver.observe(viewport);
    };

    /**
     * Sprawdza czy pracownik ma urlop w dzisiejszym dniu
     * @param employeeDisplayName - wyświetlana nazwa pracownika (klucz w danych urlopowych)
     * @returns true jeśli pracownik ma urlop dzisiaj
     */
    const _isEmployeeOnLeaveToday = (employeeDisplayName: string): boolean => {
        const leaves = _leavesData[employeeDisplayName] || [];
        if (leaves.length === 0) return false;

        const today = new Date();
        today.setHours(0, 0, 0, 0);

        for (const leave of leaves) {
            if (!leave.startDate || !leave.endDate) continue;

            const start = toUTCDate(leave.startDate);
            const end = toUTCDate(leave.endDate);

            // Sprawdź czy dzisiaj jest w zakresie urlopu
            const startTime = start.getTime();
            const endTime = end.getTime();

            // Używamy UTC do porównania, więc dopasujmy dzisiejszą datę
            const todayUTC = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
            const todayUTCTime = todayUTC.getTime();

            if (todayUTCTime >= startTime && todayUTCTime <= endTime) {
                return true;
            }
        }
        return false;
    };

    /**
     * Dane z harmonogramu zmian (Changes)
     */
    interface ChangesCellState {
        assignedEmployees?: string[];
    }
    type ChangesData = Record<string, Record<number, ChangesCellState>>;
    let _changesData: ChangesData = {};
    let _changesLoaded = false;

    /**
     * Pobiera dane z harmonogramu zmian (Changes) z Firebase
     */
    const _loadChangesData = async (): Promise<void> => {
        if (_changesLoaded) return;
        try {
            const currentYear = new Date().getFullYear();
            const docRef = db.collection(AppConfig.firestore.collections.schedules).doc(`changesSchedule_${currentYear}`);
            const docSnap = await docRef.get();
            const data = docSnap?.exists ? (docSnap.data() as { changesCells?: ChangesData }) : null;
            _changesData = data?.changesCells || {};
            _changesLoaded = true;
        } catch (error) {
            console.error('Błąd podczas ładowania danych z harmonogramu zmian:', error);
            _changesData = {};
        }
    };

    /**
     * Określa zmianę pracownika na podstawie przypisania do kolumn w Changes
     * Kolumny 1-4 = pierwsza zmiana (7:00-14:30)
     * Kolumny 5-7 = druga zmiana (10:30-17:00)
     * @param employeeId - ID pracownika
     * @returns 'first' | 'second' | null
     */
    const _getEmployeeShiftFromChanges = (employeeId: string): ShiftType => {
        // Znajdź bieżący okres (dwutygodniowy) na podstawie dzisiejszej daty
        const today = new Date();

        // Szukaj okresu, który zawiera dzisiejszą datę
        let currentPeriod: string | null = null;
        for (const periodKey of Object.keys(_changesData)) {
            // periodKey to data startu okresu (YYYY-MM-DD)
            const periodStart = new Date(periodKey);
            const periodEnd = new Date(periodStart);
            periodEnd.setDate(periodEnd.getDate() + 13); // 2 tygodnie

            if (today >= periodStart && today <= periodEnd) {
                currentPeriod = periodKey;
                break;
            }
        }

        if (!currentPeriod) return null;

        const periodData = _changesData[currentPeriod];
        if (!periodData) return null;

        // Sprawdź w których kolumnach jest przypisany pracownik
        // Kolumny 1-4 = pierwsza zmiana, Kolumny 5-7 = druga zmiana
        let inMorningShift = false;
        let inAfternoonShift = false;

        for (const colIdxStr of Object.keys(periodData)) {
            const colIdx = Number(colIdxStr);
            const cellState = periodData[colIdx];
            const assignedEmployees = cellState?.assignedEmployees || [];

            if (assignedEmployees.includes(employeeId)) {
                if (colIdx >= 1 && colIdx <= 4) {
                    inMorningShift = true;
                } else if (colIdx >= 5 && colIdx <= 7) {
                    inAfternoonShift = true;
                }
            }
        }

        // Jeśli pracownik jest w obu zmianach lub w żadnej - zwróć null (pełny zakres)
        if (inMorningShift && inAfternoonShift) return null;
        if (inMorningShift) return 'first';
        if (inAfternoonShift) return 'second';

        return null;
    };

    /**
     * Oblicza obciążenie pracownika (ile slotów jest zajętych)
     * @param employeeIndex - indeks pracownika
     * @param shiftType - grupa zmianowa ('first' = 7:00-14:30, 'second' = 10:30-17:00, null = pełny zakres)
     */
    type ShiftType = 'first' | 'second' | null | undefined;

    const _calculateEmployeeWorkload = (employeeIndex: string, shiftType?: ShiftType) => {
        return ScheduleLogic.calculateEmployeeWorkload(_appState?.scheduleCells, employeeIndex, shiftType);
    };

    const initialize = (appState: AppState): void => {
        _appState = appState;
        _createEmployeeTooltip();
        _subscribeToStationState();
        _initUpcomingLeavesObserver();

        if (_stationOverlayInterval) {
            clearInterval(_stationOverlayInterval);
        }
        _stationOverlayInterval = setInterval(() => {
            _refreshStationOverlayTimers();
        }, 1000);

        // Załaduj dane o urlopach i harmonogramie zmian w tle
        void Promise.all([_loadLeavesData(), _loadChangesData()]).then(() => {
            // Po załadowaniu danych, odśwież tabelę żeby wyświetlić badge'y, pasek urlopów i workload
            renderTable();
            _subscribeToLeavesData();
        });

        let lastWidth = window.innerWidth;

        if (_resizeHandler) {
            window.removeEventListener('resize', _resizeHandler);
        }
        _resizeHandler = () => {
            if (window.innerWidth !== lastWidth) {
                lastWidth = window.innerWidth;
                renderTable();
            } else {
                syncUpcomingLeavesMarquee();
            }
        };
        window.addEventListener('resize', _resizeHandler);

        const mainTable = document.getElementById('mainScheduleTable');
        if (mainTable) {
            mainTable.addEventListener('focusout', () => {
                setTimeout(() => {
                    flushPendingRenderIfIdle();
                }, 50);
            });
        }
    };

    const getElementText = (element: HTMLElement | null): string => {
        if (!element || element.classList.contains('break-cell') || element.classList.contains('empty-slot')) return '';
        const clone = element.cloneNode(true) as HTMLElement;
        const icons = clone.querySelectorAll('.cell-icon');
        icons.forEach((icon) => icon.remove());
        const spans = clone.querySelectorAll('span');
        let text = '';
        if (spans.length > 0) {
            spans.forEach((span) => {
                text += span.textContent + ' ';
            });
        } else {
            text = clone.textContent || '';
        }
        return text.trim();
    };

    const timeToMinutes = (timeString: string): number => {
        const [hour, minute] = timeString.split(':').map(Number);
        return (hour || 0) * 60 + (minute || 0);
    };

    const isPastScheduleSlot = (timeString: string, now = new Date()): boolean => {
        return now.getHours() * 60 + now.getMinutes() > timeToMinutes(timeString);
    };

    const hasFullPatientContent = (cellObj: CellData): boolean => {
        return Boolean(cellObj.content?.trim() && !cellObj.isBreak && !cellObj.isHydrotherapy);
    };

    const applyPastTreatmentState = (cell: HTMLElement, cellObj: CellData, timeString: string): void => {
        const isPastSlot = isPastScheduleSlot(timeString);

        cell.classList.toggle('past-treatment-cell', isPastSlot && !cellObj.isSplit && hasFullPatientContent(cellObj));

        if (!cellObj.isSplit) return;

        cell.querySelectorAll<HTMLElement>('.split-cell-wrapper > div').forEach((partEl) => {
            const part = partEl.dataset.splitPart;
            const content = part === '1' ? cellObj.content1 : cellObj.content2;
            const isHydrotherapy = part === '1' ? cellObj.isHydrotherapy1 : cellObj.isHydrotherapy2;
            const shouldFade = isPastSlot && Boolean(content?.trim()) && !isHydrotherapy;
            partEl.classList.toggle('past-treatment-part', shouldFade);
        });
    };

    const refreshPastTreatmentStates = (): void => {
        if (!_appState) return;

        document.querySelectorAll<HTMLElement>('[data-time][data-employee-index]').forEach((cell) => {
            const timeString = cell.dataset.time;
            const employeeIndex = cell.dataset.employeeIndex;
            if (!timeString || !employeeIndex) return;

            const cellObj = _appState!.scheduleCells[timeString]?.[employeeIndex] || {};
            applyPastTreatmentState(cell, cellObj, timeString);
        });
    };

    const applyCellDataToDom = (cell: HTMLTableCellElement, cellObj: CellData): void => {
        cell.className = 'editable-cell';
        cell.innerHTML = '';

        delete cell.dataset.isMassage;
        delete cell.dataset.isPnf;
        delete cell.dataset.isEveryOtherDay;
        delete cell.dataset.isSharedPatient;
        delete cell.dataset.isHydrotherapy;

        if (cell.tagName === 'TH') {
            cell.textContent = cellObj.content || '';
            return;
        }

        const displayData = ScheduleLogic.getCellDisplayData(cellObj);

        if (displayData.classes.length > 0) {
            cell.classList.add(...displayData.classes);
        }

        if (displayData.styles.backgroundColor) {
            cell.style.backgroundColor = displayData.styles.backgroundColor;
        }

        if (displayData.isBreak) {
            cell.textContent = displayData.text;
        } else if (displayData.isSplit) {
            const wrapper = document.createElement('div');
            wrapper.className = 'split-cell-wrapper';

            displayData.parts.forEach((part, index) => {
                const div = document.createElement('div');
                div.setAttribute('tabindex', '0');
                div.setAttribute('draggable', 'true');
                div.setAttribute('data-split-part', String(index + 1)); // 1 = górna, 2 = dolna

                const span = document.createElement('span');
                span.textContent = part.text;
                div.appendChild(span);

                if (part.classes.length > 0) {
                    div.classList.add(...part.classes);
                }

                if (part.isMassage) div.dataset.isMassage = 'true';
                if (part.isPnf) div.dataset.isPnf = 'true';
                if (part.isEveryOtherDay) div.dataset.isEveryOtherDay = 'true';
                if (part.isSharedPatient) div.dataset.isSharedPatient = 'true';
                if (part.isHydrotherapy) div.dataset.isHydrotherapy = 'true';

                // Dodaj tooltip z datą końca zabiegu
                if (part.treatmentEndDate) {
                    const formattedDate = formatDatePolish(part.treatmentEndDate);
                    let tooltipText = '';
                    if (part.daysRemaining !== null && part.daysRemaining !== undefined) {
                        if (part.daysRemaining <= 0) {
                            tooltipText = `⚠️ Zabieg zakończony: ${formattedDate}`;
                        } else if (part.daysRemaining === 1) {
                            tooltipText = `Koniec zabiegu: ${formattedDate} (pozostał 1 dzień)`;
                        } else {
                            tooltipText = `Koniec zabiegu: ${formattedDate} (pozostało ${part.daysRemaining} dni)`;
                        }
                    } else {
                        tooltipText = `Koniec zabiegu: ${formattedDate}`;
                    }
                    div.title = tooltipText;
                }

                if (part.isAbsentToday) {
                    const absenceTooltip = '⚠️ Zgłoszona nieobecność w dniu dzisiejszym';
                    div.title = div.title ? `${div.title}\n${absenceTooltip}` : absenceTooltip;
                    const badge = document.createElement('span');
                    badge.className = 'cell-icon patient-absence-badge';
                    badge.setAttribute('title', 'Zgłoszona nieobecność w dniu dzisiejszym');
                    badge.innerHTML = '<i class="fas fa-exclamation-triangle"></i>';
                    div.appendChild(badge);
                }

                wrapper.appendChild(div);
            });
            cell.appendChild(wrapper);
        } else {
            const span = document.createElement('span');
            span.textContent = displayData.text;
            cell.appendChild(span);

            if (cellObj.isMassage) cell.dataset.isMassage = 'true';
            if (cellObj.isPnf) cell.dataset.isPnf = 'true';
            if (cellObj.isEveryOtherDay) cell.dataset.isEveryOtherDay = 'true';
            if (cellObj.isSharedPatient) cell.dataset.isSharedPatient = 'true';
            if (cellObj.isHydrotherapy) cell.dataset.isHydrotherapy = 'true';

            // Dodaj tooltip z datą końca zabiegu
            if (displayData.treatmentEndDate) {
                const formattedDate = formatDatePolish(displayData.treatmentEndDate);
                let tooltipText = '';
                if (displayData.daysRemaining !== null && displayData.daysRemaining !== undefined) {
                    if (displayData.daysRemaining <= 0) {
                        tooltipText = `⚠️ Zabieg zakończony: ${formattedDate}`;
                    } else if (displayData.daysRemaining === 1) {
                        tooltipText = `Koniec zabiegu: ${formattedDate} (pozostał 1 dzień)`;
                    } else {
                        tooltipText = `Koniec zabiegu: ${formattedDate} (pozostało ${displayData.daysRemaining} dni)`;
                    }
                } else {
                    tooltipText = `Koniec zabiegu: ${formattedDate}`;
                }
                cell.title = tooltipText;
            }

            if (displayData.isAbsentToday) {
                const absenceTooltip = '⚠️ Zgłoszona nieobecność w dniu dzisiejszym';
                cell.title = cell.title ? `${cell.title}\n${absenceTooltip}` : absenceTooltip;
                const badge = document.createElement('span');
                badge.className = 'cell-icon patient-absence-badge';
                badge.setAttribute('title', 'Zgłoszona nieobecność w dniu dzisiejszym');
                badge.innerHTML = '<i class="fas fa-exclamation-triangle"></i>';
                cell.appendChild(badge);
            }
        }
    };

    /**
     * Formatuje datę ISO na format polski (dd.mm.yyyy)
     */
    const formatDatePolish = (isoDate: string): string => {
        const [year, month, day] = isoDate.split('-');
        return `${day}.${month}.${year}`;
    };

    const refreshAllRowHeights = (): void => {
        document.querySelectorAll<HTMLTableRowElement>('#mainScheduleTable tbody tr').forEach((row) => {
            row.style.height = 'auto';
        });
    };

    const getCurrentTimeString = (): string => {
        const now = new Date();
        const currentHour = now.getHours();
        const currentMinute = now.getMinutes() < 30 ? 0 : 30;
        return `${currentHour}:${currentMinute.toString().padStart(2, '0')}`;
    };

    const appendMobileTag = (container: HTMLElement, label: string, className = ''): void => {
        const tag = document.createElement('span');
        tag.className = `mobile-schedule-tag${className ? ` ${className}` : ''}`;
        tag.textContent = label;
        container.appendChild(tag);
    };

    type MobileTreatmentTagSource = {
        isBreak?: boolean;
        isMassage?: boolean;
        isPnf?: boolean;
        isEveryOtherDay?: boolean;
        isSharedPatient?: boolean;
        isHydrotherapy?: boolean;
        treatmentEndDate?: string | null;
        isAbsentToday?: boolean;
    };

    const appendMobileTreatmentTagsInline = (
        container: HTMLElement,
        tagSource: MobileTreatmentTagSource,
        fallbackLabel = '30 min'
    ): void => {
        if (tagSource.isBreak) {
            appendMobileTag(container, 'Przerwa', 'break');
            return;
        }

        if (tagSource.isAbsentToday) appendMobileTag(container, '⚠️ Nieobecny', 'absence');
        if (tagSource.isMassage) appendMobileTag(container, 'Masaż', 'massage');
        if (tagSource.isPnf) appendMobileTag(container, 'PNF', 'pnf');
        if (tagSource.isEveryOtherDay) appendMobileTag(container, 'Co 2 dni');
        if (tagSource.isSharedPatient) appendMobileTag(container, 'Wsp.', 'shared');
        if (tagSource.isHydrotherapy) appendMobileTag(container, 'Hydroterapia', 'hydro');
        if (tagSource.treatmentEndDate) appendMobileTag(container, `Koniec ${formatDatePolish(tagSource.treatmentEndDate)}`);
        if (!container.children.length && fallbackLabel) appendMobileTag(container, fallbackLabel);
    };

    const getMobileTagSourceFromDisplayData = (
        displayData: ReturnType<typeof ScheduleLogic.getCellDisplayData>
    ): MobileTreatmentTagSource => ({
        isBreak: displayData.isBreak,
        isMassage: displayData.classes.includes('massage-text'),
        isPnf: displayData.classes.includes('pnf-text'),
        isEveryOtherDay: displayData.classes.includes('every-other-day-text'),
        isSharedPatient: displayData.classes.includes('shared-patient-cell'),
        isHydrotherapy: displayData.classes.includes('hydrotherapy-cell'),
        treatmentEndDate: displayData.treatmentEndDate,
        isAbsentToday: displayData.isAbsentToday,
    });

    const appendMobileInlineMeta = (
        container: HTMLElement,
        tagSource: MobileTreatmentTagSource,
        fallbackLabel = '30 min'
    ): void => {
        const meta = document.createElement('div');
        meta.className = 'mobile-schedule-meta cell-icon';
        appendMobileTreatmentTagsInline(meta, tagSource, fallbackLabel);
        container.appendChild(meta);
    };

    const calculateEmployeeTherapyCount = (employeeIndex: string): number => {
        if (!_appState?.scheduleCells) return 0;

        let count = 0;
        Object.values(_appState.scheduleCells).forEach((employeeCells) => {
            const cell = employeeCells?.[employeeIndex];
            if (!cell || cell.isBreak || cell.isHydrotherapy) return;

            if (cell.isSplit) {
                if (cell.content1 && cell.content1.trim()) count++;
                if (cell.content2 && cell.content2.trim()) count++;
                return;
            }

            if (cell.content && cell.content.trim()) count++;
        });

        return count;
    };

    const createMobileSlotPart = (
        timeString: string,
        selectedEmployeeIndex: string,
        text: string,
        classes: string[] = [],
        tagSource?: MobileTreatmentTagSource,
        fallbackLabel = '30 min'
    ): HTMLDivElement => {
        const part = document.createElement('div');
        part.className = 'mobile-schedule-patient editable-cell';
        part.setAttribute('data-time', timeString);
        part.setAttribute('data-employee-index', selectedEmployeeIndex);
        part.setAttribute('tabindex', '0');
        const label = document.createElement('span');
        label.className = 'mobile-schedule-patient-name';
        label.textContent = text || 'Wolny termin';
        part.appendChild(label);
        if (tagSource) appendMobileInlineMeta(part, tagSource, fallbackLabel);
        if (classes.length > 0) part.classList.add(...classes);
        if (!text) part.classList.add('empty-slot');
        return part;
    };

    const renderMobileView = (employeeIndices: string[]): void => {
        let mobileContainer = document.querySelector('.mobile-schedule-container') as HTMLDivElement | null;
        if (!mobileContainer) {
            mobileContainer = document.createElement('div');
            mobileContainer.className = 'mobile-schedule-container';
            const table = document.getElementById('mainScheduleTable');
            if (table && table.parentNode) {
                table.parentNode.insertBefore(mobileContainer, table);
            }
        }
        mobileContainer.innerHTML = '';
        mobileContainer.style.display = 'flex';

        const table = document.getElementById('mainScheduleTable') as HTMLTableElement | null;
        if (table) table.style.display = 'none';

        if (employeeIndices.length === 0) {
            mobileContainer.textContent = 'Brak danych pracownika do wyświetlenia.';
            return;
        }

        if (!_appState) return;

        let selectedEmployeeIndex = mobileContainer.dataset.selectedEmployee || employeeIndices[0];

        if (!employeeIndices.includes(selectedEmployeeIndex)) {
            selectedEmployeeIndex = employeeIndices[0];
        }
        mobileContainer.dataset.selectedEmployee = selectedEmployeeIndex;

        const currentTimeString = getCurrentTimeString();
        const therapyCount = calculateEmployeeTherapyCount(selectedEmployeeIndex);

        const statusBar = document.createElement('div');
        statusBar.className = 'mobile-schedule-status';

        const timeBadge = document.createElement('div');
        timeBadge.className = 'mobile-schedule-time';
        timeBadge.textContent = currentTimeString;
        statusBar.appendChild(timeBadge);

        const progressTrack = document.createElement('div');
        progressTrack.className = 'mobile-schedule-progress';
        const progressFill = document.createElement('span');
        const startMinutes = AppConfig.schedule.startHour * 60;
        const endMinutes = AppConfig.schedule.endHour * 60;
        const progress = ((timeToMinutes(currentTimeString) - startMinutes) / (endMinutes - startMinutes)) * 100;
        progressFill.style.width = `${Math.max(0, Math.min(100, progress))}%`;
        progressTrack.appendChild(progressFill);
        statusBar.appendChild(progressTrack);

        const countBadge = document.createElement('div');
        countBadge.className = 'mobile-schedule-count';
        countBadge.textContent = `Terapie: ${therapyCount}`;
        statusBar.appendChild(countBadge);

        mobileContainer.appendChild(statusBar);

        const controls = document.createElement('div');
        controls.className = 'mobile-schedule-controls';

        if (employeeIndices.length > 1) {
            const select = document.createElement('select');
            select.id = 'mobileEmployeeSelect';
            select.className = 'mobile-employee-select';
            select.setAttribute('aria-label', 'Wybierz pracownika');

            employeeIndices.forEach((empId) => {
                const option = document.createElement('option');
                option.value = empId;
                const empData = EmployeeManager.getById(empId);
                option.textContent = capitalizeFirstLetter(empData?.displayName || `Pracownik ${parseInt(empId) + 1}`);
                if (empId === selectedEmployeeIndex) {
                    option.selected = true;
                }
                select.appendChild(option);
            });

            select.addEventListener('change', (e) => {
                const newEmployeeId = (e.target as HTMLSelectElement).value;
                mobileContainer!.dataset.selectedEmployee = newEmployeeId;
                renderMobileView(employeeIndices);
            });

            controls.appendChild(select);
        } else {
            const employeeData = EmployeeManager.getById(selectedEmployeeIndex);
            const employeeLabel = document.createElement('div');
            employeeLabel.className = 'mobile-employee-static';
            employeeLabel.textContent = capitalizeFirstLetter(employeeData?.displayName || 'Pracownik');
            controls.appendChild(employeeLabel);
        }

        const jumpButton = document.createElement('button');
        jumpButton.type = 'button';
        jumpButton.className = 'mobile-now-button';
        jumpButton.textContent = 'Teraz';
        jumpButton.addEventListener('click', () => {
            mobileContainer?.querySelector<HTMLElement>('.mobile-schedule-slot.is-current')?.scrollIntoView({
                behavior: 'smooth',
                block: 'center',
            });
        });
        controls.appendChild(jumpButton);
        mobileContainer.appendChild(controls);

        const timeline = document.createElement('div');
        timeline.className = 'mobile-schedule-timeline';
        timeline.setAttribute('aria-label', 'Harmonogram dnia');

        for (let hour = AppConfig.schedule.startHour; hour <= AppConfig.schedule.endHour; hour++) {
            for (let minute = 0; minute < 60; minute += 30) {
                if (hour === AppConfig.schedule.endHour && minute === 30) continue;

                const timeString = `${hour}:${minute.toString().padStart(2, '0')}`;
                const cellData = _appState.scheduleCells[timeString]?.[selectedEmployeeIndex] || {};
                const displayData = ScheduleLogic.getCellDisplayData(cellData);

                const slot = document.createElement('article');
                slot.className = 'mobile-schedule-slot';
                slot.setAttribute('data-time', timeString);
                if (timeString === currentTimeString) slot.classList.add('is-current');
                if (timeToMinutes(timeString) < timeToMinutes(currentTimeString)) slot.classList.add('is-past');
                if (!displayData.text && !displayData.isSplit && !displayData.isBreak) slot.classList.add('is-empty');

                const hourCell = document.createElement('div');
                hourCell.className = 'mobile-schedule-hour';
                const hourText = document.createElement('span');
                hourText.textContent = timeString;
                hourCell.appendChild(hourText);
                if (timeString === currentTimeString) {
                    const nowLabel = document.createElement('span');
                    nowLabel.className = 'mobile-schedule-now';
                    nowLabel.textContent = 'Teraz';
                    hourCell.appendChild(nowLabel);
                }

                const card = document.createElement('div');
                card.className = 'mobile-schedule-card';

                if (displayData.isSplit) {
                    const splitWrapper = document.createElement('div');
                    splitWrapper.className = 'mobile-schedule-split split-cell-wrapper';
                    displayData.parts.forEach((part) => {
                        const partEl = createMobileSlotPart(
                            timeString,
                            selectedEmployeeIndex,
                            part.text,
                            part.classes,
                            part,
                            ''
                        );
                        splitWrapper.appendChild(partEl);
                    });
                    card.appendChild(splitWrapper);
                } else {
                    const patientEl = createMobileSlotPart(
                        timeString,
                        selectedEmployeeIndex,
                        displayData.text,
                        displayData.classes,
                        getMobileTagSourceFromDisplayData(displayData)
                    );
                    if (displayData.styles.backgroundColor) {
                        patientEl.style.backgroundColor = displayData.styles.backgroundColor;
                    }
                    applyPastTreatmentState(patientEl, cellData, timeString);
                    card.appendChild(patientEl);
                }

                slot.appendChild(hourCell);
                slot.appendChild(card);
                timeline.appendChild(slot);
            }
        }

        mobileContainer.appendChild(timeline);

        const currentCard = mobileContainer.querySelector('.mobile-schedule-slot.is-current') as HTMLElement;
        if (currentCard) {
            setTimeout(() => {
                currentCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }, 100);
        }
    };

    const renderTable = (): void => {
        const mainTable = document.getElementById('mainScheduleTable') as HTMLTableElement | null;
        if (!mainTable || !_appState) return;

        const isEditing = Boolean(document.querySelector('#mainScheduleTable [contenteditable="true"], .mobile-schedule-container [contenteditable="true"]'));
        if (isEditing) {
            _pendingRenderAfterEdit = true;
            return;
        }

        const isMobile = window.innerWidth <= 1024;

        let employeeIndices: string[] = [];
        let isSingleUserView = false;

        const currentUser = auth.currentUser;
        if (currentUser) {
            if (EmployeeManager.isUserAdmin(currentUser.uid)) {
                const allEmployees = EmployeeManager.getAll();
                employeeIndices = Object.keys(allEmployees)
                    .filter((id) => !allEmployees[id].isHidden)
                    .sort((a, b) => parseInt(a) - parseInt(b));
                isSingleUserView = false;
            } else {
                const employee = EmployeeManager.getEmployeeByUid(currentUser.uid);
                if (employee) {
                    employeeIndices.push(employee.id);
                    isSingleUserView = true;
                }
            }
        } else {
            const allEmployees = EmployeeManager.getAll();
            employeeIndices = Object.keys(allEmployees)
                .filter((id) => !allEmployees[id].isHidden)
                .sort((a, b) => parseInt(a) - parseInt(b));
            isSingleUserView = false;
        }

        if (isMobile) {
            renderMobileView(employeeIndices);
            _renderUpcomingLeavesBar();
            return;
        }

        const mobileContainer = document.querySelector('.mobile-schedule-container') as HTMLElement | null;
        if (mobileContainer) mobileContainer.style.display = 'none';
        mainTable.style.display = 'table';

        const tableHeaderRow = document.getElementById('tableHeaderRow') as HTMLTableRowElement | null;
        const tbody = mainTable.querySelector('tbody');

        if (!tableHeaderRow || !tbody) {
            console.error('Table header row or tbody not found, cannot render schedule.');
            _renderUpcomingLeavesBar();
            return;
        }

        tableHeaderRow.innerHTML = '';
        const thTime = document.createElement('th');
        thTime.textContent = 'Godz.';
        tableHeaderRow.appendChild(thTime);

        tbody.innerHTML = '';

        mainTable.classList.toggle('single-user-view', isSingleUserView);

        for (const i of employeeIndices) {
            const th = document.createElement('th');
            const employeeData = EmployeeManager.getById(i);
            const displayName = employeeData?.displayName || employeeData?.name || `Pracownik ${parseInt(i) + 1}`;
            const fullName = EmployeeManager.getFullNameById(i);
            const employeeNumber = (employeeData as { employeeNumber?: string })?.employeeNumber || '';

            th.setAttribute('data-employee-index', i);
            th.setAttribute('tabindex', '0');
            th.classList.add('employee-header');

            const span = document.createElement('span');
            span.textContent = capitalizeFirstLetter(displayName);

            // Sprawdź czy pracownik ma urlop dzisiaj i dodaj odpowiednią klasę
            const isOnLeave = _isEmployeeOnLeaveToday(displayName);
            if (isOnLeave) {
                span.classList.add('on-leave');
                th.classList.add('employee-on-leave');
            }

            th.appendChild(span);

            // Oblicz obciążenie pracownika (zajęte sloty / wszystkie sloty)
            // Określ zmianę na podstawie przypisania w harmonogramie zmian (Changes)
            // Kolumny 1-4 = ranna zmiana (7:00-14:30), Kolumny 5-7 = popołudniowa (10:30-17:00)
            const shiftFromChanges = _getEmployeeShiftFromChanges(i);
            const workloadData = _calculateEmployeeWorkload(i, shiftFromChanges);
            const workloadBar = document.createElement('div');
            workloadBar.className = 'workload-bar';

            const workloadFill = document.createElement('div');
            workloadFill.className = 'workload-fill';
            // Ogranicz szerokość do 100%, ale pozwól na wyświetlanie wartości > 100%
            workloadFill.style.width = `${Math.min(workloadData.percentage, 100)}%`;

            // Ustaw kolor w zależności od obciążenia
            if (workloadData.percentage > 100) {
                workloadFill.classList.add('overload'); // ponad normę
            } else if (workloadData.percentage >= 80) {
                workloadFill.classList.add('high');
            } else if (workloadData.percentage >= 50) {
                workloadFill.classList.add('medium');
            } else {
                workloadFill.classList.add('low');
            }

            workloadBar.appendChild(workloadFill);
            th.appendChild(workloadBar);

            th.dataset.fullName = fullName;
            th.dataset.employeeNumber = employeeNumber;
            // Zapisz dane workload do dataset dla tooltipa
            th.dataset.workloadFilled = String(workloadData.filled);
            th.dataset.workloadTotal = String(workloadData.total);
            th.dataset.workloadPercentage = String(workloadData.percentage);
            tableHeaderRow.appendChild(th);

            th.addEventListener('mouseover', _showEmployeeTooltip);
            th.addEventListener('mouseout', _hideEmployeeTooltip);
        }

        _renderEmployeeStationOverlays();

        for (let hour = AppConfig.schedule.startHour; hour <= AppConfig.schedule.endHour; hour++) {
            for (let minute = 0; minute < 60; minute += 30) {
                if (hour === AppConfig.schedule.endHour && minute === 30) continue;
                const tr = tbody.insertRow();
                const timeString = `${hour}:${minute.toString().padStart(2, '0')}`;
                tr.insertCell().textContent = timeString;

                for (const i of employeeIndices) {
                    const cell = tr.insertCell();
                    const cellData = _appState!.scheduleCells[timeString]?.[i] || {};
                    cell.setAttribute('data-time', timeString);
                    cell.setAttribute('data-employee-index', i);
                    applyCellDataToDom(cell, cellData);
                    applyPastTreatmentState(cell, cellData, timeString);
                    cell.setAttribute('draggable', 'true');
                    cell.setAttribute('tabindex', '0');
                }
            }
        }
        refreshAllRowHeights();

        if (_currentTimeInterval) {
            clearInterval(_currentTimeInterval);
        }

        _currentTimeInterval = setInterval(() => {
            const now = new Date();
            const hours = now.getHours();
            const minutes = now.getMinutes();
            const roundedMinutes = minutes < 30 ? '00' : '30';
            const currentTimeString = `${hours}:${roundedMinutes}`;

            document.querySelectorAll('#mainScheduleTable tbody tr.current-time-row').forEach((row) => {
                row.classList.remove('current-time-row');
            });

            const allTimeCells = document.querySelectorAll('#mainScheduleTable tbody td:first-child');
            for (const cell of allTimeCells) {
                if ((cell as HTMLTableCellElement).textContent?.trim() === currentTimeString) {
                    cell.parentElement?.classList.add('current-time-row');
                    break;
                }
            }

            refreshPastTreatmentStates();
            _renderUpcomingLeavesBar();
        }, 60000);

        _renderUpcomingLeavesBar();
        updatePatientCount();
    };

    const updatePatientCount = (): void => {
        const patientCountElement = document.getElementById('patientCount');
        if (!patientCountElement || !_appState) return;

        const mobileContainer = document.querySelector<HTMLElement>('.mobile-schedule-container');
        const selectedEmployeeIndex = mobileContainer && mobileContainer.style.display !== 'none'
            ? mobileContainer.dataset.selectedEmployee
            : null;
        const therapyCount = selectedEmployeeIndex
            ? calculateEmployeeTherapyCount(selectedEmployeeIndex)
            : ScheduleLogic.calculatePatientCount(_appState.scheduleCells);
        patientCountElement.textContent = `Terapie: ${therapyCount}`;
    };

    const flushPendingRenderIfIdle = (): void => {
        if (!_pendingRenderAfterEdit) return;
        const isEditing = Boolean(document.querySelector('#mainScheduleTable [contenteditable="true"], .mobile-schedule-container [contenteditable="true"]'));
        if (!isEditing) {
            _pendingRenderAfterEdit = false;
            renderTable();
        }
    };

    const destroy = (): void => {
        if (_currentTimeInterval) {
            clearInterval(_currentTimeInterval);
            _currentTimeInterval = null;
        }
        if (_stationOverlayInterval) {
            clearInterval(_stationOverlayInterval);
            _stationOverlayInterval = null;
        }
        if (_stationsUnsubscribe) {
            _stationsUnsubscribe();
            _stationsUnsubscribe = null;
        }
        if (_leavesUnsubscribe) {
            _leavesUnsubscribe();
            _leavesUnsubscribe = null;
        }
        if (_upcomingLeavesResizeObserver) {
            _upcomingLeavesResizeObserver.disconnect();
            _upcomingLeavesResizeObserver = null;
        }
        if (_upcomingLeavesRafId !== null && typeof cancelAnimationFrame === 'function') {
            cancelAnimationFrame(_upcomingLeavesRafId);
            _upcomingLeavesRafId = null;
        }
        if (_resizeHandler) {
            window.removeEventListener('resize', _resizeHandler);
            _resizeHandler = null;
        }
        _employeeStationOverlays = {};
        if (_employeeTooltip) {
            _employeeTooltip.remove();
            _employeeTooltip = null;
        }
        _leavesData = {};
        _leavesLoaded = false;
        _lastUpcomingLeavesSignature = '';
        _pendingRenderAfterEdit = false;
    };

    return {
        initialize,
        render: renderTable,
        flushPendingRenderIfIdle,
        getElementText,
        applyCellDataToDom,
        updatePatientCount,
        syncUpcomingLeavesMarquee,
        destroy,
    };
})();

export const applyCellDataToDom = ScheduleUI.applyCellDataToDom;
