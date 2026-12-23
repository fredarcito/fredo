//! What the app remembers: yes or no answers, in one small file.

use std::{collections::BTreeMap, fs, io, path::PathBuf, sync::Mutex};

pub struct Prefs {
    file: PathBuf,
    values: Mutex<BTreeMap<String, bool>>,
}

impl Prefs {
    pub fn new(file: PathBuf) -> Self {
        let values = fs::read(&file).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
        Self { file, values: Mutex::new(values) }
    }

    pub fn get(&self, key: &str) -> bool {
        self.values.lock().unwrap().get(key).copied().unwrap_or(false)
    }

    pub fn set(&self, key: &str, on: bool) -> io::Result<()> {
        let mut values = self.values.lock().unwrap();
        values.insert(key.into(), on);
        if let Some(dir) = self.file.parent() {
            fs::create_dir_all(dir)?;
        }
        fs::write(&self.file, serde_json::to_vec(&*values)?)
    }
}
