import './style.css';
import { getControllerRoomFromLocation } from './controller/protocol';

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

void bootstrap();
