fn main() {
    println!("cargo:rustc-check-cfg=cfg(apple_translation)");
    #[cfg(target_os = "macos")]
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        use std::process::Command;
        let sdk = Command::new("xcrun")
            .args(["--sdk", "macosx", "--show-sdk-version"])
            .output()
            .unwrap();
        if String::from_utf8_lossy(&sdk.stdout)
            .split('.')
            .next()
            .unwrap_or("")
            .parse::<u32>()
            .unwrap_or(0)
            >= 26
        {
            println!("cargo:rerun-if-changed=src/Captions.swift");
            let out = std::env::var("OUT_DIR").unwrap();
            let arch = if std::env::var("CARGO_CFG_TARGET_ARCH").unwrap() == "aarch64" {
                "arm64"
            } else {
                "x86_64"
            };
            let status = Command::new("xcrun")
                .args([
                    "swiftc",
                    "-target",
                    &format!("{arch}-apple-macosx15.0"),
                    "-swift-version",
                    "5",
                    "-O",
                    "-parse-as-library",
                    "-emit-library",
                    "-static",
                    "src/Captions.swift",
                    "-o",
                    &format!("{out}/libani_captions.a"),
                ])
                .status()
                .expect("build Apple Translation bridge");
            assert!(status.success());
            let sdkpath = Command::new("xcrun")
                .args(["--sdk", "macosx", "--show-sdk-path"])
                .output()
                .unwrap();
            println!("cargo:rustc-link-search=native={out}");
            println!(
                "cargo:rustc-link-search=native={}/usr/lib/swift",
                String::from_utf8_lossy(&sdkpath.stdout).trim()
            );
            println!("cargo:rustc-link-lib=static=ani_captions");
            println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
            println!("cargo:rustc-cfg=apple_translation");
        }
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
