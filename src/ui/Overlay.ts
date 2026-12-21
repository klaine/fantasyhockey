import type { CameraPresetId, QualityLevel } from '../config/settings';
import type { ArenaThemeId } from '../world/ArenaThemes';

export type ArenaThemeMode = 'auto' | ArenaThemeId;

export interface OverlayCallbacks {
  onPresetSelect: (preset: CameraPresetId) => void;
  onTimeOfDayChange: (value: number) => void;
  onAuroraChange: (value: number) => void;
  onSnowChange: (value: number) => void;
  onAutoOrbitToggle: (enabled: boolean) => void;
  onQualityChange: (level: QualityLevel) => void;
  onArenaThemeChange: (mode: ArenaThemeMode) => void;
}

export class Overlay {
  private readonly loadingEl: HTMLElement | null;
  private readonly loadingFillEl: HTMLElement | null;
  private readonly loadingStatusEl: HTMLElement | null;
  private readonly gpuEl: HTMLElement | null;
  private readonly fpsEl: HTMLElement | null;
  private readonly qButtons: HTMLButtonElement[];
  private fpsToastEl: HTMLElement | null = null;
  private fpsToastDismissed = false;

  constructor(callbacks: OverlayCallbacks) {
    this.loadingEl = document.getElementById('loading-screen');
    this.loadingFillEl = document.getElementById('loading-bar-fill');
    this.loadingStatusEl = document.getElementById('loading-status');
    this.gpuEl = document.getElementById('perf-gpu');
    this.fpsEl = document.getElementById('perf-fps');

    // Camera preset pills
    const camButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.cam-btn'));
    camButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = btn.dataset.preset as CameraPresetId | undefined;
        if (!preset) return;
        camButtons.forEach((b) => b.classList.toggle('active', b === btn));
        callbacks.onPresetSelect(preset);
      });
    });

    // Collapsible atmosphere panel (collapsed by default on narrow screens)
    const panel = document.getElementById('controls-panel');
    const toggleBtn = document.getElementById('controls-toggle');
    if (panel && window.innerWidth < 768) {
      panel.classList.add('collapsed');
    }
    const syncExpanded = () => {
      toggleBtn?.setAttribute('aria-expanded', String(!panel?.classList.contains('collapsed')));
    };
    syncExpanded();
    toggleBtn?.addEventListener('click', () => {
      panel?.classList.toggle('collapsed');
      syncExpanded();
    });

    // Time of Day slider (0 = Arctic Dusk, 0.5 = Blue Hour, 1 = Polar Night)
    const timeSlider = document.getElementById('time-slider') as HTMLInputElement | null;
    const timeLabel = document.getElementById('time-label');
    const formatTimeLabel = (val: number) => {
      if (val < 0.28) return 'Arctic Dusk';
      if (val < 0.68) return 'Blue Hour';
      return 'Polar Night';
    };
    timeSlider?.addEventListener('input', () => {
      const val = parseFloat(timeSlider.value);
      if (timeLabel) timeLabel.textContent = formatTimeLabel(val);
      callbacks.onTimeOfDayChange(val);
    });

    // Aurora slider
    const auroraSlider = document.getElementById('aurora-slider') as HTMLInputElement | null;
    auroraSlider?.addEventListener('input', () => {
      callbacks.onAuroraChange(parseFloat(auroraSlider.value));
    });

    // Snowfall slider
    const snowSlider = document.getElementById('snow-slider') as HTMLInputElement | null;
    snowSlider?.addEventListener('input', () => {
      callbacks.onSnowChange(parseFloat(snowSlider.value));
    });

    // Auto-Orbit toggle
    let orbitOn = false;
    const orbitBtn = document.getElementById('orbit-toggle');
    orbitBtn?.addEventListener('click', () => {
      orbitOn = !orbitOn;
      orbitBtn.textContent = orbitOn ? 'On' : 'Off';
      orbitBtn.classList.toggle('active', orbitOn);
      callbacks.onAutoOrbitToggle(orbitOn);
    });

    // Quality buttons
    this.qButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.q-btn'));
    this.qButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const level = btn.dataset.quality as QualityLevel | undefined;
        if (!level) return;
        this.setQualityUI(level);
        callbacks.onQualityChange(level);
      });
    });

    // Arena theme selector buttons
    const arenaButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.a-btn'));
    arenaButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.arena as ArenaThemeMode | undefined;
        if (!mode) return;
        arenaButtons.forEach((b) => b.classList.toggle('active', b === btn));
        callbacks.onArenaThemeChange(mode);
      });
    });
  }

  public setQualityUI(level: QualityLevel): void {
    this.qButtons.forEach((b) => b.classList.toggle('active', b.dataset.quality === level));
  }

  public setRendererInfo(name: string): void {
    if (this.gpuEl) {
      this.gpuEl.textContent = name;
    }
  }

  public setPerfStats(fps: number): void {
    if (this.fpsEl) {
      this.fpsEl.textContent = `${Math.round(fps)} fps`;
    }
  }

  public setLoadingProgress(fraction: number, statusText?: string): void {
    const pct = Math.max(4, Math.min(100, Math.round(fraction * 100)));
    if (this.loadingFillEl) {
      this.loadingFillEl.classList.add('determinate');
      this.loadingFillEl.style.width = `${pct}%`;
    }
    if (this.loadingStatusEl && statusText) {
      this.loadingStatusEl.textContent = statusText;
    }
  }

  public showLowQualitySuggestion(onSwitchLow: () => void): void {
    if (this.fpsToastDismissed || this.fpsToastEl) return;
    const toast = document.createElement('div');
    toast.className = 'perf-toast';
    toast.setAttribute('role', 'status');
    const msg = document.createElement('span');
    msg.textContent = 'Slow FPS?';
    const act = document.createElement('button');
    act.type = 'button';
    act.className = 'perf-toast-btn';
    act.textContent = 'Use Low';
    act.addEventListener('click', () => {
      this.fpsToastDismissed = true;
      onSwitchLow();
      toast.remove();
      this.fpsToastEl = null;
    });
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'perf-toast-x';
    close.setAttribute('aria-label', 'Dismiss performance tip');
    close.textContent = '✕';
    close.addEventListener('click', () => {
      this.fpsToastDismissed = true;
      toast.remove();
      this.fpsToastEl = null;
    });
    toast.append(msg, act, close);
    document.getElementById('app')?.appendChild(toast);
    this.fpsToastEl = toast;
  }

  public hideLoading(): void {
    this.loadingEl?.classList.add('hidden');
  }
}
