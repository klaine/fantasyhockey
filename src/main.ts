import './style.css';
import { getControllerRoomFromLocation } from './controller/protocol';

function showFatalError(err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  const loading = document.getElementById('loading-screen');
  if (loading) {
    loading.classList.remove('hidden');
    loading.innerHTML = '';
    const box = document.createElement('div');
    box.style.cssText =
      'max-width:460px;padding:24px 28px;border-radius:16px;background:rgba(10,18,34,0.92);border:1px solid rgba(255,120,120,0.45);text-align:center;color:#eaf4ff;font-family:system-ui,sans-serif;';
    const title = document.createElement('h2');
    title.style.cssText = 'margin:0 0 10px;font-size:1.2rem;color:#ff8a8a;';
    title.textContent = 'Could not start Korvatunturi Clash';
    const desc = document.createElement('p');
    desc.style.cssText = 'margin:0 0 18px;font-size:0.9rem;line-height:1.45;opacity:0.9;';
    desc.textContent = message || 'WebGL or asset loading failed. Please check your connection and try again.';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Retry';
    btn.style.cssText =
      'padding:10px 22px;border-radius:10px;border:none;background:#4fd1ff;color:#061221;font-weight:700;cursor:pointer;';
    btn.addEventListener('click', () => window.location.reload());
    box.append(title, desc, btn);
    loading.appendChild(box);
  }
  console.error('Korvatunturi Clash startup failed:', err);
}

async function bootstrap(): Promise<void> {
  const controllerRoom = getControllerRoomFromLocation();
  if (controllerRoom) {
    // Lightweight phone gamepad mode — skips Three.js & 3D model loading completely!
    const { mountPhoneController } = await import('./controller/PhoneControllerApp');
    mountPhoneController(controllerRoom);
    return;
  }

  const { bootstrapDesktop } = await import('./desktopBootstrap');
  await bootstrapDesktop();
}

void bootstrap().catch(showFatalError);

const isLocalDev =
  window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
if (!isLocalDev && 'serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
      // Non-fatal if browser blocks SW registration
    });
  });
}
