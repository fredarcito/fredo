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
use serde_json::{json, Value};

use crate::shell;

/// Between attempts, so a hub that cannot start does not spin.
const RETRY: Duration = Duration::from_secs(10);
/// For what the hub answers right away.
const QUICK: Duration = Duration::from_secs(2);
/// The hub waits 120 s for the robot.
/// Hermes takes a few seconds to list its models.
const ASK_TIMEOUT: Duration = Duration::from_secs(40);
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
    node: PathBuf,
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
    pub fn new(dir: PathBuf, log: PathBuf) -> io::Result<Self> {
        // Tauri puts the bundled Node next to the app's own binary.
        let node = std::env::current_exe()?
            .with_file_name(if cfg!(windows) { "fredo-hub.exe" } else { "fredo-hub" });
        Ok(Self::with_node(node, dir, log))
    }

    fn with_node(node: PathBuf, dir: PathBuf, log: PathBuf) -> Self {
        let inner = Inner { child: None, tried: None, state: State::Starting, stopped: false };
        Self { node, dir, log, key: new_key(), inner: Mutex::new(inner) }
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
        let mut child = Command::new(&self.node)
            .arg(self.dir.join("packages/hub/src/main.js"))
            // The hub leaves when this pipe closes, even if the app crashes.
            .env("FREDO_APP", "1")
            .env("FREDO_PJSUA", self.dir.with_file_name("call").join("pjsua"))
            .env("FREDO_LISTEN", self.dir.with_file_name("listen").join("fredo-listen"))
            .env("FREDO_MAP", self.dir.with_file_name("map").join("fredo-map"))
            // The robot's own program, that goes with this app.
            .env("FREDO_FIRMWARE", self.dir.with_file_name("firmware").join("fredo.bin"))
            .env("FREDO_VOICE", self.dir.with_file_name("voice"))
            .env("PATH", shell::path())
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

/// How many boards the hub on the port has, if there is a hub. The pet does not count.
fn health() -> Option<u32> {
    #[derive(Deserialize)]
    struct Robot {
        kind: String,
    }
    #[derive(Deserialize)]
    struct Robots {
        robots: Vec<Robot>,
    }
    let mut res = agent(QUICK).get(url("/robots")).call().ok()?;
    let all = res.body_mut().read_json::<Robots>().ok()?.robots;
    Some(all.iter().filter(|r| r.kind == "device").count() as u32)
}

fn get(path: &str) -> Option<Value> {
    let mut res = agent(QUICK).get(url(path)).call().ok()?;
    res.status().is_success().then(|| res.body_mut().read_json().ok()).flatten()
}

pub fn pair(code: &str) -> Result<(), String> {
    let res = agent(PAIR_TIMEOUT)
        .post(url("/pair"))
        .send_json(json!({ "code": code }))
        .map_err(|_| "no_hub")?;
    outcome(res.status().as_u16()).map_err(Into::into)
}

/// What the window shows. Nothing from a hub that is not ours.
pub struct View {
    pub hub: State,
    pub robots: Value,
    /// macOS does not let the hub use the network.
    pub blocked: bool,
    pub items: Value,
}

impl Hub {
    pub fn look(&self) -> View {
        let mut view = View { hub: self.state(), robots: json!([]), blocked: false, items: json!([]) };
        if self.ours() {
            if let Some(mut pair) = get("/pair") {
                view.robots = pair["robots"].take();
                view.blocked = pair["blocked"] == true;
            }
            if let Some(mut inbox) = get("/inbox") {
                view.items = inbox["items"].take();
            }
        }
        view
    }

    /// Something the person did: "answer" or "dismiss", like a robot says it.
    pub fn person(&self, action: &str, body: Value) -> Result<(), String> {
        self.person_within(QUICK, action, body)
    }

    /// The same, for what the robot itself has to answer.
    pub fn person_within(&self, limit: Duration, action: &str, body: Value) -> Result<(), String> {
        // The key is only for our own hub.
        if !self.ours() {
            return Err("no_hub".into());
        }
        let res = agent(limit)
            .post(url(&format!("/{action}")))
            .header("authorization", format!("Bearer {}", self.key))
            .send_json(body);
        done(res)
    }

    /// What the person chose, "call", "voice", "meetings" or "away", and what else the window shows of it.
    pub fn settings(&self, of: &str) -> Result<Value, String> {
        self.kept(&format!("{of}/settings"))
    }

    /// Something of the person's that only the app may read.
    pub fn kept(&self, path: &str) -> Result<Value, String> {
        if !self.ours() {
            return Err("no_hub".into());
        }
        let mut res = agent(QUICK)
            .get(url(&format!("/{path}")))
            .header("authorization", format!("Bearer {}", self.key))
            .call()
            .map_err(|_| "no_hub")?;
        res.body_mut().read_json().map_err(|e| e.to_string())
    }

    /// The sound of a meeting.
    pub fn sound(&self, id: &str) -> Result<Vec<u8>, String> {
        if !self.ours() {
            return Err("no_hub".into());
        }
        let mut res = agent(ASK_TIMEOUT)
            .get(url(&format!("/meetings/audio/{}", escape(id))))
            .header("authorization", format!("Bearer {}", self.key))
            .call()
            .map_err(|_| "no_hub")?;
        if !res.status().is_success() {
            return Err(format!("http_{}", res.status().as_u16()));
        }
        // What fits in a board is less than 20 MB.
        res.body_mut().with_config().limit(64 << 20).read_to_vec().map_err(|e| e.to_string())
    }

    /// Who can answer when the person talks to Fredo, or what a program's models are. With a
    /// change, first makes it.
    pub fn assistant(&self, path: &str, change: Option<Value>) -> Result<Value, String> {
        if !self.ours() {
            return Err("no_hub".into());
        }
        let (agent, url) = (agent(ASK_TIMEOUT), url(&format!("/assistant/{path}")));
        let res = match change {
            Some(change) => agent.post(url).send_json(change),
            None => agent.get(url).call(),
        };
        let mut res = res.map_err(|_| "no_hub")?;
        if !res.status().is_success() {
            return Err(format!("http_{}", res.status().as_u16()));
        }
        res.body_mut().read_json().map_err(|e| e.to_string())
    }

    pub fn models(&self, agent: &str, profile: Option<&str>) -> Result<Value, String> {
        let of = profile.map(|p| format!("&profile={}", escape(p))).unwrap_or_default();
        self.assistant(&format!("models?agent={}{of}", escape(agent)), None)
    }

    pub fn greet(&self) -> Result<(), String> {
        let card = json!({ "source": "Fredo", "title": "¡Hola!", "subtitle": "Ya estamos conectados." });
        done(agent(QUICK).post(url("/show")).send_json(card))
    }

    pub fn forget(&self, id: &str) -> Result<(), String> {
        done(agent(QUICK).delete(url(&format!("/pair/{}", escape(id)))).call())
    }

    /// Runs `fredo agents …` and gives back what it says.
    pub fn agents(&self, args: &[&str]) -> Result<Value, String> {
        let out = Command::new(&self.node)
            .arg(self.dir.join("packages/cli/src/main.js"))
            .arg("agents")
            .args(args)
            .env("FREDO_APP", "1")
            .env("PATH", shell::path())
            .stdin(Stdio::null())
            .output()
            .map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_owned());
        }
        serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())
    }

    /// For the pet, which may answer too.
    pub fn key(&self) -> &str {
        &self.key
    }

    pub fn ours(&self) -> bool {
        matches!(self.state(), State::On { .. })
    }
}

fn done(res: Result<ureq::http::Response<ureq::Body>, ureq::Error>) -> Result<(), String> {
    match res {
        // Already gone: answered on the robot, or withdrawn.
        Ok(res) if res.status().is_success() || res.status() == 404 => Ok(()),
        Ok(res) => Err(format!("http_{}", res.status().as_u16())),
        Err(_) => Err("no_hub".into()),
    }
}

pub fn escape(id: &str) -> String {
    id.bytes()
        .map(|b| if b.is_ascii_alphanumeric() || b == b'-' { (b as char).to_string() } else { format!("%{b:02X}") })
        .collect()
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

    /// The real hub with the app's own Node, on another port and another home.
    #[test]
    fn talks_to_its_own_hub() {
        let build = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("build");
        let node = fs::read_dir(&build)
            .expect("run `npm run prepare:app -w @fredo/desktop` first")
            .map(|e| e.unwrap().path())
            .find(|p| p.file_name().unwrap().to_string_lossy().starts_with("fredo-hub-"))
            .unwrap();
        let home = std::env::temp_dir().join(format!("fredo-test-{}", std::process::id()));
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        std::env::set_var("FREDO_PORT", port.to_string());
        std::env::set_var("FREDO_HOME", &home);
        let hub = Hub::with_node(node, build.join("hub"), home.join("hub.log"));
        for _ in 0..100 {
            hub.tend();
            if hub.ours() {
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }
        assert!(hub.ours());

        hub.greet().unwrap();
        let view = hub.look();
        assert_eq!(view.robots, json!([]));
        assert_eq!(view.items[0]["title"], "¡Hola!");
        hub.person("dismiss", json!({ "id": view.items[0]["id"] })).unwrap();
        assert_eq!(hub.look().items, json!([]));
        // 400, not 403: the key arrived and was right.
        assert_eq!(hub.person("answer", json!({})), Err("http_400".into()));
        hub.forget("nobody/else").unwrap();

        hub.stop();
        assert_eq!(health(), None);
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn explains_why_pairing_failed() {
        assert_eq!(outcome(200), Ok(()));
        assert_eq!(outcome(408), Err("timeout"));
        assert_eq!(outcome(503), Err("local_network"));
    }
}
