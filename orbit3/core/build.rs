use std::env;
use std::path::PathBuf;
use std::process::Command;

fn main() {
    println!("cargo:rerun-if-changed=faust/marimba.dsp");
    println!("cargo:rerun-if-changed=faust/architecture.rs");
    println!("cargo:rerun-if-env-changed=FAUST");
    if env::var_os("CARGO_FEATURE_FAUST_INSTRUMENTS").is_none() {
        return;
    }
    let compiler = env::var_os("FAUST").unwrap_or_else(|| "faust".into());
    let output = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory"));
    let status = Command::new(compiler)
        .args([
            "-lang",
            "rust",
            "-rnt",
            "-cn",
            "MarimbaDsp",
            "-a",
            "faust/architecture.rs",
            "faust/marimba.dsp",
            "-o",
        ])
        .arg(output.join("marimba.rs"))
        .status()
        .expect("install Faust to build the faust-instruments feature");
    assert!(status.success(), "Faust marimba generation failed");
}
