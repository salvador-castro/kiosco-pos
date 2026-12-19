//! Thermal printer output. The ESC/POS bytes are built in TypeScript (src/impresion) and
//! sent here as-is.
//!
//! Windows: RAW mode through the spooler (the printer's own driver must be installed).
//! Linux / macOS: a CUPS raw queue (`lp -o raw`). Other platforms get a clear error and
//! the UI offers the preview. COM / TCP 9100 are future improvements.

#[cfg(unix)]
mod cups;
#[cfg(windows)]
mod windows;

use crate::db::commands::blocking;

/// A ticket is a few KB; anything far bigger is a bug (or a misuse of the command).
const MAX_BYTES: usize = 256 * 1024;

#[derive(Debug, thiserror::Error)]
pub enum ImpresoraError {
    /// Only built by the stub for platforms without a backend.
    #[cfg_attr(any(windows, unix), allow(dead_code))]
    #[error("{0}")]
    NoSoportado(&'static str),
    #[error("{0}")]
    Invalido(String),
    #[error("{0}")]
    Sistema(String),
}

impl serde::Serialize for ImpresoraError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

#[cfg(not(any(windows, unix)))]
const NO_SOPORTADO: &str =
    "La impresión directa no está disponible en este sistema. Usá la vista previa del ticket.";

fn validar(impresora: &str, bytes: &[u8]) -> Result<(), ImpresoraError> {
    if impresora.trim().is_empty() {
        return Err(ImpresoraError::Invalido(
            "No hay una impresora configurada (Ajustes → Impresora)".into(),
        ));
    }
    if bytes.is_empty() || bytes.len() > MAX_BYTES {
        return Err(ImpresoraError::Invalido(format!(
            "Datos de impresión inválidos ({} bytes)",
            bytes.len()
        )));
    }
    Ok(())
}

/// Installed printers (local and network connections).
pub fn listar() -> Result<Vec<String>, ImpresoraError> {
    #[cfg(windows)]
    return windows::listar();
    #[cfg(unix)]
    return cups::listar();
    #[cfg(not(any(windows, unix)))]
    Err(ImpresoraError::NoSoportado(NO_SOPORTADO))
}

/// Sends `bytes` to `impresora` as a RAW job named `documento`.
pub fn imprimir(impresora: &str, bytes: &[u8], documento: &str) -> Result<(), ImpresoraError> {
    validar(impresora, bytes)?;
    #[cfg(windows)]
    return windows::imprimir_raw(impresora, bytes, documento);
    #[cfg(unix)]
    return cups::imprimir_raw(impresora, bytes, documento);
    #[cfg(not(any(windows, unix)))]
    {
        let _ = documento;
        Err(ImpresoraError::NoSoportado(NO_SOPORTADO))
    }
}

async fn en_hilo<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, ImpresoraError> + Send + 'static,
) -> Result<T, ImpresoraError> {
    // Spooler calls and `lp` can block for a while: keep them off the UI thread.
    blocking(move || Ok(f()))
        .await
        .map_err(|e| ImpresoraError::Sistema(e.to_string()))?
}

#[tauri::command]
pub async fn impresoras_listar() -> Result<Vec<String>, ImpresoraError> {
    en_hilo(listar).await
}

#[tauri::command]
pub async fn imprimir_raw(
    impresora: String,
    bytes: Vec<u8>,
    documento: Option<String>,
) -> Result<(), ImpresoraError> {
    en_hilo(move || {
        imprimir(
            &impresora,
            &bytes,
            documento.as_deref().unwrap_or("Ticket Kiosco POS"),
        )
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn valida_impresora_y_tamanio() {
        assert!(matches!(
            imprimir("", b"x", "t"),
            Err(ImpresoraError::Invalido(_))
        ));
        assert!(matches!(
            imprimir("EPSON", b"", "t"),
            Err(ImpresoraError::Invalido(_))
        ));
        let grande = vec![0u8; MAX_BYTES + 1];
        assert!(matches!(
            imprimir("EPSON", &grande, "t"),
            Err(ImpresoraError::Invalido(_))
        ));
    }
}
