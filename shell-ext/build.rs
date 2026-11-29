fn main() {
    static_vcruntime::metabuild();
    let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").unwrap();
    let def_path = format!("{manifest_dir}\\exports.def");
    println!("cargo:rustc-cdylib-link-arg=/DEF:{def_path}");
    println!("cargo:rerun-if-changed=exports.def");
}
