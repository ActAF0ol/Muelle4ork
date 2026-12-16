fn main() {
    // Tauri builds only for Windows, where the companions run; elsewhere
    // only the pure modules compile, for their tests.
    if std::env::var_os("CARGO_CFG_TARGET_OS").is_some_and(|os| os == "windows") {
        tauri_build::build();
    }
}
