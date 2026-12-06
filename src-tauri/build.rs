fn main() {
    tauri_build::build();

    #[cfg(target_os = "macos")]
    link_clang_builtins();
}

/// onnxruntime's prebuilt CoreML objects reference a clang builtin that the Rust
/// linker does not add on its own. Linking the toolchain archive fixes it.
#[cfg(target_os = "macos")]
fn link_clang_builtins() {
    let Ok(output) = std::process::Command::new("xcode-select")
        .arg("-p")
        .output()
    else {
        return;
    };
    let developer = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let clang =
        std::path::Path::new(&developer).join("Toolchains/XcodeDefault.xctoolchain/usr/lib/clang");
    let Ok(entries) = std::fs::read_dir(&clang) else {
        return;
    };
    let mut versions: Vec<_> = entries.flatten().map(|entry| entry.path()).collect();
    versions.sort();
    let Some(version) = versions.last() else {
        return;
    };
    let archive = version.join("lib/darwin/libclang_rt.osx.a");
    if archive.is_file() {
        println!("cargo:rustc-link-arg={}", archive.display());
    }
}
