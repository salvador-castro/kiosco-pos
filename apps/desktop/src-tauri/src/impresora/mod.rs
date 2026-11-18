//! Thermal printer output. The ESC/POS bytes are built in TypeScript (src/impresion) and
//! sent here as-is.
//!
//! Fase 1: Windows printers in RAW mode through the spooler (the printer's own driver
//! must be installed). Other platforms get a clear error and the UI offers the preview.
//! COM / TCP 9100 (and CUPS raw on Linux/macOS) are future improvements.

#[cfg(windows)]
mod windows;

use crate::db::commands::blocking;

/// A ticket is a few KB; anything far bigger is a bug (or a misuse of the command).
const MAX_BYTES: usize = 256 * 1024;

#[derive(Debug, thiserror::Error)]
pub enum ImpresoraError {
    /// Only built by the non-Windows stub.
    #[cfg_attr(windows, allow(dead_code))]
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

#[cfg(not(windows))]
const NO_SOPORTADO: &str =
    "La impresión directa solo está disponible en Windows. Usá la vista previa del ticket.";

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
    #[cfg(not(windows))]
    Err(ImpresoraError::NoSoportado(NO_SOPORTADO))
}

/// Sends `bytes` to `impresora` as a RAW job named `documento`.
pub fn imprimir(impresora: &str, bytes: &[u8], documento: &str) -> Result<(), ImpresoraError> {
    validar(impresora, bytes)?;
    #[cfg(windows)]
    return windows::imprimir_raw(impresora, bytes, documento);
    #[cfg(not(windows))]
    {
        let _ = documento;
        Err(ImpresoraError::NoSoportado(NO_SOPORTADO))
    }
}

async fn en_hilo<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, ImpresoraError> + Send + 'static,
) -> Result<T, ImpresoraError> {
    // The spooler calls can block for a while: keep them off the UI thread.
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

    #[cfg(not(windows))]
    #[test]
    fn fuera_de_windows_devuelve_error_claro() {
        let e = imprimir("EPSON", b"\x1b@", "t").unwrap_err();
        assert!(e.to_string().contains("solo está disponible en Windows"));
        assert!(listar().is_err());
    }
}
