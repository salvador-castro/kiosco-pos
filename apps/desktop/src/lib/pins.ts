import { invoke } from '@tauri-apps/api/core'
import type { PinService } from '@/db/repos/comun'

/** bcrypt runs in Rust; `pin_verificar` reads the stored hash itself. */
export const tauriPins: PinService = {
  hash: (pin) => invoke<string>('pin_hash', { pin }),
  verificar: (perfilId, pin) => invoke<boolean>('pin_verificar', { perfilId, pin }),
}
