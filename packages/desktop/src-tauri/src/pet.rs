//! The floating pet as a child process: the same program that npm gets
//! (firmware/native). It keeps its own settings and tells us when they change.

use std::{
    fs, io,
    io::{BufRead, BufReader, Write},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};

use serde::Serialize;
use serde_json::{json, Value};

/// After a crash, so a pet that cannot start does not spin.
const RETRY: Duration = Duration::from_secs(10);

pub struct Pet {
    program: PathBuf,
    /// Remembers whether the person wants it: {"pet":true}.
    file: PathBuf,
    /// Its size, opacity and eyes, as it last said them.
    settings: Arc<Mutex<Value>>,
    inner: Mutex<Inner>,
}

struct Inner {
    wanted: bool,
    child: Option<Child>,
    crashed: Option<Instant>,
}

#[derive(Serialize)]
pub struct Look {
    /// False where there is no pet for this system.
    available: bool,
    shown: bool,
    settings: Value,
}

impl Pet {
    pub fn new(program: PathBuf, file: PathBuf) -> Self {
        let saved: Option<Value> = fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok());
        let wanted = saved.is_some_and(|s| s["pet"] == true);
        let inner = Inner { wanted, child: None, crashed: None };
        Self { program, file, settings: Arc::default(), inner: Mutex::new(inner) }
    }

    pub fn look(&self) -> Look {
        let inner = self.inner.lock().unwrap();
        let settings = if inner.child.is_some() { self.settings.lock().unwrap().clone() } else { Value::Null };
        Look { available: self.program.exists(), shown: inner.wanted, settings }
    }

    /// Opens it if the person wants it, and notices when they closed it.
    pub fn tend(&self, key: &str) {
        let mut inner = self.inner.lock().unwrap();
        if let Some(Ok(Some(status))) = inner.child.as_mut().map(Child::try_wait) {
            inner.child = None;
            if status.success() {
                // "Cerrar Fredo", in its own menu.
                inner.wanted = false;
                let _ = self.save(false);
            } else {
                inner.crashed = Some(Instant::now());
            }
        }
        let waits = inner.crashed.is_some_and(|at| at.elapsed() < RETRY);
        if inner.wanted && inner.child.is_none() && !waits && self.program.exists() {
            match self.spawn(key) {
                Ok(child) => inner.child = Some(child),
                Err(err) => {
                    inner.crashed = Some(Instant::now());
                    eprintln!("Fredo could not open the pet: {err}");
                }
            }
        }
    }

    pub fn show(&self, on: bool) -> io::Result<()> {
        self.save(on)?;
        let mut inner = self.inner.lock().unwrap();
        inner.wanted = on;
        inner.crashed = None;
        if !on {
            close(inner.child.take());
        }
        Ok(())
    }

    /// Any of size, opacity and eyes. The pet ignores values it does not offer.
    pub fn change(&self, settings: &Value) -> io::Result<()> {
        let mut inner = self.inner.lock().unwrap();
        match inner.child.as_mut().and_then(|c| c.stdin.as_mut()) {
            Some(stdin) => writeln!(stdin, "{settings}"),
            None => Ok(()),
        }
    }

    /// The app is leaving. The person still wants the pet next time.
    pub fn stop(&self) {
        let mut inner = self.inner.lock().unwrap();
        close(inner.child.take());
        inner.wanted = false;
    }

    fn save(&self, on: bool) -> io::Result<()> {
        if let Some(dir) = self.file.parent() {
            fs::create_dir_all(dir)?;
        }
        fs::write(&self.file, json!({ "pet": on }).to_string())
    }

    fn spawn(&self, key: &str) -> io::Result<Child> {
        let mut child = Command::new(&self.program)
            // It leaves when its stdin closes, even if the app crashes.
            .env("FREDO_APP", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()?;
        // Its first line: lets the person answer on it (hub.rs has the reasons).
        if let Some(stdin) = child.stdin.as_mut() {
            writeln!(stdin, "{key}")?;
        }
        *self.settings.lock().unwrap() = Value::Null;
        if let Some(stdout) = child.stdout.take() {
            let settings = self.settings.clone();
            thread::spawn(move || {
                for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                    if let Ok(said) = serde_json::from_str(&line) {
                        *settings.lock().unwrap() = said;
                    }
                }
            });
        }
        Ok(child)
    }
}

fn close(child: Option<Child>) {
    let Some(mut child) = child else { return };
    drop(child.stdin.take());
    for _ in 0..20 {
        if !matches!(child.try_wait(), Ok(None)) {
            return;
        }
        thread::sleep(Duration::from_millis(50));
    }
    let _ = child.kill();
    let _ = child.wait();
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn until(what: impl Fn() -> bool) {
        for _ in 0..100 {
            if what() {
                return;
            }
            thread::sleep(Duration::from_millis(20));
        }
        panic!("it did not happen in time");
    }

    /// A stand-in that repeats what it hears, so no window opens in the tests.
    #[test]
    fn opens_changes_and_remembers_the_pet() {
        let dir = std::env::temp_dir().join(format!("fredo-pet-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let program = dir.join("pet");
        fs::write(&program, "#!/bin/sh\nread key\necho \"{\\\"key\\\":\\\"$key\\\"}\"\nwhile read line; do [ \"$line\" = '\"bye\"' ] && exit 0; echo \"$line\"; done\n").unwrap();
        fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
        let file = dir.join("app/settings.json");
        let new = || Pet::new(program.clone(), file.clone());

        let pet = new();
        pet.tend("k");
        assert!(!pet.look().shown && pet.look().settings.is_null());
        pet.show(true).unwrap();
        pet.tend("k");
        until(|| pet.look().settings == json!({ "key": "k" }));
        pet.change(&json!({ "size": 80 })).unwrap();
        until(|| pet.look().settings == json!({ "size": 80 }));
        pet.stop();

        // Next time it comes back on its own, until the person closes it there.
        let pet = new();
        pet.tend("k");
        until(|| !pet.look().settings.is_null());
        pet.change(&json!("bye")).unwrap();
        until(|| {
            pet.tend("k");
            !pet.look().shown
        });
        assert!(!new().look().shown);
        fs::remove_dir_all(dir).unwrap();
    }
}
