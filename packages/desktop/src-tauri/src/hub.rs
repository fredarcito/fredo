//! The hub as a child process. It is the same JavaScript that npm gets.

use std::{
    fs::{self, File},
    io::{self, Write},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};

/// Between attempts, so a hub that cannot start does not spin.
const RETRY: Duration = Duration::from_secs(10);
/// The hub waits 120 s for the robot.
const PAIR_TIMEOUT: Duration = Duration::from_secs(130);

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum State {
    Starting,
    On { robots: u32 },
    /// Someone else's hub (a terminal's) has the port.
    Foreign,
    Off,
}

fn judge(ours_runs: bool, robots: Option<u32>) -> State {
    match (ours_runs, robots) {
        (true, Some(robots)) => State::On { robots },
        (true, None) => State::Starting,
        (false, Some(_)) => State::Foreign,
        (false, None) => State::Off,
    }
}

pub struct Hub {
    dir: PathBuf,
    log: PathBuf,
    /// Lets this app answer for the person. Only its own hub gets it.
    key: String,
    inner: Mutex<Inner>,
}

struct Inner {
    child: Option<Child>,
    tried: Option<Instant>,
    state: State,
    stopped: bool,
}

impl Hub {
    pub fn new(dir: PathBuf, log: PathBuf) -> Self {
        let inner = Inner { child: None, tried: None, state: State::Starting, stopped: false };
        Self { dir, log, key: new_key(), inner: Mutex::new(inner) }
    }

    pub fn state(&self) -> State {
        self.inner.lock().unwrap().state
    }

    /// Looks at the hub, and starts it if there is none.
    pub fn tend(&self) {
        let robots = health();
        let mut inner = self.inner.lock().unwrap();
        if inner.stopped {
            return;
        }
        let runs = matches!(inner.child.as_mut().map(Child::try_wait), Some(Ok(None)));
        inner.state = judge(runs, robots);
        if inner.state == State::Off && inner.tried.map_or(true, |at| at.elapsed() > RETRY) {
            inner.tried = Some(Instant::now());
            match self.spawn() {
                Ok(child) => {
                    inner.child = Some(child);
                    inner.state = State::Starting;
                }
                Err(err) => eprintln!("Fredo could not start its hub: {err}"),
            }
        }
    }

    fn spawn(&self) -> io::Result<Child> {
        if let Some(dir) = self.log.parent() {
            fs::create_dir_all(dir)?;
        }
        let log = File::create(&self.log)?;
        // Tauri puts the bundled Node next to the app's own binary.
        let node = std::env::current_exe()?
            .with_file_name(if cfg!(windows) { "fredo-hub.exe" } else { "fredo-hub" });
        let mut child = Command::new(node)
            .arg(self.dir.join("packages/hub/src/main.js"))
            // The hub leaves when this pipe closes, even if the app crashes.
            .env("FREDO_APP", "1")
            .stdin(Stdio::piped())
            .stdout(log.try_clone()?)
            .stderr(log)
            .spawn()?;
        // Not an environment variable: `ps` shows those to every program.
        if let Some(stdin) = child.stdin.as_mut() {
            writeln!(stdin, "{}", self.key)?;
        }
        Ok(child)
    }

    pub fn stop(&self) {
        let mut inner = self.inner.lock().unwrap();
        inner.stopped = true;
        let Some(mut child) = inner.child.take() else { return };
        drop(child.stdin.take());
        for _ in 0..30 {
            if !matches!(child.try_wait(), Ok(None)) {
                return;
            }
            thread::sleep(Duration::from_millis(100));
        }
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// A new one each time the app opens. It is never saved.
fn new_key() -> String {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("the system has no randomness");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn url(path: &str) -> String {
    let port = std::env::var("FREDO_PORT").unwrap_or_else(|_| "7777".into());
    format!("http://127.0.0.1:{port}{path}")
}

fn agent(timeout: Duration) -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(timeout))
        .http_status_as_error(false)
        // Never through a proxy: the hub is on this computer.
        .proxy(None)
        .build()
        .into()
}

/// How many robots the hub on the port has, if there is a hub.
fn health() -> Option<u32> {
    #[derive(Deserialize)]
    struct Health {
        robots: u32,
    }
    let mut res = agent(Duration::from_secs(2)).get(url("/health")).call().ok()?;
    res.body_mut().read_json::<Health>().ok().map(|h| h.robots)
}

pub fn pair(code: &str) -> Result<(), String> {
    let res = agent(PAIR_TIMEOUT)
        .post(url("/pair"))
        .send_json(serde_json::json!({ "code": code }))
        .map_err(|_| "no_hub")?;
    outcome(res.status().as_u16()).map_err(Into::into)
}

fn outcome(status: u16) -> Result<(), &'static str> {
    match status {
        200 => Ok(()),
        400 => Err("invalid"),
        408 => Err("timeout"),
        503 => Err("local_network"),
        _ => Err("no_hub"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_its_own_hub_from_another() {
        assert_eq!(judge(true, Some(1)), State::On { robots: 1 });
        assert_eq!(judge(true, None), State::Starting);
        assert_eq!(judge(false, Some(1)), State::Foreign);
        assert_eq!(judge(false, None), State::Off);
    }

    #[test]
    fn makes_a_different_key_each_time() {
        assert_eq!(new_key().len(), 64);
        assert_ne!(new_key(), new_key());
    }

    #[test]
    fn explains_why_pairing_failed() {
        assert_eq!(outcome(200), Ok(()));
        assert_eq!(outcome(408), Err("timeout"));
        assert_eq!(outcome(503), Err("local_network"));
    }
}
