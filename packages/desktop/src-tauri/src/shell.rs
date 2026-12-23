//! Finder opens apps with a bare PATH, where `claude` and `codex` are not.
//! The person's shell knows the real one.

use std::{
    io::Read,
    path::PathBuf,
    process::{Command, Stdio},
    sync::{mpsc, OnceLock},
    thread,
    time::Duration,
};

/// A shell that takes longer is waiting for something.
const PATIENCE: Duration = Duration::from_secs(5);
/// Profiles print things: ours is the line with this.
const MARK: &str = "__FREDO_PATH__";

/// The PATH for the hub and the agents. Asks the shell once.
pub fn path() -> &'static str {
    static PATH: OnceLock<String> = OnceLock::new();
    PATH.get_or_init(|| {
        let given = std::env::var("PATH").unwrap_or_default();
        if cfg!(windows) {
            return given;
        }
        let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
        with_usual(ask(&shell, PATIENCE).unwrap_or(given))
    })
}

fn ask(shell: &str, patience: Duration) -> Option<String> {
    let mut child = Command::new(shell)
        .args(["-ilc", &format!("printf '\\n%s%s\\n' {MARK} \"$PATH\"")])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut stdout = child.stdout.take()?;
    let (send, said) = mpsc::channel();
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = stdout.read_to_end(&mut bytes);
        let _ = send.send(String::from_utf8_lossy(&bytes).into_owned());
    });
    let said = said.recv_timeout(patience);
    let _ = child.kill();
    let _ = child.wait();
    let path = said.ok()?.lines().find_map(|l| l.strip_prefix(MARK).map(str::to_owned))?;
    (!path.is_empty()).then_some(path)
}

/// The usual places last, in case the shell did not say. ChatGPT brings its own Codex.
fn with_usual(path: String) -> String {
    let home = std::env::var("HOME").unwrap_or_default();
    let usual = [
        format!("{home}/.local/bin"),
        "/opt/homebrew/bin".into(),
        "/usr/local/bin".into(),
        "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin".into(),
    ];
    let mut all: Vec<PathBuf> = std::env::split_paths(&path).collect();
    for dir in usual.map(PathBuf::from) {
        if !all.contains(&dir) {
            all.push(dir);
        }
    }
    std::env::join_paths(all).ok().and_then(|p| p.into_string().ok()).unwrap_or(path)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn asks_the_shell_and_does_not_wait_forever() {
        assert!(ask("/bin/sh", PATIENCE).unwrap().contains("/bin"));
        assert_eq!(ask("/no/such/shell", PATIENCE), None);
        assert_eq!(ask("/usr/bin/yes", Duration::from_millis(200)), None);
    }

    #[test]
    fn adds_the_usual_places_after_the_persons() {
        let path = with_usual("/mine:/usr/local/bin".into());
        assert!(path.starts_with("/mine:/usr/local/bin:"));
        assert_eq!(path.matches("/usr/local/bin").count(), 1);
        assert!(path.ends_with("codex-cli/bin"));
    }
}
