//! Seeds the AX브릿지 project into a scratch data dir: `cargo run -p core --example seed_projects -- <dir>`.
//! Then `CAPTURE_TODO_DATA=<dir> cargo run -p core --bin web` serves it. Refuses the app's real data dir.
fn main() -> std::io::Result<()> {
    let Some(dir) = std::env::args_os().nth(1).map(std::path::PathBuf::from) else {
        eprintln!("usage: seed_projects <data dir>");
        std::process::exit(2);
    };
    let real = dirs::data_dir().map(|d| d.join("capture-todo"));
    if real.is_some_and(|r| std::fs::canonicalize(&r).ok().zip(std::fs::canonicalize(&dir).ok()).is_some_and(|(a, b)| a == b) || r == dir) {
        eprintln!("refusing to seed the app's own data dir {}", dir.display());
        std::process::exit(1);
    }
    let store = capture_core::store::Store::open(&dir)?;
    let p = capture_core::fixture::seed_ax_bridge(&store)?;
    println!("seeded {} ({} stages) into {}", p.name, p.stages.len(), dir.display());
    Ok(())
}
