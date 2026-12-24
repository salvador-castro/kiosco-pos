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

  /**
   * QR code (GS ( k, model 2, error correction M). `modulo` is the dot size of each
   * square (1–16). Data is ASCII (the fiscal QR is a URL with base64).
   */
  qr(datos: string, modulo: number): this {
    const bytes = [...datos].map((c) => c.charCodeAt(0) & 0x7f)
    const largoDatos = bytes.length + 3
    const k = (...b: number[]) => this.bytes.push(GS, 0x28, 0x6b, ...b)
    k(0x04, 0x00, 0x31, 0x41, 0x32, 0x00) // model 2
    k(0x03, 0x00, 0x31, 0x43, Math.min(Math.max(modulo, 1), 16)) // module size
    k(0x03, 0x00, 0x31, 0x45, 0x31) // error correction M
    k(largoDatos & 0xff, largoDatos >> 8, 0x31, 0x50, 0x30, ...bytes) // store
    k(0x03, 0x00, 0x31, 0x51, 0x30) // print
    return this
  }

  build(): Uint8Array {
    return Uint8Array.from(this.bytes)
  }
}
