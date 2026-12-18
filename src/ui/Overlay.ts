import type { CameraPresetId, QualityLevel } from '../config/settings';

export interface OverlayCallbacks {
  onPresetSelect: (preset: CameraPresetId) => void;
  onAuroraChange: (value: number) => void;
  onSnowChange: (value: number) => void;
  onAutoOrbitToggle: (enabled: boolean) => void;
  onQualityChange: (level: QualityLevel) => void;
}

export class Overlay {
  private readonly loadingEl: HTMLElement | null;

  constructor(callbacks: OverlayCallbacks) {
    this.loadingEl = document.getElementById('loading-screen');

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
    toggleBtn?.addEventListener('click', () => {
      panel?.classList.toggle('collapsed');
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
    const qButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.q-btn'));
    qButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const level = btn.dataset.quality as QualityLevel | undefined;
        if (!level) return;
        qButtons.forEach((b) => b.classList.toggle('active', b === btn));
        callbacks.onQualityChange(level);
      });
    });
  }

  public hideLoading(): void {
    this.loadingEl?.classList.add('hidden');
  }
}
