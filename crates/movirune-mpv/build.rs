use std::{env, fs, path::Path};

fn collect(root: &Path, dir: &Path, files: &mut Vec<String>) -> std::io::Result<()> {
    let mut entries: Vec<_> = fs::read_dir(dir)?.collect::<Result<Vec<_>, _>>()?;
    entries.sort_by_key(|entry| entry.path());
    for entry in entries {
        let path = entry.path();
        if path.is_dir() {
            collect(root, &path, files)?;
        } else {
            let relative = path
                .strip_prefix(root)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/");
            files.push(relative);
        }
    }
    Ok(())
}

fn main() {
    let manifest = Path::new(&env::var("CARGO_MANIFEST_DIR").unwrap()).to_path_buf();
    let resources = manifest.join("resources/uosc");
    println!("cargo:rerun-if-changed={}", resources.display());
    let mut files = Vec::new();
    collect(&resources, &resources, &mut files).unwrap();
    let mut generated = String::from("&[\n");
    for relative in files {
        let absolute = resources.join(&relative);
        println!("cargo:rerun-if-changed={}", absolute.display());
        generated.push_str(&format!(
            "    ({:?}, include_bytes!({:?})),\n",
            relative,
            absolute.to_string_lossy()
        ));
    }
    generated.push_str("]\n");
    let out = Path::new(&env::var("OUT_DIR").unwrap()).join("uosc_assets.rs");
    fs::write(out, generated).unwrap();
}
