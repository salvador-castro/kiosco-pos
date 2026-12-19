//! CUPS (Linux / macOS), raw mode: `lp -o raw` hands the bytes to the queue's backend
//! untouched, so the same ESC/POS that goes through the Windows spooler reaches the printer.
//! The queue is created once by the user (`lpadmin -p <name> -E -v <uri> -m raw`).

use super::ImpresoraError;
use std::io::{ErrorKind, Write};
use std::process::{Command, Output, Stdio};

fn comando(programa: &str) -> Command {
    let mut c = Command::new(programa);
    // English messages, so stderr can be matched regardless of the user's locale.
    c.env("LC_ALL", "C");
    c
}

fn no_encontrado(e: std::io::Error, programa: &str) -> ImpresoraError {
    if e.kind() == ErrorKind::NotFound {
        ImpresoraError::Sistema(format!(
            "No se encontró `{programa}`: instalá CUPS (en Ubuntu, `sudo apt install cups`)"
        ))
    } else {
        ImpresoraError::Sistema(format!("No se pudo ejecutar `{programa}`: {e}"))
    }
}

fn stderr(salida: &Output) -> String {
    String::from_utf8_lossy(&salida.stderr).trim().to_string()
}

/// Queue names from `lpstat -e` (one per line).
fn parsear_lpstat(stdout: &str) -> Vec<String> {
    let mut nombres = stdout
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(String::from)
        .collect::<Vec<_>>();
    nombres.sort();
    nombres.dedup();
    nombres
}

pub fn listar() -> Result<Vec<String>, ImpresoraError> {
    let salida = comando("lpstat")
        .arg("-e")
        .output()
        .map_err(|e| no_encontrado(e, "lpstat"))?;
    if !salida.status.success() {
        let error = stderr(&salida);
        // Older CUPS exits with an error when no queue exists.
        if error.contains("No destinations") {
            return Ok(Vec::new());
        }
        return Err(ImpresoraError::Sistema(format!(
            "No se pudieron listar las impresoras de CUPS: {error}"
        )));
    }
    Ok(parsear_lpstat(&String::from_utf8_lossy(&salida.stdout)))
}

pub fn imprimir_raw(nombre: &str, bytes: &[u8], documento: &str) -> Result<(), ImpresoraError> {
    let mut hijo = comando("lp")
        .args(["-d", nombre, "-t", documento, "-o", "raw"])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| no_encontrado(e, "lp"))?;
    let escritura = hijo.stdin.take().expect("stdin is piped").write_all(bytes);
    // With no file argument `lp` reads stdin to EOF; the pipe closed when the handle
    // above was dropped.
    let salida = hijo
        .wait_with_output()
        .map_err(|e| ImpresoraError::Sistema(format!("`lp` no terminó bien: {e}")))?;
    if !salida.status.success() {
        let error = stderr(&salida);
        // Linux says "does not exist"; macOS, "No such file or directory".
        return Err(ImpresoraError::Sistema(
            if error.contains("does not exist") || error.contains("No such file") {
                format!("No existe la impresora \"{nombre}\" en CUPS (mirá `lpstat -e`)")
            } else {
                format!("CUPS rechazó la impresión en \"{nombre}\": {error}")
            },
        ));
    }
    escritura.map_err(|e| ImpresoraError::Sistema(format!("No se pudo enviar a `lp`: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parsea_colas_de_lpstat() {
        assert_eq!(
            parsear_lpstat("Termica\n  PDF \n\nTermica\nEPSON_TM\n"),
            vec!["EPSON_TM", "PDF", "Termica"]
        );
        assert!(parsear_lpstat("").is_empty());
    }
}
