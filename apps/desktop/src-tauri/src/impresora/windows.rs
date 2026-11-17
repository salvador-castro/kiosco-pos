//! Windows spooler, RAW datatype: the bytes bypass the driver's rendering and reach the
//! printer untouched (the usual way to drive ESC/POS printers installed with a driver).

use super::ImpresoraError;
use std::ptr;
use windows_sys::Win32::Foundation::GetLastError;
use windows_sys::Win32::Graphics::Printing::{
    ClosePrinter, DOC_INFO_1W, EndDocPrinter, EndPagePrinter, EnumPrintersW, OpenPrinterW,
    PRINTER_ENUM_CONNECTIONS, PRINTER_ENUM_LOCAL, PRINTER_HANDLE, PRINTER_INFO_4W,
    StartDocPrinterW, StartPagePrinter, WritePrinter,
};

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn error(paso: &str) -> ImpresoraError {
    // SAFETY: reads the calling thread's last-error value.
    let codigo = unsafe { GetLastError() };
    ImpresoraError::Sistema(format!("{paso} falló (error de Windows {codigo})"))
}

/// Reads a NUL-terminated UTF-16 string.
///
/// SAFETY: `p` must be null or point to a valid NUL-terminated UTF-16 buffer.
unsafe fn leer_wide(p: *const u16) -> String {
    if p.is_null() {
        return String::new();
    }
    let mut len = 0;
    // SAFETY: guaranteed NUL-terminated by the caller.
    while unsafe { *p.add(len) } != 0 {
        len += 1;
    }
    // SAFETY: `len` elements were just read from `p`.
    String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(p, len) })
}

pub fn listar() -> Result<Vec<String>, ImpresoraError> {
    let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
    let (mut necesario, mut cantidad) = (0u32, 0u32);
    // First call only asks for the buffer size (it "fails" with ERROR_INSUFFICIENT_BUFFER).
    // SAFETY: null buffer with size 0 is the documented way to query the needed size.
    unsafe {
        EnumPrintersW(
            flags,
            ptr::null(),
            4,
            ptr::null_mut(),
            0,
            &mut necesario,
            &mut cantidad,
        )
    };
    if necesario == 0 {
        return Ok(Vec::new());
    }
    // u64 backing keeps the buffer aligned for PRINTER_INFO_4W.
    let mut buffer = vec![0u64; (necesario as usize).div_ceil(8)];
    // SAFETY: the buffer has at least `necesario` bytes.
    let ok = unsafe {
        EnumPrintersW(
            flags,
            ptr::null(),
            4,
            buffer.as_mut_ptr().cast(),
            necesario,
            &mut necesario,
            &mut cantidad,
        )
    };
    if ok == 0 {
        return Err(error("Listar impresoras"));
    }
    let infos = buffer.as_ptr().cast::<PRINTER_INFO_4W>();
    let mut nombres = (0..cantidad as usize)
        // SAFETY: EnumPrintersW wrote `cantidad` PRINTER_INFO_4W at the start of the buffer,
        // and their strings live in the same buffer.
        .map(|i| unsafe { leer_wide((*infos.add(i)).pPrinterName) })
        .filter(|n| !n.is_empty())
        .collect::<Vec<_>>();
    nombres.sort();
    nombres.dedup();
    Ok(nombres)
}

/// Closes the printer handle on every exit path.
struct Impresora(PRINTER_HANDLE);

impl Drop for Impresora {
    fn drop(&mut self) {
        // SAFETY: the handle came from a successful OpenPrinterW.
        unsafe { ClosePrinter(self.0) };
    }
}

pub fn imprimir_raw(nombre: &str, bytes: &[u8], documento: &str) -> Result<(), ImpresoraError> {
    let nombre_w = wide(nombre);
    let mut handle = PRINTER_HANDLE {
        Value: ptr::null_mut(),
    };
    // SAFETY: valid NUL-terminated name, out-pointer to a local handle, default access.
    if unsafe { OpenPrinterW(nombre_w.as_ptr(), &mut handle, ptr::null()) } == 0 {
        return Err(ImpresoraError::Sistema(format!(
            "No se encontró la impresora \"{nombre}\" (¿está instalada y encendida?)"
        )));
    }
    let impresora = Impresora(handle);

    let mut doc_w = wide(documento);
    let mut raw_w = wide("RAW");
    let info = DOC_INFO_1W {
        pDocName: doc_w.as_mut_ptr(),
        pOutputFile: ptr::null_mut(),
        pDatatype: raw_w.as_mut_ptr(),
    };
    // SAFETY: open handle; `info` and its strings outlive the call.
    if unsafe { StartDocPrinterW(impresora.0, 1, &info) } == 0 {
        return Err(error("Iniciar el trabajo de impresión"));
    }
    let resultado = (|| {
        // SAFETY: a document is open on this handle.
        if unsafe { StartPagePrinter(impresora.0) } == 0 {
            return Err(error("Iniciar la página"));
        }
        let mut escritos = 0u32;
        // SAFETY: `bytes` is valid for `len` bytes; `escritos` is a local out-param.
        let ok = unsafe {
            WritePrinter(
                impresora.0,
                bytes.as_ptr().cast(),
                bytes.len() as u32,
                &mut escritos,
            )
        };
        // SAFETY: a page is open on this handle.
        unsafe { EndPagePrinter(impresora.0) };
        if ok == 0 {
            return Err(error("Enviar a la impresora"));
        }
        if escritos as usize != bytes.len() {
            return Err(ImpresoraError::Sistema(format!(
                "La impresora recibió {escritos} de {} bytes",
                bytes.len()
            )));
        }
        Ok(())
    })();
    // SAFETY: a document is open on this handle (always end it, even after an error).
    unsafe { EndDocPrinter(impresora.0) };
    resultado
}
