/**
 * Minimal ESC/POS command builder (Epson-compatible thermal printers).
 * Only what the ticket needs; bytes are sent as-is by the Rust RAW command.
 */
import { codificar, ESC_T, type PaginaCodigos } from './codificacion'

const ESC = 0x1b
const GS = 0x1d
const LF = 0x0a

export type Alineacion = 'izq' | 'centro' | 'der'
const ALINEACION: Record<Alineacion, number> = { izq: 0, centro: 1, der: 2 }

export class EscPos {
  private readonly bytes: number[] = []

  constructor(private readonly pagina: PaginaCodigos) {}

  /** ESC @ (reset) + code page. */
  inicializar(): this {
    this.bytes.push(ESC, 0x40, ESC, 0x74, ESC_T[this.pagina])
    return this
  }

  alinear(a: Alineacion): this {
    this.bytes.push(ESC, 0x61, ALINEACION[a])
    return this
  }

  negrita(on: boolean): this {
    this.bytes.push(ESC, 0x45, on ? 1 : 0)
    return this
  }

  /** GS ! n: double width and height (halves the characters per line). */
  grande(on: boolean): this {
    this.bytes.push(GS, 0x21, on ? 0x11 : 0x00)
    return this
  }

  texto(t: string): this {
    this.bytes.push(...codificar(t, this.pagina))
    return this
  }

  linea(t = ''): this {
    return this.texto(t).avanzar(1)
  }

  avanzar(lineas: number): this {
    for (let i = 0; i < lineas; i++) this.bytes.push(LF)
    return this
  }

  /** GS V 66 n: feed n dots and partial cut (clears the tear bar on most printers). */
  cortar(): this {
    this.bytes.push(GS, 0x56, 0x42, 0x03)
    return this
  }

  /** ESC p m t1 t2: kick pin 2 for 50 ms on / 500 ms off (standard cash drawer). */
  abrirCajon(): this {
    this.bytes.push(ESC, 0x70, 0x00, 0x19, 0xfa)
    return this
  }

  build(): Uint8Array {
    return Uint8Array.from(this.bytes)
  }
}
