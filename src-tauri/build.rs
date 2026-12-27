fn main() {
    #[cfg(target_os = "macos")]
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/AppleChrome.m");
        // Rust's linker does not automatically include the Clang runtime used by @available.
        let mut compiler = cc::Build::new();
        let runtime = compiler
            .get_compiler()
            .to_command()
            .arg("-print-file-name=libclang_rt.osx.a")
            .output()
            .expect("locate Clang runtime");
        let path = String::from_utf8(runtime.stdout).unwrap();
        compiler
            .file("src/AppleChrome.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .flag("-mmacosx-version-min=15.0")
            .compile("apple_chrome");
        println!(
            "cargo:rustc-link-search=native={}",
            std::path::Path::new(path.trim())
                .parent()
                .unwrap()
                .display()
        );
        println!("cargo:rustc-link-lib=static=clang_rt.osx");
        println!("cargo:rustc-link-lib=framework=AppKit");
        println!("cargo:rustc-link-lib=framework=WebKit");
        println!("cargo:rustc-link-lib=framework=QuartzCore");
    }
    tauri_build::build()
}
